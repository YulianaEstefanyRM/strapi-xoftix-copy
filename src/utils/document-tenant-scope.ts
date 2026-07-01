import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';
import { TENANT_SCOPED, TENANT_EXEMPT, type TenantScope } from './tenant-scope';

/**
 * Middleware del Document Service que aplica el aislamiento multi-tenant
 * (Soft Multitenancy Endurecida). Se registra desde `register()` en src/index.ts
 * vía `strapi.documents.use(createTenantScopeMiddleware(strapi))`.
 *
 * Responsabilidades:
 *  - Lecturas: inyecta un filtro de tenant (combinado con $and, no pisable).
 *  - Escrituras: gate por rol de membership (owner/editor/viewer).
 *  - create: fuerza/verifica la pertenencia al tenant.
 *  - update/delete/publish/...: verifica ownership dentro de una transacción.
 *  - Default-deny para acciones no contempladas.
 */

// Lecturas: se inyecta un filtro de tenant para que quien llama solo vea sus propias filas.
const READ_ACTIONS = new Set(['findMany', 'findFirst', 'findOne', 'count']);

// Mutaciones que apuntan a un documento existente por `documentId`. Deben pasar
// una verificación de ownership antes de ejecutarse. publish/unpublish/discardDraft
// se incluyen para que el Document Service siga siendo la fuente de verdad aunque
// un controller, servicio o ruta custom los alcance (la API REST factory hoy no lo hace).
const OWNERSHIP_ACTIONS = new Set([
  'update',
  'delete',
  'publish',
  'unpublish',
  'discardDraft',
]);

/** Acciones de escritura permitidas por rol de membership (ctx.state.tenantRole). */
const ROLE_WRITE_ACTIONS: Record<string, ReadonlySet<string>> = {
  owner: new Set([
    'create',
    'update',
    'delete',
    'publish',
    'unpublish',
    'discardDraft',
  ]),
  editor: new Set(['create', 'update', 'publish', 'unpublish', 'discardDraft']),
  viewer: new Set(),
};

const WRITE_ACTIONS = new Set([
  'create',
  'update',
  'delete',
  'publish',
  'unpublish',
  'discardDraft',
]);

/** Estado de petición que setea el middleware de tenant (src/middlewares/tenant.ts). */
interface TenantRequestState {
  tenant?: string;
  tenantDocumentId?: string;
  tenantRole?: string;
  user?: { id?: number | string };
  /** `true` en la rama anónima (lectura pública sin JWT); `false` autenticada. */
  isPublic?: boolean;
}

/** Forma del contexto del Document Service que usamos (subconjunto tipado). */
interface DocumentContext {
  action: string;
  uid: string;
  params?: {
    documentId?: string;
    filters?: unknown;
    data?: Record<string, any>;
    [key: string]: unknown;
  };
}

type NestedFilter = Record<string, unknown>;

/**
 * Construye el filtro de lectura anidado a partir de la ruta del scope.
 *  - self                  -> { slug: { $eq: tenant } }
 *  - relation 'tenant'     -> { tenant: { slug: { $eq: tenant } } }
 *  - relation 'category.tenant' -> { category: { tenant: { slug: { $eq: tenant } } } }
 */
function buildTenantFilter(scope: TenantScope, tenant: string): NestedFilter {
  const leaf: NestedFilter = { slug: { $eq: tenant } };

  if (scope.type === 'self') {
    return leaf;
  }

  return scope.field
    .split('.')
    .reduceRight<NestedFilter>((acc, key) => ({ [key]: acc }), leaf);
}

/**
 * Normaliza las formas en que un cliente puede enviar una relación en el
 * Document Service v5 y devuelve la lista de `documentId` referenciados.
 * Acepta: string suelto, array, y los operadores `connect`/`set` (en forma
 * corta `['id']` o larga `[{ documentId }]`).
 */
