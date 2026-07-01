import type { Core } from '@strapi/strapi';

/**
 * Seed de desarrollo (análogo a los changesets `add-data` de Liquibase con
 * `contexts: dev` que usa el microservicio zm).
 *
 * - NUNCA corre en producción (`NODE_ENV === 'production'`).
 * - Idempotente: los permisos se crean solo si faltan; los datos demo se omiten
 *   si ya existe algún tenant.
 * - Se puede desactivar con `SEED_DEMO=false` (los permisos igual se siembran).
 *
 * Se invoca desde `bootstrap()` (src/index.ts), envuelto en try/catch para que
 * un fallo de seed nunca impida el arranque.
 */

// Acciones a habilitar para el rol "authenticated". La API pública es
// tenant-scoped (middleware src/middlewares/tenant.ts), así que el contenido se
// consume autenticado. `membership` NO se expone: se gestiona desde el admin.
const AUTHENTICATED_PERMISSIONS: Record<string, string[]> = {
  // El tenant es de solo lectura desde la API (create/update/delete los bloquea
  // el Document Service middleware); find/findOne quedan scoped a su propio tenant.
  'api::tenant.tenant': ['find', 'findOne'],
  'api::categoria.categoria': ['find', 'findOne', 'create', 'update', 'delete'],
  'api::product.product': ['find', 'findOne', 'create', 'update', 'delete'],
  'api::page.page': ['find', 'findOne', 'create', 'update', 'delete'],
};

// Estructura de datos demo: un tenant con sus categorias y los products de cada una.
const DEMO_TENANTS = [
  {
    tenant: { name: 'Xoftix', slug: 'xoftix', active: true },
    categorias: [
      { name: 'Servicios', slug: 'servicios', products: ['Consultoría', 'Soporte'] },
      { name: 'Recursos', slug: 'recursos', products: ['eBook de onboarding'] },
    ],
  },
  {
    tenant: { name: 'Zero', slug: 'zero', active: true },
    categorias: [{ name: 'Blog', slug: 'blog', products: ['Primer post'] }],
  },
  {
    tenant: { name: 'Documentia', slug: 'documentia', active: true },
    categorias: [
      { name: 'Plantillas', slug: 'plantillas', products: ['Plantilla base'] },
      { name: 'Guías', slug: 'guias', products: ['Guía rápida'] },
      { name: 'Herramientas', slug: 'herramientas', products: ['Conversor PDF'] },
    ],
  },
];

const DEMO_USER = {
  username: 'demo-xoftix',
  email: 'demo@xoftix.com',
  password: 'Demo12345',
};

async function ensurePermission(
  strapi: Core.Strapi,
  roleId: number,
  action: string
): Promise<void> {
  const existing = await strapi.db
    .query('plugin::users-permissions.permission')
    .findOne({ where: { action, role: roleId } });

  if (!existing) {
    await strapi.db
      .query('plugin::users-permissions.permission')
      .create({ data: { action, role: roleId } });
  }
}

async function seedPermissions(strapi: Core.Strapi): Promise<void> {
  const role = await strapi.db
    .query('plugin::users-permissions.role')
    .findOne({ where: { type: 'authenticated' } });

  if (!role) {
    strapi.log.warn('[seed] rol "authenticated" no encontrado; permisos omitidos');
    return;
  }

  for (const [uid, actions] of Object.entries(AUTHENTICATED_PERMISSIONS)) {
    for (const action of actions) {
      await ensurePermission(strapi, role.id, `${uid}.${action}`);
    }
  }

  strapi.log.info('[seed] permisos del rol "authenticated" asegurados');
}

async function seedDemoData(strapi: Core.Strapi): Promise<void> {
  // Idempotencia: si ya hay tenants, no recreamos datos demo.
  const tenantCount = await strapi.db.query('api::tenant.tenant').count();
  if (tenantCount > 0) {
    strapi.log.info('[seed] ya existen tenants; datos demo omitidos');
    return;
  }

  const authRole = await strapi.db
    .query('plugin::users-permissions.role')
    .findOne({ where: { type: 'authenticated' } });

  // El servicio `user.add` usa el Document Service, que hashea el password solo.
  const demoUser = await strapi
    .plugin('users-permissions')
    .service('user')
    .add({
      ...DEMO_USER,
      confirmed: true,
      blocked: false,
      provider: 'local',
      role: authRole?.id,
    });

  let firstTenantDocumentId: string | undefined;

  for (const block of DEMO_TENANTS) {
    // tenant: draftAndPublish:false -> queda activo directamente.
    const tenant = await strapi
      .documents('api::tenant.tenant')
      .create({ data: block.tenant });

    if (!firstTenantDocumentId) {
      firstTenantDocumentId = tenant.documentId;
    }

    for (const cat of block.categorias) {
      const categoria = await strapi.documents('api::categoria.categoria').create({
        data: { name: cat.name, slug: cat.slug, tenant: tenant.documentId },
      });

      for (const productName of cat.products) {
        const product = await strapi.documents('api::product.product').create({
          data: { name: productName, category: categoria.documentId },
        });
        await strapi
          .documents('api::product.product')
          .publish({ documentId: product.documentId });
      }
    }
  }

  // Membership: el usuario demo es OWNER del primer tenant (Xoftix).
  await strapi.documents('api::membership.membership').create({
    data: {
      users_permissions_user: demoUser.id,
      tenant: firstTenantDocumentId,
      role: 'owner',
    },
  });

  // No registramos la password en logs (mal hábito incluso en dev); está en la
  // constante DEMO_USER de este archivo para quien necesite las credenciales.
  strapi.log.info(
    `[seed] datos demo creados: ${DEMO_TENANTS.length} tenants + categorias/products, ` +
      `membership owner para ${DEMO_USER.email} en "xoftix"`
  );
}

/**
 * Punto de entrada del seed. Llamar desde bootstrap().
 */
export async function seedDev(strapi: Core.Strapi): Promise<void> {
  if (process.env.NODE_ENV === 'production') {
    return;
  }

  await seedPermissions(strapi);

  if (process.env.SEED_DEMO !== 'false') {
    await seedDemoData(strapi);
  }
}
