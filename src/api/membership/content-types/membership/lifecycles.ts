import type { Core } from '@strapi/strapi';

async function computeLabel(
  data: Record<string, unknown>,
  strapi: Core.Strapi
): Promise<string | undefined> {
  // Resolvemos tenant y role — pueden venir como ID o como objeto populado
  const tenantId = typeof data.tenant === 'object'
    ? (data.tenant as any)?.id
    : data.tenant;
  const role = typeof data.role === 'object'
    ? (data.role as any)?.name ?? data.role
    : data.role;

  if (!tenantId || !role) return undefined;

  const tenant = await strapi.db.query('api::tenant.tenant').findOne({
    where: { id: tenantId },
    select: ['name'],
  });

  if (!tenant) return undefined;
  return `${tenant.name} (${role})`;
}

export default {
  async beforeCreate(event) {
    const label = await computeLabel(event.params.data, strapi);
    if (label) event.params.data.label = label;
  },

  async beforeUpdate(event) {
    // Solo recalcular si cambia tenant o role
    const { data } = event.params;
    if ('tenant' in data || 'role' in data) {
      // Para beforeUpdate necesitamos el registro actual para rellenar lo que falta
      const current = await strapi.db.query('api::membership.membership').findOne({
        where: { id: event.params.where.id },
        populate: ['tenant'],
      });
      const merged = {
        tenant: data.tenant ?? current?.tenant?.id,
        role: data.role ?? current?.role,
      };
      const label = await computeLabel(merged, strapi);
      if (label) event.params.data.label = label;
    }
  },
};