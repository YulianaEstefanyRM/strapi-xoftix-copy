import { errors } from '@strapi/utils';

// `strapi` es un global en tiempo de ejecución de Strapi (también dentro de
// lifecycles y utilidades que estos importan).
declare const strapi: any;

type LifecycleEvent = { params?: { data?: any } };

/**
 * Protege un `slug` inmutable: lo elimina del payload en updates para que no se
 * pueda regenerar al cambiar el campo origen. Compartido por los content types
 * cuyo slug es clave estable (tenant, categoria, page).
 */
export function protectImmutableSlug(event: LifecycleEvent): void {
  if (event.params?.data?.slug !== undefined) {
    delete event.params.data.slug;
  }
}

/** Slugify mínimo y sin dependencias (ASCII, minúsculas, separado por guiones). */
export function slugify(input: string): string {
  return input
    .toString()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '') // elimina diacríticos combinados
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Garantiza unicidad de `slug` POR TENANT.
 *
 * Los slugs de recursos (categoria, page) dejaron de ser `uid` (que es único
 * GLOBAL y rompía el multi-tenant: dos tenants no podían reusar un slug). Ahora son
 * `string` y la unicidad se valida aquí, acotada al tenant.
 *
 * Solo se aplica en el flujo de la API pública, donde el tenant está resuelto en
 * `requestContext` (lo setea src/middlewares/tenant.ts). Las creaciones desde el
 * admin compartido (sin contexto de tenant) quedan a cargo del propio admin.
 * Si falta el slug, se genera desde `sourceField`.
 */
export async function ensureUniqueSlugPerTenant(
  event: LifecycleEvent,
  uid: string,
  sourceField: string
): Promise<void> {
  const data = event.params?.data;
  if (!data) return;

  const tenantDocumentId = strapi.requestContext.get()?.state?.tenantDocumentId as
    | string
    | undefined;
  if (!tenantDocumentId) return; // admin / sin contexto de tenant

  if (!data.slug && data[sourceField]) {
    data.slug = slugify(String(data[sourceField]));
  }

  if (!data.slug) return;

  const existing = await strapi.db.query(uid).findOne({
    where: { slug: data.slug, tenant: { documentId: tenantDocumentId } },
    select: ['id'],
  });

  if (existing) {
    throw new errors.ApplicationError(
      `Ya existe un registro con slug "${data.slug}" en este tenant`
    );
  }
}
