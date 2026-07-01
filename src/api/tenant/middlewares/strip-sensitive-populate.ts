import type { Core } from '@strapi/strapi';

/**
 * Evita que el endpoint público de tenant exponga la relación `memberships`
 * (y, transitivamente, el email/rol de los demás miembros del tenant) a través de
 * `?populate=...`.
 *
 * Se sanea la RESPUESTA (no la query) para cubrir de forma uniforme todas las
 * formas de populate, incluida `populate=*`. El resto de relaciones del tenant
 * (categories, pages) son datos propios del tenant y sí pueden poblarse.
 */
export default (_config: unknown, _ctx: { strapi: Core.Strapi }) => {
  const strip = (entity: any): void => {
    if (entity && typeof entity === 'object' && 'memberships' in entity) {
      delete entity.memberships;
    }
  };

  return async (ctx: any, next: () => Promise<void>) => {
    await next();

    const body = ctx.response?.body;
    if (!body || typeof body !== 'object') {
      return;
    }

    if (Array.isArray(body.data)) {
      body.data.forEach(strip);
    } else {
      strip(body.data);
    }
  };
};