function extractRelationIds(value: any): string[] {
  if (value == null) {
    return [];
  }

  const pick = (v: any): string | undefined => {
    if (v == null) return undefined;
    if (typeof v === 'object') return v.documentId ?? v.id;
    return v;
  };

  const ids: any[] = [];

  if (Array.isArray(value)) {
    ids.push(...value);
  } else if (typeof value === 'object') {
    if (Array.isArray(value.connect)) ids.push(...value.connect);
    if (Array.isArray(value.set)) ids.push(...value.set);
    if (!value.connect && !value.set) ids.push(value);
  } else {
    ids.push(value);
  }

  return ids.map(pick).filter((id): id is string => Boolean(id)).map(String);
}

/**
 * Verifica que la(s) relación(es) que el cliente envía en `data[field]` apunten
 * a documentos del tenant actual. Resuelve el content type destino desde el
 * esquema y hace un `findOne` scoped por cada `documentId` (re-entra el
 * middleware como lectura filtrada por tenant). Lanza ForbiddenError si falta la
 * relación o si alguna no pertenece al tenant.
 */
async function assertRelationBelongsToTenant(
  strapi: Core.Strapi,
  uid: string,
  field: string,
  data: any
): Promise<void> {
  const refs = extractRelationIds(data?.[field]);

  if (refs.length === 0) {
    throw new errors.ForbiddenError(
      `Debes especificar "${field}" perteneciente al tenant actual`
    );
  }

  const attribute = (strapi.contentTypes[uid] as any)?.attributes?.[field];
  const targetUid = attribute?.target as string | undefined;

  if (!targetUid) {
    throw new errors.ForbiddenError(
      `La relación "${field}" no es válida para este recurso`
    );
  }

  for (const documentId of refs) {
    const owned = await strapi.documents(targetUid as any).findOne({
      documentId,
      fields: ['id'],
    });

    if (!owned) {
      throw new errors.ForbiddenError(`"${field}" no pertenece al tenant actual`);
    }
  }
}

/** Tipo del middleware que espera `strapi.documents.use` (extraído de la firma). */
type DocumentMiddleware = Parameters<Core.Strapi['documents']['use']>[0];

/**
 * Crea el middleware de tenant-scope ligado a la instancia de `strapi`.
 *
 * Internamente se usa el tipo `DocumentContext` (subconjunto tipado y legible) y
 * se castea una sola vez al tipo `Middleware` de Strapi en la frontera.
 */
