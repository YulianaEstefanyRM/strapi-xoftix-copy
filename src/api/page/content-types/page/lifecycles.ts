import {
  protectImmutableSlug,
  ensureUniqueSlugPerTenant,
} from '../../../../utils/lifecycle-helpers';

/**
 * - beforeCreate: el slug es único POR TENANT (ya no es `uid` global); se genera
 *   desde `title` si falta. Ver src/utils/lifecycle-helpers.ts.
 * - beforeUpdate: el slug es inmutable (no se regenera al cambiar el título).
 */
export default {
  async beforeCreate(event: { params?: { data?: any } }) {
    await ensureUniqueSlugPerTenant(event, 'api::page.page', 'title');
  },
  beforeUpdate(event: { params?: { data?: any } }) {
    protectImmutableSlug(event);
  },
};
