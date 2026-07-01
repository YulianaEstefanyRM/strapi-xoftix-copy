import type { Core } from '@strapi/strapi';
import { TENANT_SCOPED, TENANT_EXEMPT } from './utils/tenant-scope';
import { createTenantScopeMiddleware } from './utils/document-tenant-scope';
import { seedDev } from './seed/dev-seed';

const PLACEHOLDER_SECRET = /tobemodified/i;

const REQUIRED_SECRETS = [
  'APP_KEYS',
  'JWT_SECRET',
  'ADMIN_JWT_SECRET',
  'API_TOKEN_SALT',
  'TRANSFER_TOKEN_SALT',
  'ENCRYPTION_KEY',
];

// Acciones de plugin que SÍ pueden concederse a roles públicos sin romper el
// aislamiento por tenant (login, registro/confirm, perfil propio). Cualquier otra
// acción `plugin::*` en un rol público/authenticated se considera fuga potencial
// cross-tenant (ver Guard 3). La media (`plugin::upload.*`) NO está en la allowlist
// a propósito: la library es global; si se necesita, añádela explícitamente y
// documenta que los archivos no contienen datos sensibles por tenant.
const PLUGIN_PERMISSION_ALLOWLIST: ReadonlySet<string> = new Set<string>([
  'plugin::users-permissions.auth.callback',
  'plugin::users-permissions.auth.connect',
  'plugin::users-permissions.auth.register',
  'plugin::users-permissions.auth.emailConfirmation',
  'plugin::users-permissions.auth.sendEmailConfirmation',
  'plugin::users-permissions.auth.forgotPassword',
  'plugin::users-permissions.auth.resetPassword',
  'plugin::users-permissions.user.me',
]);

