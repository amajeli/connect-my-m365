/**
 * Tiny read-through cache for page data.
 *
 * Returning to a tab currently re-downloads every row even when nothing changed.
 * These two helpers fix that:
 *
 *  - `remember(key, loader, ttlMs)` caches a promise's result for a short window
 *    and SHARES the in-flight request, so two components mounting at once make
 *    one network call instead of two.
 *  - `forget(key)` / `forgetAll()` drop entries after a write so the next read is
 *    fresh.
 *
 * Deliberately not a data layer: no persistence, no background refresh. It exists
 * so a page revisit inside the TTL is instant and costs nothing.
 */

type Entry = { at: number; value: Promise<unknown> };

const store = new Map<string, Entry>();

const DEFAULT_TTL = 60_000;

export function remember<T>(key: string, loader: () => Promise<T>, ttlMs = DEFAULT_TTL): Promise<T> {
  const existing = store.get(key);
  if (existing && Date.now() - existing.at < ttlMs) {
    return existing.value as Promise<T>;
  }

  const value = loader().catch((error) => {
    // Never cache a failure — the next read should be allowed to retry.
    store.delete(key);
    throw error;
  });

  store.set(key, { at: Date.now(), value });
  return value;
}

export function forget(key: string): void {
  store.delete(key);
}

/** Drop every entry whose key starts with the given prefix. */
export function forgetPrefix(prefix: string): void {
  for (const key of Array.from(store.keys())) {
    if (key.startsWith(prefix)) store.delete(key);
  }
}

export function forgetAll(): void {
  store.clear();
}