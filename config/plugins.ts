import type { Core } from '@strapi/strapi';

const config = ({ env }: Core.Config.Shared.ConfigParams): Core.Config.Plugin => ({
  'users-permissions': {
    config: {
      // Vida del JWT de la Content API. Corta por defecto: los tokens son
      // portadores (bearer) y no hay revocación, así que limitamos la ventana.
      jwt: {
        expiresIn: env('JWT_EXPIRES_IN', '1d'),
      },
    },
  },

  // GraphQL de SOLO LECTURA para los portales Astro (uno por tenant).
  //
  // - `endpoint: '/api/graphql'` hace que la petición caiga bajo el guard del
  //   middleware `global::tenant` (solo procesa URLs `/api/*`, ver
  //   src/middlewares/tenant.ts), que exige X-Tenant + JWT + membership ANTES de
  //   llegar a los resolvers. Las queries shadow-CRUD pasan por el Document
  //   Service, así que el scope por tenant (L2) se aplica igual que en REST.
  //   El guard de arranque (src/index.ts) aborta si este endpoint deja de caer
  //   bajo `/api/`.
  // - Las mutations auto-generadas se eliminan del schema en `register()`
  //   (src/index.ts) vía la extension service; `shadowCRUD` debe seguir activo
  //   para que existan las queries.
  // - Endurecimiento de producción: introspection y Sandbox apagados; límites
  //   acotados (amountLimit default 100; depthLimit default 10 en el plugin).
  graphql: {
    config: {
      endpoint: '/api/graphql',
      shadowCRUD: true,
      landingPage: false,
      amountLimit: 100,
      depthLimit: 7,
      apolloServer: {
        introspection: env('NODE_ENV') !== 'production',
      },
    },
  },
});

export default config;
