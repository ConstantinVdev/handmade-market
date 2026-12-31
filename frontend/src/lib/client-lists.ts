import {mergeGuestWishlist} from '@/lib/products';

export const WISHLIST_STORAGE_KEY = 'handmade-market.wishlist-ids';
export const RECENTLY_VIEWED_STORAGE_KEY = 'handmade-market.recently-viewed-ids';
export const CLIENT_LISTS_EVENT = 'handmade-market:client-lists-changed';

export const MAX_RECENTLY_VIEWED = 12;
export const MAX_GUEST_WISHLIST = 50;

function getStorage(): Storage | null {
  if (typeof window === 'undefined') {
    return null;
  }
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function normalizeIds(value: unknown): number[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const unique: number[] = [];
  for (const item of value) {
    if (typeof item === 'number' && Number.isInteger(item) && item > 0 && !unique.includes(item)) {
      unique.push(item);
    }
  }
  return unique;
}

function readIds(key: string): number[] {
  const storage = getStorage();
  if (storage === null) {
    return [];
  }
  try {
    const raw = storage.getItem(key);
    return raw === null ? [] : normalizeIds(JSON.parse(raw) as unknown);
  } catch {
    return [];
  }
}

export function notifyClientListsChanged(): void {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') {
    return;
  }
  window.dispatchEvent(new Event(CLIENT_LISTS_EVENT));
}

function writeIds(key: string, ids: readonly number[]): number[] {
  const normalized = normalizeIds(ids);
  const storage = getStorage();
  if (storage !== null) {
    try {
      storage.setItem(key, JSON.stringify(normalized));
    } catch {
      // Blocked storage (private mode) keeps the list in memory for this render only.
    }
  }
  notifyClientListsChanged();
  return normalized;
}

export function readGuestWishlistIds(): number[] {
  return readIds(WISHLIST_STORAGE_KEY).slice(0, MAX_GUEST_WISHLIST);
}

export function isInGuestWishlist(productId: number): boolean {
  return readGuestWishlistIds().includes(productId);
}

export function toggleGuestWishlistId(productId: number): {ids: number[]; liked: boolean} {
  const current = readGuestWishlistIds();
  if (current.includes(productId)) {
    const ids = writeIds(WISHLIST_STORAGE_KEY, current.filter((id) => id !== productId));
    return {ids, liked: false};
  }
  // Newest favourite first so the wishlist page shows the latest additions on top.
  const ids = writeIds(WISHLIST_STORAGE_KEY, [productId, ...current].slice(0, MAX_GUEST_WISHLIST));
  return {ids, liked: true};
}

export function clearGuestWishlist(): void {
  writeIds(WISHLIST_STORAGE_KEY, []);
}

export function readRecentlyViewedIds(): number[] {
  return readIds(RECENTLY_VIEWED_STORAGE_KEY).slice(0, MAX_RECENTLY_VIEWED);
}

export function recordRecentlyViewedId(
  productId: number,
  max: number = MAX_RECENTLY_VIEWED
): number[] {
  if (!Number.isInteger(productId) || productId <= 0) {
    return readRecentlyViewedIds();
  }
  const current = readIds(RECENTLY_VIEWED_STORAGE_KEY).filter((id) => id !== productId);
  return writeIds(RECENTLY_VIEWED_STORAGE_KEY, [productId, ...current].slice(0, Math.max(max, 1)));
}

export function subscribeToClientLists(listener: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
    return () => undefined;
  }
  const handleStorage = (event: StorageEvent) => {
    if (
      event.key === null ||
      event.key === WISHLIST_STORAGE_KEY ||
      event.key === RECENTLY_VIEWED_STORAGE_KEY
    ) {
      listener();
    }
  };
  window.addEventListener(CLIENT_LISTS_EVENT, listener);
  window.addEventListener('storage', handleStorage);
  return () => {
    window.removeEventListener(CLIENT_LISTS_EVENT, listener);
    window.removeEventListener('storage', handleStorage);
  };
}

/**
 * Moves guest (localStorage) favourites into the account after sign-in.
 * Returns the merged server id list, or null when there was nothing to merge or the call failed.
 */
export async function syncGuestWishlistWithAccount(): Promise<number[] | null> {
  const guestIds = readGuestWishlistIds();
  if (guestIds.length === 0) {
    return null;
  }
  try {
    const merged = await mergeGuestWishlist(guestIds);
    clearGuestWishlist();
    return merged;
  } catch {
    // Keep the guest ids so the next authenticated page load can retry the merge.
    return null;
  }
}
