/**
 * Cache en memoria para la resolución de tenants (slug -> documentId de tenant).
 *
 * Los tenants son data-driven (`api::tenant.tenant`) y pueden crearse, editarse o
 * eliminarse en runtime, por lo que este cache se invalida activamente desde los
 * lifecycles de tenant (ver src/api/tenant/content-types/tenant/lifecycles.ts).
 * El TTL es solo una red de seguridad por si alguna invalidación se llegara a perder.
 */

type CacheEntry = {
  documentId: string;
  expiresAt: number;
};

const TTL_MS = 60_000;

const cache = new Map<string, CacheEntry>();

export function getCachedTenant(slug: string): string | undefined {
  const entry = cache.get(slug);

  if (!entry) {
    return undefined;
  }

  if (entry.expiresAt <= Date.now()) {
    cache.delete(slug);
    return undefined;
  }

  return entry.documentId;
}

export function setCachedTenant(slug: string, documentId: string): void {
  cache.set(slug, { documentId, expiresAt: Date.now() + TTL_MS });
}

export function invalidateTenant(slug?: string): void {
  if (slug) {
    cache.delete(slug);
    return;
  }

  cache.clear();
}
