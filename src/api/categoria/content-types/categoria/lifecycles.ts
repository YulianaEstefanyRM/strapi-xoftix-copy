import {
  protectImmutableSlug,
  ensureUniqueSlugPerTenant,
} from '../../../../utils/lifecycle-helpers';

/**
 * - beforeCreate: el slug es único POR TENANT (ya no es `uid` global); se genera
 *   desde `name` si falta. Ver src/utils/lifecycle-helpers.ts.
 * - beforeUpdate: el slug es inmutable (no se regenera al cambiar el nombre).
 */
export default {
  async beforeCreate(event: { params?: { data?: any } }) {
    await ensureUniqueSlugPerTenant(event, 'api::categoria.categoria', 'name');
  },
  beforeUpdate(event: { params?: { data?: any } }) {
    protectImmutableSlug(event);
  },
};
