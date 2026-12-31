import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {
  OrderApiError,
  addToCart,
  buildCartLines,
  centsToAmount,
  clearCart,
  fetchMyOrders,
  groupCartItemsByShop,
  readCartItems,
  removeFromCart,
  submitCheckout,
  toCents,
  updateCartQuantity,
  type CartLine
} from '@/lib/cart';
import type {Product} from '@/lib/products';

function readMessages(locale: 'en' | 'de'): Record<string, Record<string, string>> {
  const path = fileURLToPath(new URL(`../../messages/${locale}.json`, import.meta.url));
  return JSON.parse(readFileSync(path, 'utf8')) as Record<string, Record<string, string>>;
}

function createMemoryStorage(): Storage {
  const entries = new Map<string, string>();
  return {
    get length(): number {
      return entries.size;
    },
    clear: () => entries.clear(),
    getItem: (key: string) => entries.get(key) ?? null,
    key: (index: number) => [...entries.keys()][index] ?? null,
    removeItem: (key: string) => {
      entries.delete(key);
    },
    setItem: (key: string, value: string) => {
      entries.set(key, value);
    }
  };
}

function installFakeWindow(): Storage {
  const localStorage = createMemoryStorage();
  const events = new EventTarget();
  vi.stubGlobal('window', {
    localStorage,
    dispatchEvent: (event: Event) => events.dispatchEvent(event),
    addEventListener: (type: string, listener: EventListenerOrEventListenerObject) =>
      events.addEventListener(type, listener),
    removeEventListener: (type: string, listener: EventListenerOrEventListenerObject) =>
      events.removeEventListener(type, listener)
  });
  return localStorage;
}

const NEW_KEYS: Record<string, string[]> = {
  Header: ['cart', 'cartCount', 'myOrders'],
  Product: ['addToCart', 'addedToCart', 'goToCart', 'cartLimitReached'],
  Cart: [
    'title', 'subtitle', 'loading', 'loadError', 'empty', 'emptyHint', 'browseCatalog',
    'itemCount', 'shopGroupLabel', 'shopSubtotal', 'orderTotal', 'quantityLabel',
    'increaseQuantity', 'decreaseQuantity', 'removeItem', 'stockLimit', 'unavailable',
    'clearCart', 'keepShopping', 'checkoutTitle', 'shippingSection', 'fullNameLabel',
    'streetLabel', 'cityLabel', 'postalCodeLabel', 'countryLabel', 'countryHint',
    'phoneLabel', 'guestNotice', 'toLogin', 'paymentSection', 'providerStripe',
    'providerPayPal', 'providerHint', 'eurNotice', 'withdrawalNotice', 'submit',
    'submitting', 'gatewayUnavailable', 'stockError', 'selfPurchase', 'invalidInput',
    'genericError', 'networkError'
  ],
  Orders: [
    'title', 'subtitle', 'loading', 'loadError', 'empty', 'emptyHint', 'browseCatalog',
    'guestNotice', 'toLogin', 'orderNumber', 'placedAt', 'total', 'payment', 'shippingTo',
    'fromShop', 'subtotal', 'quantity', 'tracking', 'carrier', 'trackingNumber',
    'statusPendingPayment', 'statusPaid', 'statusPartiallyShipped', 'statusPacked',
    'statusShipped', 'statusDelivered', 'statusCompleted', 'statusReturnRequested',
    'statusRefunded', 'statusCancelled', 'statusExpired', 'statusUnknown'
  ]
};

describe('cart and order messages', () => {
  it('keeps every touched namespace identical across locales', () => {
    const en = readMessages('en');
    const de = readMessages('de');
    for (const namespace of Object.keys(NEW_KEYS)) {
      expect(Object.keys(de[namespace]).sort(), namespace).toEqual(
        Object.keys(en[namespace]).sort()
      );
    }
  });

  it('defines the cart and order keys in both locales', () => {
    for (const locale of ['en', 'de'] as const) {
      const messages = readMessages(locale);
      for (const [namespace, keys] of Object.entries(NEW_KEYS)) {
        const bundle = messages[namespace];
        expect(Object.keys(bundle), `${locale}.${namespace}`).toEqual(expect.arrayContaining(keys));
        for (const key of keys) {
          expect(bundle[key]?.trim(), `${locale}.${namespace}.${key}`).not.toBe('');
        }
      }
    }
  });

  it('uses the German payment button label required for EU checkouts', () => {
    expect(readMessages('de').Cart.submit).toBe('Zahlungspflichtig bestellen');
    expect(readMessages('en').Cart.submit).toBe('Order with obligation to pay');
  });
});

