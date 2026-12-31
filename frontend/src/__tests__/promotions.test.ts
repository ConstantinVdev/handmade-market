import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {submitCheckout} from '@/lib/cart';
import {parseOrder} from '@/lib/order-parsers';
import {
  PromotionApiError,
  buildCouponCreateInput,
  createAdminCoupon,
  createAdminGiftCard,
  createMasterCoupon,
  fetchAdminCoupons,
  fetchAdminGiftCards,
  fetchMasterCoupons,
  normalizePromotionCode,
  previewPromotions
} from '@/lib/promotions';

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

function installFakeWindow(): void {
  vi.stubGlobal('window', {
    localStorage: createMemoryStorage(),
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: () => true
  });
}

interface CapturedRequest {
  url: string;
  init: RequestInit | undefined;
}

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

function setupApi(body: unknown, status = 200): CapturedRequest[] {
  installFakeWindow();
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'https://api.example.test');
  return stubJsonResponse(body, status);
}

function sentBody(captured: CapturedRequest[], index = 0): Record<string, unknown> {
  return JSON.parse(String(captured[index]?.init?.body)) as Record<string, unknown>;
}

const NEW_KEYS: Record<string, string[]> = {
  Cart: [
    'promoCodesTitle', 'couponCodeLabel', 'couponCodePlaceholder', 'giftCardCodeLabel',
    'giftCardCodePlaceholder', 'applyCodes', 'applyingCodes', 'appliedCodesHint', 'clearCodes',
    'discountRow', 'giftCardRow', 'finalTotal', 'codeInvalid', 'codesError'
  ],
  MasterOps: [
    'tabCoupons', 'couponsTitle', 'couponsEmpty', 'couponCodeLabel', 'couponCodePlaceholder',
    'couponTypeLabel', 'couponTypePercent', 'couponTypeFixed', 'couponValueLabel',
    'couponMinOrderLabel', 'couponMaxUsesLabel', 'couponExpiresLabel', 'couponSubmit',
    'couponSubmitting', 'couponCreated', 'couponError', 'couponPercentOff', 'couponFixedOff',
    'couponMinOrder', 'couponUsage', 'couponUsageLimited', 'couponExpiresAt', 'couponNoExpiry'
  ],
  Admin: [
    'tabPromotions', 'promotionsSubtitle', 'couponsTitle', 'couponsEmpty', 'couponCodeLabel',
    'couponCodePlaceholder', 'couponTypeLabel', 'couponTypePercent', 'couponTypeFixed',
    'couponValueLabel', 'couponMinOrderLabel', 'couponMaxUsesLabel', 'couponExpiresLabel',
    'couponSubmit', 'couponSubmitting', 'couponCreated', 'couponError', 'couponPercentOff',
    'couponFixedOff', 'couponMinOrder', 'couponUsage', 'couponUsageLimited', 'couponExpiresAt',
    'couponNoExpiry', 'giftCardsTitle', 'giftCardsEmpty', 'giftCardCodeLabel',
    'giftCardCodePlaceholder', 'giftCardBalanceLabel', 'giftCardRecipientLabel',
    'giftCardExpiresLabel', 'giftCardSubmit', 'giftCardSubmitting', 'giftCardCreated',
    'giftCardError', 'giftCardBalance', 'giftCardInitialBalance', 'giftCardExpiresAt',
    'giftCardNoExpiry'
  ]
};

