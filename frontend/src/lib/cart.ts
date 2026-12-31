import {authorizedFetch} from '@/lib/auth';
import {parseCheckoutResult, parseOrder, type CheckoutResult, type Order} from '@/lib/order-parsers';
import {pickLocalized, resolveMediaUrl, type Product} from '@/lib/products';

export const CART_STORAGE_KEY = 'handmade-market.cart-items';
export const CART_CHANGED_EVENT = 'handmade-market:cart-changed';

export type PaymentProvider = 'stripe' | 'paypal';

export interface CartItem {variantId: number; productId: number; quantity: number; maxStock: number;}

export interface AddToCartInput {
  variantId: number; productId: number; quantity?: number; maxStock: number;
}

export interface CartLine {
  variantId: number; productId: number; productSlug: string; title: string; variantLabel: string;
  imageUrl: string | null; unitPrice: string; quantity: number; maxStock: number;
  shopSlug: string; shopName: string;
}

export interface CartShopGroup {
  shopSlug: string; shopName: string; items: CartLine[]; itemCount: number; subtotal: string;
}

export interface GroupedCart {shops: CartShopGroup[]; itemCount: number; total: string;}

export interface ShippingAddressInput {
  full_name: string; street: string; city: string; postal_code: string; country_code: string;
  phone?: string | null;
}

export interface CheckoutItemInput {variant_id: number; quantity: number;}

export interface CheckoutSubmitInput {
  items: readonly CheckoutItemInput[]; shippingAddress: ShippingAddressInput;
  paymentProvider: PaymentProvider; idempotencyKey: string; locale: string;
  couponCode?: string | null; giftCardCode?: string | null;
}

export type {CheckoutResult, Order, OrderItem, SubOrder, VariantSnapshot} from '@/lib/order-parsers';

export class OrderApiError extends Error {
  readonly status: number;
  readonly detail: string;

  constructor(status: number, detail: string) {
    super(detail === '' ? `Request failed with status ${status}` : detail);
    this.name = 'OrderApiError';
    this.status = status;
    this.detail = detail;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
const isPositiveInt = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value > 0;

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

function notifyCartChanged(): void {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') {
    return;
  }
  window.dispatchEvent(new Event(CART_CHANGED_EVENT));
}

export function subscribeToCart(listener: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
    return () => undefined;
  }
  const handleStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === CART_STORAGE_KEY) {
      listener();
    }
  };
  window.addEventListener(CART_CHANGED_EVENT, listener);
  window.addEventListener('storage', handleStorage);
  return () => {
    window.removeEventListener(CART_CHANGED_EVENT, listener);
    window.removeEventListener('storage', handleStorage);
  };
}

function normalizeItem(value: unknown): CartItem | null {
  if (!isRecord(value) || !isPositiveInt(value.variantId) || !isPositiveInt(value.productId)) {
    return null;
  }
  const maxStock = isPositiveInt(value.maxStock) ? value.maxStock : 1;
  const quantity = isPositiveInt(value.quantity) ? Math.min(value.quantity, maxStock) : 1;
  return {variantId: value.variantId, productId: value.productId, quantity, maxStock};
}

export function readCartItems(): CartItem[] {
  const storage = getStorage();
  if (storage === null) {
    return [];
  }
  try {
    const raw = storage.getItem(CART_STORAGE_KEY);
    const parsed: unknown = raw === null ? [] : JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    const items: CartItem[] = [];
    for (const entry of parsed) {
      const item = normalizeItem(entry);
      if (item !== null && !items.some((existing) => existing.variantId === item.variantId)) {
        items.push(item);
      }
    }
    return items;
  } catch {
    return [];
  }
}