describe('cart storage', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns an empty cart without a browser window', () => {
    expect(readCartItems()).toEqual([]);
  });

  it('adds items, clamps them to the available stock and merges duplicates', () => {
    installFakeWindow();
    expect(readCartItems()).toEqual([]);

    addToCart({variantId: 7, productId: 3, quantity: 2, maxStock: 3});
    const merged = addToCart({variantId: 7, productId: 3, quantity: 5, maxStock: 3});
    expect(merged).toEqual([{variantId: 7, productId: 3, quantity: 3, maxStock: 3}]);
    expect(readCartItems()).toEqual(merged);

    const capped = addToCart({variantId: 8, productId: 4, maxStock: 5});
    expect(capped).toHaveLength(2);
    expect(capped[1]).toEqual({variantId: 8, productId: 4, quantity: 1, maxStock: 5});

    expect(addToCart({variantId: 9, productId: 4, quantity: 1, maxStock: 0})).toHaveLength(2);
  });

  it('updates quantities within stock, removes at zero and clears the cart', () => {
    installFakeWindow();
    addToCart({variantId: 7, productId: 3, quantity: 1, maxStock: 4});

    expect(updateCartQuantity(7, 10)[0]?.quantity).toBe(4);
    expect(updateCartQuantity(7, 2)[0]?.quantity).toBe(2);
    expect(updateCartQuantity(7, -1)).toEqual([]);
    expect(readCartItems()).toEqual([]);

    addToCart({variantId: 7, productId: 3, quantity: 1, maxStock: 4});
    addToCart({variantId: 8, productId: 4, quantity: 2, maxStock: 2});
    expect(removeFromCart(7).map((item) => item.variantId)).toEqual([8]);
    expect(clearCart()).toEqual([]);
    expect(readCartItems()).toEqual([]);
  });

  it('ignores corrupted storage payloads', () => {
    const storage = installFakeWindow();
    storage.setItem('handmade-market.cart-items', '{"broken": true}');
    expect(readCartItems()).toEqual([]);
  });
});

function cartLine(overrides: Partial<CartLine>): CartLine {
  return {
    variantId: 1, productId: 1, productSlug: 'item', title: 'Item', variantLabel: '',
    imageUrl: null, unitPrice: '10.00', quantity: 1, maxStock: 5, shopSlug: 'shop-a',
    shopName: 'Shop A', ...overrides
  };
}

const productFixture: Product = {
  id: 3, slug: 'blue-mug', title: {en: 'Blue mug', de: 'Blaue Tasse'},
  description: {en: 'Handmade', de: 'Handarbeit'}, price: '49.90', vat_rate: '19.00', stock: 3,
  is_unique: false, is_published: true, views_count: 0, likes_count: 0, category_id: null,
  shop_slug: 'my-ceramics', shop_name: 'My Ceramics', images: [],
  variants: [
    {
      id: 6, product_id: 3, sku: null, title: {en: 'Standard'}, attributes: {}, price: '49.90',
      stock: 3, is_default: true, position: 0
    },
    {
      id: 7, product_id: 3, sku: 'MUG-BLUE-M', title: {en: 'Blue M', de: 'Blau M'},
      attributes: {size: 'M'}, price: '49.90', stock: 2, is_default: false, position: 1
    }
  ],
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-02T00:00:00Z'
};

const singleVariantFixture: Product = {
  ...productFixture,
  id: 12,
  slug: 'linen-apron',
  stock: 2,
  variants: [
    {
      id: 21, product_id: 12, sku: null, title: {en: 'Standard'}, attributes: {},
      price: '49.90', stock: 2, is_default: true, position: 0
    }
  ]
};