describe('promotion messages', () => {
  it('keeps the promotion namespaces identical across locales', () => {
    const en = readMessages('en');
    const de = readMessages('de');
    for (const namespace of Object.keys(NEW_KEYS)) {
      expect(Object.keys(de[namespace]).sort(), namespace).toEqual(
        Object.keys(en[namespace]).sort()
      );
    }
  });

  it('defines every promotion key in both locales', () => {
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
});

const previewFixture = {
  raw_total: '120.00', discount_amount: '12.00', gift_card_amount: '20.00',
  final_total: '88.00', coupon_code: 'SPRING10', gift_card_code: 'GIFT-2026'
};

const emptyPreviewFixture = {
  raw_total: '120.00', discount_amount: '0.00', gift_card_amount: '0.00',
  final_total: '120.00', coupon_code: null, gift_card_code: null
};

const couponFixture = {
  id: 12, code: 'SPRING10', shop_id: null, discount_type: 'percent', discount_value: '10.00',
  min_order_amount: '50.00', max_uses: 100, used_count: 3, expires_at: null, is_active: true,
  created_at: '2026-02-01T10:00:00Z'
};

const giftCardFixture = {
  id: 5, code: 'GIFT-2026', initial_balance: '100.00', current_balance: '75.50',
  currency: 'EUR', recipient_email: null, expires_at: null, is_active: true,
  created_at: '2026-02-01T10:00:00Z'
};

describe('promotion preview API', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('posts the cart items with normalized codes to /api/promotions/preview', async () => {
    const captured = setupApi(previewFixture);

    const preview = await previewPromotions({
      items: [{variant_id: 7, quantity: 2}],
      couponCode: ' spring10 ',
      giftCardCode: 'gift-2026'
    });

    expect(captured[0]?.url).toBe('https://api.example.test/api/promotions/preview');
    expect(captured[0]?.init?.method).toBe('POST');
    expect(sentBody(captured)).toEqual({
      items: [{variant_id: 7, quantity: 2}],
      coupon_code: 'SPRING10',
      gift_card_code: 'GIFT-2026'
    });
    expect(preview.discount_amount).toBe('12.00');
    expect(preview.gift_card_amount).toBe('20.00');
    expect(preview.final_total).toBe('88.00');
    expect(preview.coupon_code).toBe('SPRING10');
  });

  it('omits blank codes from the preview payload', async () => {
    const captured = setupApi(emptyPreviewFixture);

    const preview = await previewPromotions({
      items: [{variant_id: 7, quantity: 1}],
      couponCode: '   '
    });

    expect(sentBody(captured)).toEqual({items: [{variant_id: 7, quantity: 1}]});
    expect(preview.coupon_code).toBeNull();
    expect(preview.gift_card_code).toBeNull();
  });

  it('surfaces an invalid or expired code as a 400 promotion error', async () => {
    setupApi({detail: 'Coupon is invalid or cannot be applied'}, 400);

    await expect(
      previewPromotions({items: [{variant_id: 7, quantity: 1}], couponCode: 'OLD'})
    ).rejects.toMatchObject({name: 'PromotionApiError', status: 400});
    await expect(
      previewPromotions({items: [{variant_id: 7, quantity: 1}], couponCode: 'OLD'})
    ).rejects.toBeInstanceOf(PromotionApiError);
  });

  it('normalizes codes for the shared client helpers', () => {
    expect(normalizePromotionCode('  spring10 ')).toBe('SPRING10');
  });
});


describe('coupon create form draft', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('fills blank optional fields with 0.00 min order and null limits', async () => {
    const input = buildCouponCreateInput({
      code: ' blank15 ',
      discountType: 'percent',
      discountValue: '15',
      minOrderAmount: '',
      maxUses: '',
      expiresAt: ''
    });
    expect(input).toEqual({
      code: 'BLANK15',
      discountType: 'percent',
      discountValue: '15.00',
      minOrderAmount: '0.00',
      maxUses: null,
      expiresAt: null
    });
    if (input === null) {
      throw new Error('expected a valid coupon draft');
    }

    const posted = setupApi(
      {...couponFixture, code: 'BLANK15', discount_value: '15.00', min_order_amount: '0.00', max_uses: null},
      201
    );
    const created = await createAdminCoupon(input);

    expect(sentBody(posted)).toEqual({
      code: 'BLANK15',
      discount_type: 'percent',
      discount_value: '15.00',
      min_order_amount: '0.00'
    });
    expect(created.min_order_amount).toBe('0.00');
    expect(created.max_uses).toBeNull();
  });

  it('treats whitespace-only optional fields like empty ones', () => {
    const input = buildCouponCreateInput({
      code: 'SPRING10',
      discountType: 'fixed',
      discountValue: '5',
      minOrderAmount: '   ',
      maxUses: '  ',
      expiresAt: '   '
    });

    expect(input?.minOrderAmount).toBe('0.00');
    expect(input?.maxUses).toBeNull();
    expect(input?.expiresAt).toBeNull();
  });

  it('keeps filled optional fields normalized', () => {
    const input = buildCouponCreateInput({
      code: 'spring10',
      discountType: 'fixed',
      discountValue: '5',
      minOrderAmount: ' 25 ',
      maxUses: ' 3 ',
      expiresAt: '2026-12-31T23:59'
    });

    expect(input?.minOrderAmount).toBe('25.00');
    expect(input?.maxUses).toBe(3);
    expect(input?.expiresAt).toBe(new Date('2026-12-31T23:59').toISOString());
  });

  it('rejects drafts that the API would refuse', () => {
    const base = {
      code: 'VALID',
      discountType: 'percent' as const,
      discountValue: '10',
      minOrderAmount: '',
      maxUses: '',
      expiresAt: ''
    };

    expect(buildCouponCreateInput({...base, code: ' ab '})).toBeNull();
    expect(buildCouponCreateInput({...base, discountValue: ''})).toBeNull();
    expect(buildCouponCreateInput({...base, discountValue: '0'})).toBeNull();
    expect(buildCouponCreateInput({...base, discountValue: '101'})).toBeNull();
    expect(buildCouponCreateInput({...base, minOrderAmount: 'abc'})).toBeNull();
    expect(buildCouponCreateInput({...base, maxUses: '1.5'})).toBeNull();
    expect(buildCouponCreateInput({...base, maxUses: 'lots'})).toBeNull();
  });
});

