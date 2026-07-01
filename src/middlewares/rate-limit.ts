import type { Core } from '@strapi/strapi';

type Bucket = { count: number; resetAt: number };

const buckets = new Map<string, Bucket>();

const WINDOW_MS = 60_000;
const MAX_REQUESTS = Number(process.env.RATE_LIMIT_MAX ?? 120);

const AUTH_PATHS = ['/api/auth/', '/api/connect/'];
const AUTH_MAX = Number(process.env.AUTH_RATE_LIMIT_MAX ?? 10);
const AUTH_WINDOW_MS = 60_000;

// Cuando el mapa supera este tamaño hacemos un barrido perezoso de buckets
// expirados para que no crezca sin límite (fuga de memoria / DoS de baja señal).
const SWEEP_THRESHOLD = 5_000;

function sweepExpired(now: number): void {
  for (const [key, bucket] of buckets) {
    if (now >= bucket.resetAt) {
      buckets.delete(key);
    }
  }
}

/**
 * Normaliza el path para la clave del bucket: elimina la query y colapsa los
 * segmentos que parecen documentIds (>=20 alfanuméricos, formato Strapi v5) o ids
 * numéricos a un placeholder. Sin esto, `/api/products/<id>` genera un bucket por
 * cada id y diluye el límite efectivo de una misma operación (N-3).
 */
function normalizeRateLimitPath(url: string): string {
  return url
    .split('?')[0]
    .replace(/\/[a-z0-9]{20,}/gi, '/:id')
    .replace(/\/\d+/g, '/:num');
}

type RateLimitCtx = {
  request: { url: string; ip?: string };
  status: number;
  set: (field: string, value: string) => void;
};

function setRateLimitHeaders(
  ctx: RateLimitCtx,
  bucket: Bucket,
  limit: number
): void {
  ctx.set('X-RateLimit-Limit', String(limit));
  ctx.set('X-RateLimit-Remaining', String(Math.max(0, limit - bucket.count)));
  ctx.set('X-RateLimit-Reset', String(Math.ceil(bucket.resetAt / 1000)));
}

function applyRateLimit(
  ctx: RateLimitCtx,
  key: string,
  limit: number,
  windowMs: number,
  now: number,
  onExceeded: () => void
): 'allow' | 'deny' {
  if (buckets.size > SWEEP_THRESHOLD) {
    sweepExpired(now);
  }

  let bucket = buckets.get(key);

  if (!bucket || now >= bucket.resetAt) {
    bucket = { count: 1, resetAt: now + windowMs };
    buckets.set(key, bucket);
    setRateLimitHeaders(ctx, bucket, limit);
    return 'allow';
  }

  bucket.count += 1;

  if (bucket.count > limit) {
    setRateLimitHeaders(ctx, bucket, limit);
    ctx.set(
      'Retry-After',
      String(Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)))
    );
    onExceeded();
    ctx.status = 429;
    return 'deny';
  }

  setRateLimitHeaders(ctx, bucket, limit);
  return 'allow';
}

/**
 * Rate limiting simple en memoria para la API pública.
 * Clave: IP + ruta normalizada. En multi-réplica usar un store compartido (Redis)
 * o el reverse proxy.
 *
 * Rutas de autenticación (`/api/auth/*`, `/api/connect/*`) usan un límite más
 * estricto (AUTH_RATE_LIMIT_MAX, default 10/min) para mitigar brute force.
 *
 * `ctx.request.ip` requiere `proxy: true` en config/server.ts cuando hay un reverse
 * proxy/LB delante; sin eso la IP sería la del proxy y el límite se aplicaría global.
 * AVISO (N-1): si Strapi se expone DIRECTO (sin proxy), `IS_PROXIED` debe ser `false`,
 * de lo contrario `X-Forwarded-For` es spoofeable y el límite por IP se elude. En
 * producción se recomienda además aplicar rate limiting en el reverse proxy/API gateway.
 */
export default (_config: unknown, { strapi }: { strapi: Core.Strapi }) => {
  return async (ctx: RateLimitCtx, next: () => Promise<void>) => {
    if (!ctx.request.url.startsWith('/api/')) {
      return next();
    }

    const ip = ctx.request.ip ?? 'unknown';
    const now = Date.now();
    const isAuthPath = AUTH_PATHS.some((path) => ctx.request.url.startsWith(path));

    if (isAuthPath) {
      const authKey = `auth:${ip}`;
      const result = applyRateLimit(
        ctx,
        authKey,
        AUTH_MAX,
        AUTH_WINDOW_MS,
        now,
        () => {
          strapi.log.warn('[rate-limit] auth límite excedido', {
            ip,
            url: ctx.request.url,
          });
        }
      );

      if (result === 'deny') {
        return;
      }

      return next();
    }

    const key = `${ip}:${normalizeRateLimitPath(ctx.request.url)}`;
    const result = applyRateLimit(
      ctx,
      key,
      MAX_REQUESTS,
      WINDOW_MS,
      now,
      () => {
        strapi.log.warn('[rate-limit] límite excedido', { ip, url: ctx.request.url });
      }
    );

    if (result === 'deny') {
      return;
    }

    return next();
  };
};
