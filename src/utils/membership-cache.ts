/**
 * Cache en memoria de la membresía resuelta (userId + tenantSlug -> rol).
 *
 * El lookup de membership ocurre en CADA petición de la API (src/middlewares/tenant.ts);
 * cachear el rol evita una consulta por request. Las membresías cambian poco y se
 * gestionan desde el admin, así que se invalida activamente desde los lifecycles de
 * membership (src/api/membership/content-types/membership/lifecycles.ts). El TTL corto
 * es una red de seguridad.
 *
 * Nota: solo se cachean resultados POSITIVOS (el usuario es miembro). El estado
 * `blocked` se vuelve a comprobar en cache-miss y, de forma autoritativa, en el auth
 * de ruta de users-permissions en cada request; por eso el TTL puede ser corto sin
 * abrir una ventana real para usuarios bloqueados.
 */

type CacheEntry = {
  role: string;
  expiresAt: number;
};

const TTL_MS = 30_000;

const cache = new Map<string, CacheEntry>();

function keyOf(userId: number | string, tenantSlug: string): string {
  return `${userId}:${tenantSlug}`;
}

export function getCachedMembership(
  userId: number | string,
  tenantSlug: string
): string | undefined {
  const entry = cache.get(keyOf(userId, tenantSlug));

  if (!entry) {
    return undefined;
  }

  if (entry.expiresAt <= Date.now()) {
    cache.delete(keyOf(userId, tenantSlug));
    return undefined;
  }

  return entry.role;
}

export function setCachedMembership(
  userId: number | string,
  tenantSlug: string,
  role: string
): void {
  cache.set(keyOf(userId, tenantSlug), { role, expiresAt: Date.now() + TTL_MS });
}

/** Invalida todo el cache (las membresías son pocas; un clear completo es barato). */
export function invalidateMembership(): void {
  cache.clear();
}