describe('coupon and gift card management API', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('reads and creates master coupons on /api/master/coupons', async () => {
    const read = setupApi([couponFixture]);
    const coupons = await fetchMasterCoupons();
    expect(read[0]?.url).toBe('https://api.example.test/api/master/coupons');
    expect(coupons[0]?.code).toBe('SPRING10');
    expect(coupons[0]?.shop_id).toBeNull();

    const posted = setupApi({...couponFixture, code: 'CLAY10', shop_id: 2}, 201);
    const created = await createMasterCoupon({
      code: 'clay10',
      discountType: 'percent',
      discountValue: '10.00',
      minOrderAmount: '25.00',
      maxUses: 20
    });
    expect(posted[0]?.url).toBe('https://api.example.test/api/master/coupons');
    expect(posted[0]?.init?.method).toBe('POST');
    expect(sentBody(posted)).toEqual({
      code: 'CLAY10',
      discount_type: 'percent',
      discount_value: '10.00',
      min_order_amount: '25.00',
      max_uses: 20
    });
    expect(created.code).toBe('CLAY10');
    expect(created.shop_id).toBe(2);
  });

  it('reads and creates platform coupons on /api/admin/coupons', async () => {
    const read = setupApi([couponFixture]);
    const coupons = await fetchAdminCoupons();
    expect(read[0]?.url).toBe('https://api.example.test/api/admin/coupons');
    expect(coupons[0]?.discount_value).toBe('10.00');

    const posted = setupApi(
      {...couponFixture, code: 'FIXED5', discount_type: 'fixed', discount_value: '5.00'},
      201
    );
    const created = await createAdminCoupon({
      code: 'fixed5',
      discountType: 'fixed',
      discountValue: '5.00',
      expiresAt: '2026-12-31T23:59:00Z'
    });
    expect(posted[0]?.url).toBe('https://api.example.test/api/admin/coupons');
    expect(sentBody(posted)).toEqual({
      code: 'FIXED5',
      discount_type: 'fixed',
      discount_value: '5.00',
      min_order_amount: '0.00',
      expires_at: '2026-12-31T23:59:00Z'
    });
    expect(created.discount_type).toBe('fixed');
  });

  it('reads and issues gift cards on /api/admin/gift-cards', async () => {
    const read = setupApi([giftCardFixture]);
    const cards = await fetchAdminGiftCards();
    expect(read[0]?.url).toBe('https://api.example.test/api/admin/gift-cards');
    expect(cards[0]?.current_balance).toBe('75.50');

    const posted = setupApi(
      {...giftCardFixture, code: 'GIFT-2027', current_balance: '50.00'},
      201
    );
    const card = await createAdminGiftCard({
      code: 'gift-2027',
      initialBalance: '50.00',
      recipientEmail: '  '
    });
    expect(posted[0]?.url).toBe('https://api.example.test/api/admin/gift-cards');
    expect(posted[0]?.init?.method).toBe('POST');
    expect(sentBody(posted)).toEqual({code: 'GIFT-2027', initial_balance: '50.00'});
    expect(card.code).toBe('GIFT-2027');
    expect(card.currency).toBe('EUR');
  });

  it('reports a duplicate promo code as a 409 promotion error', async () => {
    setupApi({detail: 'Promotion code is already in use'}, 409);

    await expect(
      createAdminGiftCard({code: 'GIFT-2026', initialBalance: '10.00'})
    ).rejects.toMatchObject({name: 'PromotionApiError', status: 409});
  });
});