describe('catalog card quick add', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('adds the selected quantity and stops at the remaining stock', () => {
    installFakeWindow();
    const product = singleVariantFixture;
    const variant = product.variants[0];
    const readQuantity = (): number =>
      readCartItems().find((item) => item.variantId === variant.id)?.quantity ?? 0;
    const remainingStock = (): number => Math.max(variant.stock - readQuantity(), 0);
    // Mirrors the card: the local counter starts at 1, `+` stops at remainingStock
    // and the add button is blocked as soon as nothing is left to add.
    const addSelected = (selectedQty: number) => {
      if (remainingStock() <= 0) {
        return;
      }
      addToCart({
        variantId: variant.id,
        productId: product.id,
        quantity: Math.min(selectedQty, remainingStock()),
        maxStock: variant.stock
      });
    };

    expect(remainingStock()).toBe(2);
    addSelected(1);
    expect(readQuantity()).toBe(1);
    expect(remainingStock()).toBe(1);

    addSelected(2);
    expect(readQuantity()).toBe(2);
    expect(remainingStock()).toBe(0);

    addSelected(1);
    expect(readQuantity()).toBe(2);
    expect(updateCartQuantity(variant.id, variant.stock + 1)[0]?.quantity).toBe(2);
  });
});

describe('cart grouping by shop', () => {
  it('converts amounts to integer cents', () => {
    expect(toCents('19.99')).toBe(1999);
    expect(toCents('0.1')).toBe(10);
    expect(toCents('n/a')).toBe(0);
    expect(centsToAmount(6502)).toBe('65.02');
  });

  it('groups lines by shop with per-shop subtotals and an order total', () => {
    const grouped = groupCartItemsByShop([
      cartLine({variantId: 1, shopSlug: 'clay-studio', shopName: 'Clay Studio', unitPrice: '19.99', quantity: 3}),
      cartLine({variantId: 2, shopSlug: 'clay-studio', shopName: 'Clay Studio', unitPrice: '5.05', quantity: 1, maxStock: 1}),
      cartLine({variantId: 3, shopSlug: 'wool-and-co', shopName: 'Wool & Co', unitPrice: '40.20', quantity: 2})
    ]);

    expect(grouped.shops.map((shop) => shop.shopSlug)).toEqual(['clay-studio', 'wool-and-co']);
    expect(grouped.shops[0]?.itemCount).toBe(4);
    expect(grouped.shops[0]?.subtotal).toBe('65.02');
    expect(grouped.shops[0]?.items).toHaveLength(2);
    expect(grouped.shops[1]?.subtotal).toBe('80.40');
    expect(grouped.itemCount).toBe(6);
    expect(grouped.total).toBe('145.42');
  });

  it('builds orderable lines from live product stock only', () => {
    const lines = buildCartLines(
      [
        {variantId: 6, productId: 3, quantity: 5, maxStock: 3},
        {variantId: 7, productId: 3, quantity: 1, maxStock: 2},
        {variantId: 99, productId: 3, quantity: 1, maxStock: 1}
      ],
      [productFixture],
      'de'
    );

    expect(lines).toHaveLength(2);
    expect(lines[0]?.title).toBe('Blaue Tasse');
    expect(lines[0]?.quantity).toBe(3);
    expect(lines[0]?.shopSlug).toBe('my-ceramics');
    expect(lines[1]?.variantLabel).toBe('Blau M');
    expect(lines[1]?.quantity).toBe(1);
  });
});

const orderItemFixture = {
  id: 11, product_id: 3, variant_id: 7, title_snapshot: {en: 'Blue mug', de: 'Blaue Tasse'},
  variant_snapshot: {title: {en: 'Large', de: 'Groß'}, attributes: {size: '350 ml'}},
  sku_snapshot: 'MUG-L', unit_price: '20.10', vat_rate: '19.00', quantity: 2, line_total: '40.20'
};

const subOrderFixture = {
  id: 5, shop_id: 2, shop_name: 'Second Shop', shop_slug: 'second-shop', status: 'paid',
  subtotal_amount: '40.20', commission_rate: '10.00', commission_amount: '4.02',
  master_payout_amount: '36.18', tracking_carrier: null, tracking_number: null,
  shipped_at: null, delivered_at: null, items: [orderItemFixture]
};

