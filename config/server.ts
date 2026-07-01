import type { Core } from '@strapi/strapi';

const config = ({ env }: Core.Config.Shared.ConfigParams): Core.Config.Server => ({
  host: env('HOST', '0.0.0.0'),
  port: env.int('PORT', 1337),
  // Detrás de un reverse proxy / LB: confiar en X-Forwarded-* para obtener la IP
  // real del cliente (necesario para que el rate-limit por IP funcione) y para
  // cookies seguras. Desactivar (IS_PROXIED=false) solo si se expone directo.
  proxy: env.bool('IS_PROXIED', true),
  app: {
    keys: env.array('APP_KEYS'),
  },
});

export default config;
