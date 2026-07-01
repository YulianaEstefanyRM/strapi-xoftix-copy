/**
 * membership router
 *
 * Sin rutas públicas: la gestión de memberships es exclusiva del admin panel.
 * El CT está en TENANT_EXEMPT para el Document Service; exponerlo vía Content API
 * permitiría leer membresías cross-tenant si se habilitan permisos en users-permissions.
 */
export default {
  routes: [],
};