const orderFixture = {
  id: 9, order_number: 'HM-0009', status: 'paid', currency: 'EUR', total_amount: '88.00',
  coupon_code: 'SPRING10', discount_amount: '12.00', gift_card_code: 'GIFT-2026',
  gift_card_amount: '20.00', payment_provider: 'stripe', locale: 'en',
  reserved_until: null, paid_at: '2026-02-02T10:00:00Z',
  shipping_address: {
    full_name: 'Ada Lovelace', street: 'Main Street 1', city: 'Berlin',
    postal_code: '10115', country_code: 'DE'
  },
  sub_orders: [], created_at: '2026-02-02T09:59:00Z'
};

const addressFixture = {
  full_name: 'Ada Lovelace', street: 'Main Street 1', city: 'Berlin',
  postal_code: '10115', country_code: 'DE', phone: null
};

describe('checkout with promotions', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('sends the applied codes to /api/checkout and parses the discount fields', async () => {
    const captured = setupApi(
      {order: orderFixture, checkout_url: 'https://checkout.stripe.com/c/pay/cs_test_1'},
      201
    );

    const result = await submitCheckout({
      items: [{variant_id: 7, quantity: 2}],
      shippingAddress: addressFixture,
      paymentProvider: 'stripe',
      idempotencyKey: 'cart-promo-key-123',
      locale: 'en',
      couponCode: 'SPRING10',
      giftCardCode: 'GIFT-2026'
    });

    expect(captured[0]?.url).toBe('https://api.example.test/api/checkout');
    expect(sentBody(captured)).toMatchObject({
      coupon_code: 'SPRING10',
      gift_card_code: 'GIFT-2026'
    });
    expect(result.order.coupon_code).toBe('SPRING10');
    expect(result.order.discount_amount).toBe('12.00');
    expect(result.order.gift_card_code).toBe('GIFT-2026');
    expect(result.order.gift_card_amount).toBe('20.00');
    expect(result.order.total_amount).toBe('88.00');
  });

  it('accepts the internal orders URL of a fully discounted order', async () => {
    setupApi(
      {
        order: {
          ...orderFixture, total_amount: '0.00', discount_amount: '120.00',
          gift_card_amount: '0.00', gift_card_code: null
        },
        checkout_url: 'https://shop.example.test/en/orders'
      },
      201
    );

    const result = await submitCheckout({
      items: [{variant_id: 7, quantity: 2}],
      shippingAddress: addressFixture,
      paymentProvider: 'paypal',
      idempotencyKey: 'cart-promo-key-456',
      locale: 'en',
      couponCode: 'FREESHIP'
    });

    expect(result.checkout_url).toBe('https://shop.example.test/en/orders');
    expect(result.order.total_amount).toBe('0.00');
    expect(result.order.gift_card_code).toBeNull();
  });

  it('keeps parsing orders without promotion fields', () => {
    const {
      coupon_code: _coupon, discount_amount: _discount, gift_card_code: _card,
      gift_card_amount: _cardAmount, ...plain
    } = orderFixture;

    const parsed = parseOrder(plain);

    expect(parsed?.coupon_code).toBeNull();
    expect(parsed?.discount_amount).toBeNull();
    expect(parsed?.gift_card_code).toBeNull();
    expect(parsed?.gift_card_amount).toBeNull();
  });
});