export default {
  register({ strapi }: { strapi: Core.Strapi }) {
    // El aislamiento multi-tenant vive en este middleware del Document Service
    // (ver src/utils/document-tenant-scope.ts).
    strapi.documents.use(createTenantScopeMiddleware(strapi));

    // GraphQL es de SOLO LECTURA: se eliminan del schema las mutations
    // auto-generadas (shadow CRUD) de TODOS los content types `api::*`. Iterar
    // sobre el registro completo (en vez de una lista fija) garantiza que un
    // content type nuevo quede sin mutations automáticamente. Las queries
    // (find/findOne) se conservan y pasan por el Document Service, donde el scope
    // por tenant (L2) ya las cubre. Las mutations de users-permissions
    // (login/register/...) no son shadow CRUD y permanecen en el schema, pero
    // quedan neutralizadas: inalcanzables sin el guard de tenant (L1), el
    // service-account es `viewer` (sin escritura en L2) e introspection está
    // apagada en producción.
    const graphqlPlugin = strapi.plugin('graphql');
    if (graphqlPlugin) {
      const extension: any = graphqlPlugin.service('extension');

      // Solo lectura: deshabilitar todas las mutations shadow-CRUD de api::*
      for (const uid of Object.keys(strapi.contentTypes)) {
        if (uid.startsWith('api::')) {
          extension.shadowCRUD(uid).disableMutations();
        }
      }

      // Membership: PII sensible. Queries eliminadas del schema (no depender de strip-sensitive).
      extension.shadowCRUD('api::membership.membership').disableQueries();

      // Defensivo: upload es REST-only y global (no tenant-scoped).
    // extension.shadowCRUD('plugin::upload.file').disable();
    extension.shadowCRUD('plugin::upload.file').disableMutations();
    }
  },

  async bootstrap({ strapi }: { strapi: Core.Strapi }) {
    // --- Guard 1: todo content type api debe estar clasificado explícitamente
    // Un content type `api::*` olvidado se serviría SIN SCOPE (sin entrada en
    // TENANT_SCOPED -> el middleware hace next() temprano -> lectura/escritura
    // cross-tenant total). Falla el arranque en vez de filtrar.
    const classified = new Set<string>([
      ...Object.keys(TENANT_SCOPED),
      ...TENANT_EXEMPT,
    ]);

    const unclassified = Object.keys(strapi.contentTypes).filter(
      (uid) => uid.startsWith('api::') && !classified.has(uid)
    );

    if (unclassified.length > 0) {
      throw new Error(
        `[tenant-scope] Content types sin clasificar en TENANT_SCOPED ni ` +
          `TENANT_EXEMPT: ${unclassified.join(', ')}. Todo content type api:: ` +
          `debe clasificarse explícitamente para evitar fugas cross-tenant ` +
          `(ver src/utils/tenant-scope.ts).`
      );
    }

    // Avisa de entradas obsoletas del registro (un uid clasificado que ya no existe).
    for (const uid of classified) {
      if (uid.startsWith('api::') && !strapi.contentTypes[uid]) {
        strapi.log.warn(
          `[tenant-scope] uid clasificado que ya no existe: ${uid}`
        );
      }
    }

    // --- Guard 1b: el endpoint de GraphQL debe quedar bajo el guard de tenant -
    // El middleware `global::tenant` solo resuelve tenant para URLs que empiezan
    // por `/api/` (src/middlewares/tenant.ts); y el scope L2 NO filtra si no hay
    // tenant en contexto (falla en abierto, document-tenant-scope.ts). Si el
    // endpoint de GraphQL cae fuera de `/api/`, las queries se servirían SIN
    // scope -> fuga cross-tenant total. Falla el arranque en vez de filtrar.
    const graphqlPlugin = strapi.plugin('graphql');
    if (graphqlPlugin) {
      const endpoint = (graphqlPlugin.config as any)('endpoint', '/graphql');
      if (!String(endpoint).startsWith('/api/')) {
        throw new Error(
          `[tenant-scope] El endpoint de GraphQL ("${endpoint}") debe empezar ` +
            `por "/api/" para quedar cubierto por el middleware global::tenant; ` +
            `de lo contrario las queries GraphQL se servirían SIN scope de tenant ` +
            `(fuga cross-tenant). Ajusta graphql.config.endpoint en config/plugins.ts.`
        );
      }
    }

    // --- Guard 2: preflight de producción (cliente de BD + SSL + secretos) ---
    // La base de datos de producción objetivo es PostgreSQL remoto; SQLite es solo
    // para desarrollo. Rechaza un arranque productivo inseguro.
    if (process.env.NODE_ENV === 'production') {
      const dbClient = strapi.config.get('database.connection.client');

      if (dbClient !== 'postgres') {
        throw new Error(
          `[preflight] DATABASE_CLIENT debe ser "postgres" en producción ` +
            `(actual: "${dbClient ?? 'undefined'}"). SQLite solo es válido en ` +
            `desarrollo.`
        );
      }

      // La BD de producción es PostgreSQL remoto: el tráfico (credenciales + datos
      // de todos los tenants) DEBE ir cifrado. `config/database.ts` deja `ssl` en
      // `false` salvo que DATABASE_SSL=true; rechazamos un arranque productivo sin SSL.
      const dbSsl = strapi.config.get('database.connection.connection.ssl');

      if (!dbSsl) {
        throw new Error(
          `[preflight] DATABASE_SSL debe estar activo en producción (BD remota). ` +
            `Define DATABASE_SSL=true (y DATABASE_SSL_REJECT_UNAUTHORIZED=true salvo ` +
            `con un CA propio) antes de desplegar.`
        );
      }

      const insecure = REQUIRED_SECRETS.filter((name) => {
        const value = process.env[name];
        return !value || PLACEHOLDER_SECRET.test(value);
      });

      if (insecure.length > 0) {
        throw new Error(
          `[preflight] Secretos sin rotar o vacíos en producción: ` +
            `${insecure.join(', ')}. Genera valores únicos ` +
            `(p.ej. \`openssl rand -base64 32\`) antes de desplegar.`
        );
      }
    }

    // --- Guard 3: los content types de plugin son GLOBALES (no tenant-scoped) -
    // El aislamiento multi-tenant solo cubre los CT `api::*` clasificados en
    // TENANT_SCOPED; toda colección `plugin::*` (p.ej. `plugin::users-permissions.user`,
    // `plugin::upload.file`) queda fuera del scope L2 y depende solo de los permisos
    // de rol. Conceder un permiso de plugin a `public`/`authenticated` habilita acceso
    // cross-tenant (enumeración de usuarios, media compartida, etc.). Se auditan TODOS
    // los permisos de plugin contra una allowlist explícita: en producción se aborta el
    // arranque; en desarrollo se avisa (para no romper un setup que lo necesite).
    try {
      const pluginPerms = await strapi.db
        .query('plugin::users-permissions.permission')
        .findMany({
          where: {
            action: { $startsWith: 'plugin::' },
            role: { type: { $in: ['public', 'authenticated'] } },
          },
          populate: { role: true },
        });

      const offending = pluginPerms.filter(
        (p: any) => !PLUGIN_PERMISSION_ALLOWLIST.has(p.action)
      );

      if (offending.length > 0) {
        const detail = offending
          .map((p: any) => `${p.role?.type}:${p.action}`)
          .join(', ');
        const message =
          `[plugin-scope-guard] Permisos de plugin (GLOBALES, no tenant-scoped) ` +
          `concedidos a roles públicos: ${detail}. Habilitan acceso cross-tenant ` +
          `(p.ej. enumeración de usuarios o media compartida). Revísalo en ` +
          `Settings > Roles, o añade la acción a PLUGIN_PERMISSION_ALLOWLIST si es ` +
          `intencional (ver src/index.ts).`;

        if (process.env.NODE_ENV === 'production') {
          throw new Error(message);
        }
        strapi.log.warn(message);
      }
    } catch (err) {
      // Un fallo de la consulta no debe enmascarar un abort de producción.
      if (
        process.env.NODE_ENV === 'production' &&
        err instanceof Error &&
        err.message.startsWith('[plugin-scope-guard]')
      ) {
        throw err;
      }
      strapi.log.warn(
        `[plugin-scope-guard] no se pudieron verificar permisos de plugin: ${(err as Error).message}`
      );
    }

    // --- Guard 4: auto-registro desactivado por defecto ---------------------
    // /api/auth/* está excluido del scope de tenant; el registro abierto crea
    // cuentas sin membership (inofensivas pero ruidosas/spam). Se fuerza en cada
    // arranque según ALLOW_REGISTER (default false). Tolerante a fallos.
    try {
      const allowRegister = process.env.ALLOW_REGISTER === 'true';
      const store = strapi.store({
        type: 'plugin',
        name: 'users-permissions',
        key: 'advanced',
      });
      const advanced = (await store.get()) as Record<string, unknown> | null;

      if (advanced && advanced.allow_register !== allowRegister) {
        await store.set({ value: { ...advanced, allow_register: allowRegister } });
        strapi.log.info(`[auth] allow_register = ${allowRegister}`);
      }
    } catch (err) {
      strapi.log.warn(
        `[auth] no se pudo ajustar allow_register: ${(err as Error).message}`
      );
    }

    // --- Seed de desarrollo (permisos + datos demo) -------------------------
    // Nunca corre en producción. Envuelto en try/catch para que un fallo de seed
    // no impida el arranque del servidor.
    try {
      await seedDev(strapi);
    } catch (err) {
      strapi.log.error(`[seed] falló el seed de desarrollo: ${(err as Error).message}`);
    }
  },
};
