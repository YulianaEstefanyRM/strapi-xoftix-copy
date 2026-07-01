import { invalidateTenant } from '../../../../utils/tenant-cache';
import { protectImmutableSlug } from '../../../../utils/lifecycle-helpers';

/**
 * Mantiene el cache de tenants (src/utils/tenant-cache.ts) consistente con la
 * tabla tenant. Un alta/edición/baja de tenant cambia qué tenants son válidos (o
 * su estado `active`/`slug`), así que limpiamos el cache ante cualquier mutación.
 * El conjunto es minúsculo y se reconstruye de forma lazy en la siguiente
 * petición, por lo que un clear completo es más barato que rastrear slugs
 * individuales.
 */
export default {
  beforeUpdate(event: { params?: { data?: any } }) {
    // El slug es la clave de tenant (header X-Tenant); no debe cambiar post-creación.
    protectImmutableSlug(event);
  },
  afterCreate() {
    invalidateTenant();
  },
  afterUpdate() {
    invalidateTenant();
  },
  afterDelete() {
    invalidateTenant();
  },
  afterDeleteMany() {
    invalidateTenant();
  },
};