const orderFixture = {
  id: 9, order_number: 'HM-0009', status: 'paid', currency: 'EUR', total_amount: '90.10',
  payment_provider: 'stripe', locale: 'de', reserved_until: null, paid_at: '2026-01-02T10:00:00Z',
  shipping_address: {
    full_name: 'Ada Lovelace', street: 'Main Street 1', city: 'Berlin', postal_code: '10115',
    country_code: 'DE'
  },
  sub_orders: [subOrderFixture], created_at: '2026-01-02T09:59:00Z'
};

interface CapturedRequest {url: string; init: RequestInit | undefined;}

function stubJsonResponse(body: unknown, status = 200): CapturedRequest[] {
  const captured: CapturedRequest[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      captured.push({url: String(input), init});
      return {ok: status >= 200 && status < 300, status, json: async () => body};
    })
  );
  return captured;
}

describe('checkout and order API', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('posts the cart to /api/checkout and parses the checkout response', async () => {
    installFakeWindow();
    vi.stubEnv('NEXT_PUBLIC_API_URL', 'https://api.example.test');
    const captured = stubJsonResponse(
      {order: orderFixture, checkout_url: 'https://checkout.stripe.com/c/pay/cs_test_123'},
      201
    );

    const result = await submitCheckout({
      items: [{variant_id: 7, quantity: 2}],
      shippingAddress: {
        full_name: 'Ada Lovelace', street: 'Main Street 1', city: 'Berlin',
        postal_code: '10115', country_code: 'DE', phone: null
      },
      paymentProvider: 'stripe',
      idempotencyKey: 'cart-test-key-123',
      locale: 'de'
    });

    expect(captured).toHaveLength(1);
    expect(captured[0]?.url).toBe('https://api.example.test/api/checkout');
    expect(captured[0]?.init?.method).toBe('POST');
    const body = JSON.parse(String(captured[0]?.init?.body)) as Record<string, unknown>;
    expect(body).toMatchObject({
      items: [{variant_id: 7, quantity: 2}],
      payment_provider: 'stripe',
      idempotency_key: 'cart-test-key-123',
      locale: 'de'
    });
    expect(result.checkout_url).toBe('https://checkout.stripe.com/c/pay/cs_test_123');
    expect(result.order.order_number).toBe('HM-0009');
    expect(result.order.sub_orders[0]?.items[0]?.variant_snapshot.attributes).toEqual({
      size: '350 ml'
    });
  });

  it('surfaces a disabled payment gateway as a 503 order error', async () => {
    installFakeWindow();
    stubJsonResponse({detail: 'Payment provider is not configured'}, 503);

    await expect(
      submitCheckout({
        items: [{variant_id: 7, quantity: 1}],
        shippingAddress: {
          full_name: 'Ada', street: 'Main 1', city: 'Berlin', postal_code: '10115', country_code: 'DE'
        },
        paymentProvider: 'paypal',
        idempotencyKey: 'cart-test-key-456',
        locale: 'en'
      })
    ).rejects.toMatchObject({name: 'OrderApiError', status: 503});
  });

  it('reads the buyer orders from GET /api/orders/my', async () => {
    installFakeWindow();
    vi.stubEnv('NEXT_PUBLIC_API_URL', 'https://api.example.test');
    const captured = stubJsonResponse([
      orderFixture,
      {...orderFixture, id: 10, order_number: 'HM-0010'}
    ]);

    const orders = await fetchMyOrders();

    expect(captured[0]?.url).toBe('https://api.example.test/api/orders/my');
    expect(orders).toHaveLength(2);
    expect(orders[1]?.order_number).toBe('HM-0010');
    expect(orders[0]?.total_amount).toBe('90.10');
    expect(orders[0]?.sub_orders[0]?.shop_name).toBe('Second Shop');
  });

  it('rejects malformed order payloads', async () => {
    installFakeWindow();
    stubJsonResponse({items: []});

    await expect(fetchMyOrders()).rejects.toBeInstanceOf(OrderApiError);
  });
});
