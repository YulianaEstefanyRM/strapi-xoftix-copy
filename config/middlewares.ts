import type { Core } from '@strapi/strapi';

const corsOrigins = (process.env.CORS_ORIGIN ?? 'http://localhost:3000')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

const config: Core.Config.Middlewares = [
  'strapi::logger',
  'strapi::errors',
  {
    name: 'strapi::security',
    config: {
      // CSP: se parte de los defaults de Strapi (necesarios para que el admin
      // cargue assets del marketplace) y se mantienen img/media para previews.
      contentSecurityPolicy: {
        useDefaults: true,
        directives: {
          'connect-src': ["'self'", 'https:'],
          'img-src': ["'self'", 'data:', 'blob:', 'market-assets.strapi.io'],
          'media-src': ["'self'", 'data:', 'blob:', 'market-assets.strapi.io'],
          upgradeInsecureRequests: null,
        },
      },
      // Anti-clickjacking: el admin no debe poder embeberse en un iframe.
      frameguard: { action: 'deny' },
      // HSTS (efectivo sobre HTTPS / detrás de un proxy con TLS).
      hsts: { maxAge: 31_536_000, includeSubDomains: true },
      referrerPolicy: { policy: 'no-referrer' },
    },
  },
  {
    name: 'strapi::cors',
    config: {
      origin: corsOrigins,
      methods: ['GET', 'POST', 'PUT', 'DELETE', 'HEAD', 'OPTIONS'],
      headers: ['Content-Type', 'Authorization', 'X-Tenant', 'Origin', 'Accept'],
      keepHeaderOnError: true,
    },
  },
  'strapi::poweredBy',
  {
    // Acota la complejidad de la query parseada: `depth` limita el anidamiento de
    // `populate[...][populate][...]` (mitiga populate profundo / joins costosos) y
    // `arrayLimit` el tamaño de listas en brackets. No es un control de PII por sí
    // solo: el saneo de `memberships` lo hace global::strip-sensitive.
    name: 'strapi::query',
    config: {
      arrayLimit: 100,
      depth: 10,
    },
  },
  'strapi::body',
  'strapi::session',
  'strapi::favicon',
  'strapi::public',
  'global::rate-limit',
  'global::tenant',
  // Saneo de respuesta (último: envuelve al controller). Elimina `memberships`
  // de toda respuesta /api salvo /api/users/me. Ver src/middlewares/strip-sensitive.ts.
  'global::strip-sensitive',
];

export default config;
