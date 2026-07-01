import type { Core } from '@strapi/strapi';
import { getCachedTenant, setCachedTenant } from '../utils/tenant-cache';
import {
  getCachedMembership,
  setCachedMembership,
} from '../utils/membership-cache';

const EXCLUDED_PATHS = [
  '/api/auth/',
  '/api/users/me',
  '/api/upload',
  '/api/connect/',
];

/**
 * Resuelve el `documentId` de un tenant por `slug` (solo `active`), con caché.
 *
 * Compartido por las dos ramas del middleware (autenticada y anónima) a propósito:
 * así el 403 genérico es IDÉNTICO en ambas (un mensaje distinto crearía un oráculo
 * por divergencia de respuestas) y la lógica de caché/consulta no se duplica.
 * Devuelve el `documentId`, o `undefined` si el tenant no existe o está inactivo;
 * NO envía la respuesta (el caller decide el `ctx.forbidden` genérico).
 *
 * Usa `strapi.db.query` (Query Engine), no `strapi.documents`, para evitar una
 * dependencia circular: hay que resolver el tenant ANTES de poder scopear nada.
 *
 * `userId` es opcional y solo alimenta el log; en la rama anónima no hay usuario,
 * por lo que se registra como `'anonymous'`.
 */
async function resolveTenantDocumentId(
  strapi: Core.Strapi,
  slug: string,
  userId?: number,
): Promise<string | undefined> {
  const cached = getCachedTenant(slug);
  if (cached !== undefined) {
    return cached;
  }

  const row = await strapi.db.query('api::tenant.tenant').findOne({
    where: { slug, active: true },
    select: ['documentId'],
  });

  if (!row) {
    // Genérico a propósito: no distinguir "tenant inexistente" de "sin acceso".
    strapi.log.warn('[tenant] tenant inexistente o inactivo', {
      tenant: slug,
      userId: userId ?? 'anonymous',
    });
    return undefined;
  }

  setCachedTenant(slug, row.documentId);
  return row.documentId;
}

/**
 * Resuelve y autoriza el tenant para las peticiones de la API pública (`/api/*`).
 *
 * Hay DOS rutas, decididas por la presencia del header `Authorization`:
 *
 * ─── Ruta AUTENTICADA (con `Authorization: Bearer <jwt>`) ───────────────────
 * Orden (importante por seguridad):
 *   1. Autenticación PRIMERO. Sin un JWT válido se responde 401 sin tocar la BD,
 *      de modo que un cliente con token inválido no puede distinguir un tenant
 *      válido de uno inválido (cierra el oráculo de enumeración para esta ruta).
 *   2. Resolución del tenant por `slug` (data-driven, admite tenants añadidos en
 *      runtime; solo `active`). Cacheado, con invalidación activa desde los
 *      lifecycles de tenant (ver resolveTenantDocumentId y ../utils/tenant-cache).
 *   3. Membresía: el usuario debe tener un registro en MEMBERSHIP (y no estar
 *      `blocked`) para ese tenant. Un tenant inexistente y una falta de membresía
 *      devuelven la MISMA respuesta 403 genérica (no se filtra qué tenants existen).
 *   Si tiene éxito, setea `tenant`, `tenantDocumentId`, `tenantRole`, `user` e
 *   `isPublic = false`.
 *
 * ─── Ruta ANÓNIMA (sin header `Authorization`) ──────────────────────────────
 * Habilita la lectura pública del sitio (Astro SSR) sin cuenta ni JWT:
 *   1. Sigue siendo OBLIGATORIO el header `X-Tenant` (no se omite la resolución
 *      del tenant).
 *   2. Se resuelve el tenant EXACTAMENTE igual que en la ruta autenticada
 *      (slug + `active`, cacheado). Inexistente/inactivo → el MISMO 403 genérico.
 *   3. Se OMITE membership por completo (no hay usuario que buscar).
 *   Setea solo `tenant` + `tenantDocumentId` + `isPublic = true`; deja `tenantRole`
 *   y `user` en `undefined` a propósito, para que cualquier policy/controller/
 *   resolver distinga trivialmente público de autenticado (`if (ctx.state.isPublic)`
 *   o `if (!ctx.state.user)`). El scope L2 del Document Service (src/index.ts) lee
 *   `tenant` para filtrar las lecturas; con `tenantRole` ausente trata el rol como
 *   `viewer` (read-only), así que esta ruta no puede escribir.
 *
 * IMPORTANTE — este middleware NO concede permisos: solo deja pasar el guard de
 * tenant. QUÉ puede leer un anónimo lo decide el rol `public` de users-permissions
 * (permisos `find`/`findOne` por content-type) más la config de GraphQL shadowCRUD
 * (mutations deshabilitadas; `membership` con queries deshabilitadas). Hay que
 * conceder find/findOne al rol `public` en el admin por cada content-type legible.
 *
 * Nota de seguridad (oráculo): al habilitar la ruta anónima, la validez de un
 * tenant se vuelve OBSERVABLE para clientes sin token (slug válido+activo procede;
 * inválido → 403). Es inevitable para la lectura pública; se acota manteniendo el
 * mismo 403 genérico y porque los slugs no son secretos (viven en la config del
 * sitio público). El rol `public` es global ⇒ cualquier tenant `active` es legible
 * vía su slug (trade-off aceptado: el contenido servido es publicado/público).
 *
 * Las peticiones del admin nunca pasan por aquí, por lo que el admin no queda scoped.
 */
