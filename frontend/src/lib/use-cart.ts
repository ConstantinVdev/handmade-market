'use client';

import {useCallback, useSyncExternalStore} from 'react';
import {
  addToCart,
  clearCart,
  readCartItems,
  removeFromCart,
  subscribeToCart,
  updateCartQuantity,
  type AddToCartInput,
  type CartItem
} from '@/lib/cart';

export interface CartController {
  items: readonly CartItem[];
  itemCount: number;
  ready: boolean;
  add: (input: AddToCartInput) => void;
  updateQuantity: (variantId: number, quantity: number) => void;
  remove: (variantId: number) => void;
  clear: () => void;
}

// Server and hydration renders return this exact array, so `items !== EMPTY_ITEMS` means a browser snapshot.
const EMPTY_ITEMS: readonly CartItem[] = [];
const listeners = new Set<() => void>();
let snapshot: readonly CartItem[] | null = null;
let storageBound = false;

function sameItems(left: readonly CartItem[], right: readonly CartItem[]): boolean {
  if (left.length !== right.length) {
    return false;
  }
  return left.every((item, index) => {
    const other = right[index];
    return (
      other !== undefined && other.variantId === item.variantId &&
      other.productId === item.productId && other.quantity === item.quantity &&
      other.maxStock === item.maxStock
    );
  });
}

function refresh(): void {
  const next = readCartItems();
  if (snapshot !== null && sameItems(next, snapshot)) {
    return;
  }
  snapshot = next;
  for (const listener of listeners) {
    listener();
  }
}

function getSnapshot(): readonly CartItem[] {
  snapshot ??= readCartItems();
  return snapshot;
}

function getServerSnapshot(): readonly CartItem[] {
  return EMPTY_ITEMS;
}

function subscribe(listener: () => void): () => void {
  if (!storageBound) {
    storageBound = true;
    subscribeToCart(refresh);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useCart(): CartController {
  const items = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const add = useCallback((input: AddToCartInput) => {
    addToCart(input);
    refresh();
  }, []);
  const updateQuantity = useCallback((variantId: number, quantity: number) => {
    updateCartQuantity(variantId, quantity);
    refresh();
  }, []);
  const remove = useCallback((variantId: number) => {
    removeFromCart(variantId);
    refresh();
  }, []);
  const clear = useCallback(() => {
    clearCart();
    refresh();
  }, []);
  const itemCount = items.reduce((total, item) => total + item.quantity, 0);
  return {items, itemCount, ready: items !== EMPTY_ITEMS, add, updateQuantity, remove, clear};
}
