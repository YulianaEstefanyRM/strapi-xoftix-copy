/**
 * tenant router
 *
 * `find`/`findOne` saneados con `strip-sensitive-populate` para no exponer la
 * relación `memberships` (PII de co-miembros) vía ?populate=. create/update/delete
 * los bloquea el middleware del Document Service (el tenant se gestiona en el admin).
 */

import { factories } from '@strapi/strapi';

export default factories.createCoreRouter('api::tenant.tenant', {
  config: {
    find: { middlewares: ['api::tenant.strip-sensitive-populate'] },
    findOne: { middlewares: ['api::tenant.strip-sensitive-populate'] },
  },
});
