/**
 * Registro central que clasifica cada content type de la API para el scope de tenant.
 *
 * Es la única fuente de verdad que usa el middleware del Document Service
 * (src/index.ts). Todo content type `api::*` expuesto públicamente DEBE aparecer
 * en TENANT_SCOPED o en TENANT_EXEMPT. El guard de arranque (src/index.ts) hace
 * fallar el inicio si un content type `api::*` falta en ambos, de modo que un
 * content type nuevo nunca pueda filtrar datos cross-tenant por olvido silencioso.
 *
 *  - `self`:     la entidad ES el tenant (`api::tenant.tenant`); con scope por
 *    `slug == tenant`.
 *  - `relation`: la entidad llega al tenant por una ruta de relaciones (`field`),
 *    que puede ser directa (`'tenant'`) o anidada con puntos (`'category.tenant'`);
 *    con scope por `<field>.slug == tenant`.
 */
export type TenantScope =
  | { type: 'relation'; field: string }
  | { type: 'self' };

export const TENANT_SCOPED: Record<string, TenantScope> = {
  // El tenant es la raíz del scope: se filtra por su propio slug.
  'api::tenant.tenant': { type: 'self' },

  // Una categoria pertenece directamente a un tenant.
  'api::categoria.categoria': { type: 'relation', field: 'tenant' },

  // Un product no tiene tenant directo: se resuelve a través de su categoria.
  // El campo de relación en product se llama `category` (no `categoria`).
  'api::product.product': { type: 'relation', field: 'category.tenant' },
  'api::page.page': { type: 'relation', field: 'tenant' },
  'api::home.home': { type: 'relation', field: 'tenant' },
};

/**
 * Content types intencionalmente NO scoped por tenant. Listar uno aquí es una
 * decisión explícita y revisada, no una omisión.
 */
export const TENANT_EXEMPT: ReadonlySet<string> = new Set<string>([
  'api::membership.membership',
  // Tabla puente USER↔TENANT y fuente de verdad del acceso. El middleware de
  // tenant-scope no aplica aquí porque scopearla crearía una dependencia
  // circular (necesitas membership para saber a qué tenants accede el usuario,
  // pero no podrías leer membership sin un tenant ya resuelto). El acceso se
  // controla en el middleware (src/middlewares/tenant.ts) y por rol.
]);