function writeCartItems(items: readonly CartItem[]): CartItem[] {
  const next = items.map((item) => ({...item}));
  const storage = getStorage();
  if (storage !== null) {
    try {
      storage.setItem(CART_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Blocked storage (private mode) keeps the cart for this render only.
    }
  }
  notifyCartChanged();
  return next;
}

export function addToCart(input: AddToCartInput): CartItem[] {
  const items = readCartItems();
  if (!isPositiveInt(input.variantId) || !isPositiveInt(input.maxStock)) {
    return items;
  }
  const quantity = isPositiveInt(input.quantity) ? input.quantity : 1;
  const existing = items.find((item) => item.variantId === input.variantId);
  if (existing === undefined) {
    return writeCartItems([
      ...items,
      {
        variantId: input.variantId,
        productId: input.productId,
        quantity: Math.min(quantity, input.maxStock),
        maxStock: input.maxStock
      }
    ]);
  }
  return writeCartItems(
    items.map((item) =>
      item.variantId === input.variantId
        ? {
            ...item,
            maxStock: input.maxStock,
            quantity: Math.min(item.quantity + quantity, input.maxStock)
          }
        : item
    )
  );
}

export function updateCartQuantity(variantId: number, quantity: number): CartItem[] {
  const items = readCartItems();
  const existing = items.find((item) => item.variantId === variantId);
  if (existing === undefined) {
    return items;
  }
  if (!Number.isFinite(quantity) || quantity <= 0) {
    return removeFromCart(variantId);
  }
  const clamped = Math.max(Math.min(Math.trunc(quantity), existing.maxStock), 1);
  return writeCartItems(
    items.map((item) => (item.variantId === variantId ? {...item, quantity: clamped} : item))
  );
}

export function removeFromCart(variantId: number): CartItem[] {
  return writeCartItems(readCartItems().filter((item) => item.variantId !== variantId));
}

export function clearCart(): CartItem[] {
  return writeCartItems([]);
}

export function toCents(amount: string | number): number {
  const value = typeof amount === 'number' ? amount : Number(amount);
  return Number.isFinite(value) ? Math.round(value * 100) : 0;
}

export function centsToAmount(cents: number): string {
  return (cents / 100).toFixed(2);
}

// Missing or sold-out variants never reach the totals, so the cart can only order live stock.
export function buildCartLines(
  items: readonly CartItem[],
  products: readonly Product[],
  locale: string
): CartLine[] {
  const productsById = new Map(products.map((product) => [product.id, product]));
  const lines: CartLine[] = [];
  for (const item of items) {
    const product = productsById.get(item.productId);
    const variant = product?.variants.find((candidate) => candidate.id === item.variantId);
    if (product === undefined || variant === undefined || variant.stock <= 0) {
      continue;
    }
    const cover = product.images[0];
    lines.push({
      variantId: variant.id,
      productId: product.id,
      productSlug: product.slug,
      title: pickLocalized(product.title, locale) || product.slug,
      variantLabel: pickLocalized(variant.title, locale),
      imageUrl: cover === undefined ? null : resolveMediaUrl(cover.thumb_url),
      unitPrice: variant.price,
      quantity: Math.min(item.quantity, variant.stock),
      maxStock: variant.stock,
      shopSlug: product.shop_slug,
      shopName: product.shop_name
    });
  }
  return lines;
}

export function groupCartItemsByShop(items: readonly CartLine[]): GroupedCart {
  const groups = new Map<string, CartShopGroup & {cents: number}>();
  let totalCents = 0;
  let itemCount = 0;
  for (const item of items) {
    const lineCents = toCents(item.unitPrice) * item.quantity;
    const group = groups.get(item.shopSlug) ?? {
      shopSlug: item.shopSlug,
      shopName: item.shopName,
      items: [],
      itemCount: 0,
      subtotal: '0.00',
      cents: 0
    };
    group.items.push(item);
    group.itemCount += item.quantity;
    group.cents += lineCents;
    totalCents += lineCents;
    itemCount += item.quantity;
    groups.set(item.shopSlug, group);
  }
  return {
    shops: [...groups.values()].map((group) => ({
      shopSlug: group.shopSlug,
      shopName: group.shopName,
      items: group.items,
      itemCount: group.itemCount,
      subtotal: centsToAmount(group.cents)
    })),
    itemCount,
    total: centsToAmount(totalCents)
  };
}

export function createIdempotencyKey(): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return `cart-${globalThis.crypto.randomUUID()}`;
  }
  const random = Math.random().toString(36).slice(2, 12);
  return `cart-${Date.now().toString(36)}-${random}`;
}

async function readJson(response: Response): Promise<unknown> {
  if (!response.ok) {
    let detail = '';
    try {
      const payload: unknown = await response.json();
      if (isRecord(payload) && typeof payload.detail === 'string') {
        detail = payload.detail;
      }
    } catch {
      // Non-JSON error bodies (proxy errors) are reported by status alone.
    }
    throw new OrderApiError(response.status, detail);
  }
  return (await response.json()) as unknown;
}

export async function submitCheckout(input: CheckoutSubmitInput): Promise<CheckoutResult> {
  const body: Record<string, unknown> = {
    items: input.items.map((item) => ({variant_id: item.variant_id, quantity: item.quantity})),
    shipping_address: input.shippingAddress,
    payment_provider: input.paymentProvider,
    idempotency_key: input.idempotencyKey,
    locale: input.locale
  };
  const couponCode = input.couponCode?.trim() ?? '';
  const giftCardCode = input.giftCardCode?.trim() ?? '';
  if (couponCode !== '') {
    body.coupon_code = couponCode;
  }
  if (giftCardCode !== '') {
    body.gift_card_code = giftCardCode;
  }
  const response = await authorizedFetch('/api/checkout', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(body)
  });
  const payload = await readJson(response);
  const result = parseCheckoutResult(payload);
  if (result === null) {
    throw new OrderApiError(response.status, 'Unexpected checkout payload');
  }
  return result;
}

export async function fetchMyOrders(): Promise<Order[]> {
  const response = await authorizedFetch('/api/orders/my');
  const payload = await readJson(response);
  if (!Array.isArray(payload)) {
    throw new OrderApiError(response.status, 'Unexpected order list payload');
  }
  const orders = payload.map(parseOrder);
  if (orders.some((order) => order === null)) {
    throw new OrderApiError(response.status, 'Unexpected order payload');
  }
  return orders.filter((order): order is Order => order !== null);
}