export function createTenantScopeMiddleware(strapi: Core.Strapi): DocumentMiddleware {
  const middleware = async (
    context: DocumentContext,
    next: () => Promise<unknown>
  ): Promise<unknown> => {
    const { action, uid } = context;

    // Los content types exentos intencionalmente nunca se scopean (decisión explícita).
    if (TENANT_EXEMPT.has(uid)) {
      return next();
    }

    const scope = TENANT_SCOPED[uid];

    // No es un content type tenant-scoped -> se deja intacto. El guard de
    // arranque garantiza que todo content type `api::*` esté clasificado, así
    // que llegar aquí implica un content type no-api (plugin/admin/interno de strapi).
    if (!scope) {
      return next();
    }

    // Solo las peticiones de la API pública llevan tenant (lo setea el middleware
    // de tenant). El panel admin / lifecycles / crons no tienen tenant y nunca se scopean.
    const requestState = strapi.requestContext.get()?.state as
      | TenantRequestState
      | undefined;
    const tenant = requestState?.tenant;

    if (!tenant) {
      return next();
    }

    const tenantRole = requestState?.tenantRole ?? 'viewer';

    // --- Autorización por rol (membership) en operaciones de escritura ------
    if (!READ_ACTIONS.has(action)) {
      const allowed = ROLE_WRITE_ACTIONS[tenantRole] ?? ROLE_WRITE_ACTIONS.viewer;
      if (!allowed.has(action)) {
        throw new errors.ForbiddenError(
          `El rol "${tenantRole}" no tiene permiso para la acción "${action}"`
        );
      }
    }

    const params = (context.params = context.params || {});

    // --- Lecturas: inyectar un filtro de tenant -----------------------------
    // Se combina con $and (no spread) para que un filtro del cliente con la
    // misma clave no pueda pisar el del tenant.
    if (READ_ACTIONS.has(action)) {
      const existing = params.filters;
      params.filters = {
        $and: [...(existing ? [existing] : []), buildTenantFilter(scope, tenant)],
      };

      return next();
    }

    const auditBase = {
      tenant,
      tenantRole,
      uid,
      action,
      userId: requestState?.user?.id,
      documentId: params.documentId,
    };

    const runWithAudit = async (): Promise<unknown> => {
      if (WRITE_ACTIONS.has(action)) {
        strapi.log.info('[tenant-audit] document-service write', auditBase);
      }
      return next();
    };

    // --- Create: forzar/verificar la pertenencia al tenant ------------------
    if (action === 'create') {
      if (scope.type === 'self') {
        // El tenant se gestiona desde el admin, no desde la API pública.
        throw new errors.ForbiddenError(
          'No se permite crear este recurso desde la API de tenant'
        );
      }

      const [head, ...rest] = scope.field.split('.');

      if (rest.length === 0) {
        // Relación directa al tenant (p.ej. categoria.tenant): inyectamos el
        // tenant actual por documentId, ignorando cualquier valor del cliente.
        params.data = {
          ...(params.data || {}),
          [head]: { set: [requestState!.tenantDocumentId] },
        };

        return runWithAudit();
      }

      // Relación indirecta (p.ej. product.category.tenant): product no tiene
      // tenant propio. El cliente debe indicar la `category` y verificamos que
      // pertenezca al tenant actual con una lectura scoped (re-entra como
      // findOne filtrado por tenant).
      await assertRelationBelongsToTenant(strapi, uid, head, params.data);

      return runWithAudit();
    }

    // --- Mutaciones con ownership: update/delete/publish/unpublish/discard ---
    if (OWNERSHIP_ACTIONS.has(action)) {
      if (scope.type === 'self') {
        throw new errors.ForbiddenError(
          'No se permite modificar este recurso desde la API de tenant'
        );
      }

      const [head, ...rest] = scope.field.split('.');

      // Ejecuta la verificación de ownership y la mutación dentro de una sola
      // transacción para que la fila no pueda cambiar de tenant entre el check
      // y la escritura (sin TOCTOU). El findOne re-entra este middleware como
      // lectura y queda filtrado por tenant.
      return strapi.db.transaction(async () => {
        const owned = await strapi.documents(uid as any).findOne({
          documentId: params.documentId as string,
          fields: ['id'],
        });

        if (!owned) {
          throw new errors.ForbiddenError('El recurso no pertenece al tenant actual');
        }

        if (action === 'update' && params.data) {
          if (rest.length === 0) {
            // Relación directa al tenant: nunca confíes en un valor provisto
            // por el cliente -> impide mover la fila a otro tenant.
            delete params.data[head];
          } else if (head in params.data) {
            // Relación intermedia editable (p.ej. mover un product de categoria):
            // si el cliente la cambia, la nueva debe pertenecer al tenant.
            await assertRelationBelongsToTenant(strapi, uid, head, params.data);
          }
        }

        return runWithAudit();
      });
    }

    // --- Default-deny: cualquier otra acción en un CT scoped falla cerrado ---
    // (p. ej. clone, o cualquier acción nueva del Document Service añadida en un
    // upgrade). Esto evita que el Document Service filtre datos cross-tenant a
    // través de una acción no contemplada.
    throw new errors.ForbiddenError(
      `Acción no soportada para recurso tenant-scoped: ${action}`
    );
  };

  return middleware as unknown as DocumentMiddleware;
}
