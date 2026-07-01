import type { Core } from '@strapi/strapi';

/**
 * Saneador global de respuestas de la API pública. Elimina la relación
 * `memberships` (PII de co-miembros: email/username/rol) de CUALQUIER respuesta
 * `/api/*`, sin importar la ruta ni la forma del `populate`.
 *
 * Motivo (I-2): la relación `memberships` podía alcanzarse vía populate desde
 * cualquier recurso scoped (p.ej. `GET /api/pages?populate[tenant][populate][memberships]=*`),
 * no solo desde la ruta de tenant. `membership` no tiene rutas públicas, así que
 * ninguna respuesta legítima necesita devolver esta relación.
 *
 * Excepción: `/api/users/me` puede devolver las membresías DEL PROPIO usuario
 * (son sus datos: sirven para que el frontend sepa sus tenants/roles).
 *
 * Complementa el límite de profundidad de `strapi::query` (config/middlewares.ts):
 * la profundidad acota la traversía y este saneo elimina la relación por completo.
 */
const SENSITIVE_KEYS = ['memberships'];
const MAX_DEPTH = 8;

function sanitize(node: unknown, depth: number): void {
  if (depth > MAX_DEPTH || node === null || typeof node !== 'object') {
    return;
  }

  if (Array.isArray(node)) {
    for (const item of node) sanitize(item, depth + 1);
    return;
  }

  const obj = node as Record<string, unknown>;
  for (const key of SENSITIVE_KEYS) {
    if (key in obj) delete obj[key];
  }
  for (const value of Object.values(obj)) {
    sanitize(value, depth + 1);
  }
}

export default (_config: unknown, _ctx: { strapi: Core.Strapi }) => {
  return async (ctx: any, next: () => Promise<void>) => {
    await next();

    const url: string | undefined = ctx.request?.url;
    if (!url || !url.startsWith('/api/')) {
      return;
    }

    // El usuario puede ver sus propias membresías en /api/users/me.
    if (url.startsWith('/api/users/me')) {
      return;
    }

    const body = ctx.response?.body;
    if (body && typeof body === 'object') {
      sanitize((body as Record<string, unknown>).data, 0);
    }
  };
};
