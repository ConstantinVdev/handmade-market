'use client';

import {useCallback, useEffect, useState, useSyncExternalStore} from 'react';
import {readStoredTokens, subscribeToAuthState} from '@/lib/auth';
import {
  readGuestWishlistIds,
  subscribeToClientLists,
  syncGuestWishlistWithAccount,
  toggleGuestWishlistId
} from '@/lib/client-lists';
import {fetchWishlist, toggleProductLike} from '@/lib/products';

export type WishlistMode = 'loading' | 'guest' | 'account';

export interface WishlistToggleResult {
  liked: boolean;
  /** Server like counter; null for guests, where only the local counter is adjusted. */
  likes_count: number | null;
}

export interface WishlistController {
  ids: readonly number[];
  mode: WishlistMode;
  toggle: (productId: number) => Promise<WishlistToggleResult | null>;
}

const EMPTY_IDS: readonly number[] = [];
const listeners = new Set<() => void>();

let currentIds: readonly number[] = EMPTY_IDS;
let accountIds: readonly number[] | null = null;
let accountRequest: Promise<void> | null = null;

function emitIds(ids: readonly number[]): void {
  currentIds = ids;
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): readonly number[] {
  return currentIds;
}

function getServerSnapshot(): readonly number[] {
  return EMPTY_IDS;
}

function resetAccountCache(): void {
  accountIds = null;
  accountRequest = null;
}

function loadAccountIds(): Promise<readonly number[]> {
  if (accountIds !== null) {
    return Promise.resolve(accountIds);
  }
  if (accountRequest === null) {
    // One merge + one wishlist read per session, shared by every card on the page.
    accountRequest = (async () => {
      await syncGuestWishlistWithAccount();
      const wishlist = await fetchWishlist();
      accountIds = wishlist.product_ids;
    })().finally(() => {
      accountRequest = null;
    });
  }
  return accountRequest.then(
    () => accountIds ?? EMPTY_IDS,
    () => EMPTY_IDS
  );
}

export function useWishlist(): WishlistController {
  const ids = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const [mode, setMode] = useState<WishlistMode>('loading');

  useEffect(() => {
    let cancelled = false;

    const refresh = async () => {
      if (readStoredTokens() === null) {
        resetAccountCache();
        if (!cancelled) {
          emitIds(readGuestWishlistIds());
          setMode('guest');
        }
        return;
      }
      setMode('loading');
      const list = await loadAccountIds();
      if (!cancelled) {
        emitIds(list);
        setMode('account');
      }
    };

    void refresh();
    const unsubscribeAuth = subscribeToAuthState(() => {
      void refresh();
    });
    const unsubscribeLists = subscribeToClientLists(() => {
      if (readStoredTokens() === null) {
        emitIds(readGuestWishlistIds());
      }
    });
    return () => {
      cancelled = true;
      unsubscribeAuth();
      unsubscribeLists();
    };
  }, []);

  const toggle = useCallback(
    async (productId: number): Promise<WishlistToggleResult | null> => {
      if (readStoredTokens() === null) {
        const {ids: nextIds, liked} = toggleGuestWishlistId(productId);
        emitIds(nextIds);
        return {liked, likes_count: null};
      }
      try {
        const result = await toggleProductLike(productId);
        if (accountIds === null) {
          emitIds(await loadAccountIds());
        } else {
          const next = result.liked
            ? [...accountIds.filter((id) => id !== productId), productId]
            : accountIds.filter((id) => id !== productId);
          accountIds = next;
          emitIds(next);
        }
        return {liked: result.liked, likes_count: result.likes_count};
      } catch {
        return null;
      }
    },
    []
  );

  return {ids, mode, toggle};
}