export default (config: unknown, { strapi }: { strapi: Core.Strapi }) => {
  return async (ctx: any, next: () => Promise<void>) => {
    if (!ctx.request.url.startsWith('/api/')) {
      return next();
    }

    if (EXCLUDED_PATHS.some((path) => ctx.request.url.startsWith(path))) {
      return next();
    }

    const tenant = ctx.request.headers['x-tenant'] as string | undefined;

    if (!tenant) {
      return ctx.badRequest('Header X-Tenant es requerido');
    }

    const authHeader = ctx.request.headers['authorization'];

    // --- Ruta ANÓNIMA: sin Authorization → lectura pública -------------------
    // Se resuelve el tenant igual que en la ruta autenticada, pero se OMITE
    // membership y NO se setea tenantRole ni user. Lo que puede leer lo gobierna
    // el rol `public` (L3) y GraphQL shadowCRUD; aquí solo se pasa el guard.
    if (!authHeader) {
      const tenantDocumentId = await resolveTenantDocumentId(strapi, tenant);

      if (!tenantDocumentId) {
        return ctx.forbidden('No tienes acceso a este tenant');
      }

      ctx.state.tenant = tenant; // slug
      ctx.state.tenantDocumentId = tenantDocumentId; // documentId
      ctx.state.isPublic = true;
      // tenantRole y user quedan undefined a propósito (viewer/read-only en L2).

      return next();
    }

    // --- Ruta AUTENTICADA · 1. Autenticación primero (no revela tenants) ------
    // Un Authorization presente pero malformado cae aquí y responde 401 (igual
    // que antes); no se degrada silenciosamente a anónimo (fail-closed).
    if (!authHeader.startsWith('Bearer ')) {
      return ctx.unauthorized('Token de autenticación requerido');
    }

    const token = authHeader.replace('Bearer ', '');

    let decoded: { id: number };
    try {
      decoded = await strapi
        .plugin('users-permissions')
        .service('jwt')
        .verify(token);
    } catch (err) {
      return ctx.unauthorized('Token inválido o expirado');
    }

    // El payload debe traer un `id` numérico positivo. Sin esta validación,
    // un token con estructura inesperada produciría claves de cache como
    // "undefined:slug" y un `where: { id: undefined }` de comportamiento
    // indefinido en la consulta de membership. Fallar cerrado.
    if (
      !decoded ||
      typeof decoded.id !== 'number' ||
      !Number.isFinite(decoded.id) ||
      decoded.id <= 0
    ) {
      return ctx.unauthorized('Token con estructura inválida');
    }

    // --- 2. Resuelve el tenant por slug (cacheado, solo activos) -------------
    const tenantDocumentId = await resolveTenantDocumentId(
      strapi,
      tenant,
      decoded.id,
    );

    if (!tenantDocumentId) {
      return ctx.forbidden('No tienes acceso a este tenant');
    }

    // --- 3. Membresía + estado de cuenta -------------------------------------
    // Cacheado por (usuario, tenant) para evitar una consulta por request
    // (ver ../utils/membership-cache; invalidado por los lifecycles de membership).
    // `blocked: false` en el filtro: un usuario bloqueado no obtiene membresía
    // aunque su JWT siga vigente (no esperamos a la expiración del token).
    let tenantRole = getCachedMembership(decoded.id, tenant);

    if (tenantRole === undefined) {
      const membership = await strapi.db
        .query('api::membership.membership')
        .findOne({
          where: {
            users_permissions_user: { id: decoded.id, blocked: false },
            tenant: { slug: tenant },
          },
          select: ['id', 'role'],
        });

      if (!membership) {
        return ctx.forbidden('No tienes acceso a este tenant');
      }

      tenantRole = membership.role;
      setCachedMembership(decoded.id, tenant, tenantRole);
    }

    ctx.state.tenant = tenant; // slug
    ctx.state.tenantDocumentId = tenantDocumentId; // documentId (para inyección en create)
    ctx.state.tenantRole = tenantRole; // owner | editor | viewer
    ctx.state.user = decoded;
    ctx.state.isPublic = false;

    await next();
  };
};
