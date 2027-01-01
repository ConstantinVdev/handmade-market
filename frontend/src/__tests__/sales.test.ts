import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {fetchProducts} from '@/lib/products';
import {
  SaleApiError,
  buildSaleCampaignCreateInput,
  createAdminSale,
  createMasterSale,
  fetchAdminSales,
  fetchMasterSales,
  formatPercentValue,
  parseSaleCampaign,
  updateAdminSale,
  updateMasterSale
} from '@/lib/sales';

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

const SALE_KEYS = [
  'saleCampaignsTitle', 'saleCampaignsEmpty', 'saleCampaignNameEnLabel',
  'saleCampaignNameDeLabel', 'saleCampaignPercentLabel', 'saleCampaignCategoryLabel',
  'saleCampaignAllCategories', 'saleCampaignProductLabel', 'saleCampaignAllProducts',
  'saleCampaignProductScope', 'saleCampaignStartsLabel', 'saleCampaignEndsLabel',
  'saleCampaignSubmit', 'saleCampaignSubmitting', 'saleCampaignCreated', 'saleCampaignError',
  'saleCampaignActive', 'saleCampaignInactive', 'saleCampaignActivate',
  'saleCampaignDeactivate', 'saleCampaignPercentOff', 'saleCampaignStartsAt',
  'saleCampaignNoStart', 'saleCampaignEndsAt', 'saleCampaignNoEnd', 'saleCampaignToggleError'
];

const NEW_KEYS: Record<string, string[]> = {
  Catalog: ['onSaleOnly', 'discountBadge'],
  MasterProducts: ['variantCompareAtPrice'],
  MasterOps: SALE_KEYS,
  Admin: SALE_KEYS
};

describe('sale messages', () => {
  it('keeps the discount namespaces identical across locales', () => {
    const en = readMessages('en');
    const de = readMessages('de');
    for (const namespace of Object.keys(NEW_KEYS)) {
      expect(Object.keys(de[namespace]).sort(), namespace).toEqual(
        Object.keys(en[namespace]).sort()
      );
    }
  });

  it('defines every discount key in both locales', () => {
    for (const locale of ['en', 'de'] as const) {
      const messages = readMessages(locale);
      for (const [namespace, keys] of Object.entries(NEW_KEYS)) {
        expect(Object.keys(messages[namespace]).sort(), `${locale}.${namespace}`).toEqual(
          expect.arrayContaining(keys)
        );
      }
    }
  });
});

const saleCampaignFixture = {
  id: 11,
  shop_id: 4,
  category_id: null,
  product_id: null,
  name: {en: 'Autumn sale', de: 'Herbstaktion'},
  discount_percent: '20.00',
  starts_at: null,
  ends_at: null,
  is_active: true,
  created_at: '2026-01-01T00:00:00Z'
};

const variantFixture = {
  id: 7,
  product_id: 3,
  sku: null,
  title: {en: 'Standard'},
  attributes: {},
  price: '25.00',
  compare_at_price: '30.00',
  effective_price: '20.00',
  original_price: '25.00',
  discount_percent: '20.00',
  stock: 2,
  is_default: true,
  position: 0
};

const productFixture = {
  id: 3,
  slug: 'sale-mug',
  title: {en: 'Sale mug', de: 'Aktionstasse'},
  description: {en: 'Handmade'},
  price: '25.00',
  effective_price: '20.00',
  original_price: '25.00',
  discount_percent: '20.00',
  vat_rate: '19.00',
  stock: 2,
  is_unique: false,
  is_published: true,
  views_count: 0,
  likes_count: 0,
  category_id: null,
  shop_slug: 'my-ceramics',
  shop_name: 'My Ceramics',
  images: [],
  variants: [variantFixture],
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-02T00:00:00Z'
};

function productList(items: unknown[]): Record<string, unknown> {
  return {items, total: items.length, limit: 24, offset: 0};
}

describe('catalog discount payloads', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('normalizes sale fields from a product list payload', async () => {
    vi.stubEnv('NEXT_PUBLIC_API_URL', 'https://api.example.test');
    stubJsonResponse(productList([productFixture]));

    const list = await fetchProducts();

    expect(list.items[0]?.effective_price).toBe('20.00');
    expect(list.items[0]?.original_price).toBe('25.00');
    expect(list.items[0]?.discount_percent).toBe(20);
    expect(list.items[0]?.variants[0]?.discount_percent).toBe(20);
    expect(list.items[0]?.variants[0]?.original_price).toBe('25.00');
  });

  it('keeps products without a sale untouched', async () => {
    vi.stubEnv('NEXT_PUBLIC_API_URL', 'https://api.example.test');
    const plain = {
      ...productFixture,
      effective_price: undefined,
      original_price: undefined,
      discount_percent: undefined,
      variants: [{...variantFixture, discount_percent: undefined, original_price: undefined}]
    };
    stubJsonResponse(productList([plain]));

    const list = await fetchProducts();

    expect(list.items[0]?.discount_percent).toBeNull();
    expect(list.items[0]?.original_price).toBeUndefined();
    expect(list.items[0]?.variants[0]?.discount_percent).toBeNull();
  });

  it('sends on_sale_only only when the on sale filter is on', async () => {
    vi.stubEnv('NEXT_PUBLIC_API_URL', 'https://api.example.test');
    const onSale = stubJsonResponse(productList([]));
    await fetchProducts({onSaleOnly: true});
    expect(onSale[0]?.url).toBe('https://api.example.test/api/products?on_sale_only=true');

    const all = stubJsonResponse(productList([]));
    await fetchProducts({onSaleOnly: false});
    expect(all[0]?.url).toBe('https://api.example.test/api/products');
  });
});


describe('sale campaign requests', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('reads and creates master sale campaigns on /api/master/sales', async () => {
    const read = setupApi([saleCampaignFixture]);
    const campaigns = await fetchMasterSales();
    expect(read[0]?.url).toBe('https://api.example.test/api/master/sales');
    expect(campaigns[0]?.discount_percent).toBe('20.00');
    expect(campaigns[0]?.is_active).toBe(true);

    const posted = setupApi(saleCampaignFixture, 201);
    const created = await createMasterSale({
      name: {en: 'Autumn sale'},
      discountPercent: '20.00',
      categoryId: 5
    });
    expect(posted[0]?.url).toBe('https://api.example.test/api/master/sales');
    expect(posted[0]?.init?.method).toBe('POST');
    expect(sentBody(posted)).toEqual({
      name: {en: 'Autumn sale'},
      discount_percent: '20.00',
      is_active: true,
      category_id: 5
    });
    expect(created.id).toBe(11);
  });

  it('sends product_id when a sale targets a single product', async () => {
    const posted = setupApi({...saleCampaignFixture, product_id: 7}, 201);
    const created = await createMasterSale({
      name: {en: 'Mug week'},
      discountPercent: '25.00',
      productId: 7
    });

    expect(posted[0]?.url).toBe('https://api.example.test/api/master/sales');
    expect(sentBody(posted)).toEqual({
      name: {en: 'Mug week'},
      discount_percent: '25.00',
      is_active: true,
      product_id: 7
    });
    expect(created.product_id).toBe(7);
  });

  it('patches only the toggled field on a master sale campaign', async () => {
    const patched = setupApi({...saleCampaignFixture, is_active: false});
    const updated = await updateMasterSale(11, {isActive: false});

    expect(patched[0]?.url).toBe('https://api.example.test/api/master/sales/11');
    expect(patched[0]?.init?.method).toBe('PATCH');
    expect(sentBody(patched)).toEqual({is_active: false});
    expect(updated.is_active).toBe(false);
  });

  it('reads, creates and updates platform sales on /api/admin/sales', async () => {
    const read = setupApi([saleCampaignFixture]);
    await fetchAdminSales();
    expect(read[0]?.url).toBe('https://api.example.test/api/admin/sales');

    const posted = setupApi(saleCampaignFixture, 201);
    await createAdminSale({
      name: {en: 'Platform sale', de: 'Plattformaktion'},
      discountPercent: '15.50',
      shopId: 9,
      startsAt: '2026-02-01T00:00:00.000Z'
    });
    expect(sentBody(posted)).toEqual({
      name: {en: 'Platform sale', de: 'Plattformaktion'},
      discount_percent: '15.50',
      is_active: true,
      shop_id: 9,
      starts_at: '2026-02-01T00:00:00.000Z'
    });

    const patched = setupApi(saleCampaignFixture);
    await updateAdminSale(11, {discountPercent: '25.00', clearWindow: true});
    expect(patched[0]?.url).toBe('https://api.example.test/api/admin/sales/11');
    expect(sentBody(patched)).toEqual({discount_percent: '25.00', clear_window: true});
  });

  it('raises SaleApiError with the API detail', async () => {
    setupApi({detail: 'shop not found'}, 404);
    await expect(fetchMasterSales()).rejects.toBeInstanceOf(SaleApiError);
    setupApi({detail: 'shop not found'}, 404);
    await expect(fetchMasterSales()).rejects.toMatchObject({status: 404, detail: 'shop not found'});
  });
});

describe('sale campaign parsing and drafts', () => {
  it('parses a campaign payload and rejects malformed ones', () => {
    expect(parseSaleCampaign(saleCampaignFixture)).toEqual({
      id: 11,
      shop_id: 4,
      category_id: null,
      product_id: null,
      name: {en: 'Autumn sale', de: 'Herbstaktion'},
      discount_percent: '20.00',
      starts_at: null,
      ends_at: null,
      is_active: true,
      created_at: '2026-01-01T00:00:00Z'
    });
    expect(parseSaleCampaign({...saleCampaignFixture, product_id: 7})?.product_id).toBe(7);
    expect(parseSaleCampaign({...saleCampaignFixture, discount_percent: 'free'})).toBeNull();
    expect(parseSaleCampaign({...saleCampaignFixture, is_active: 'yes'})).toBeNull();
    expect(parseSaleCampaign({...saleCampaignFixture, category_id: 0})).toBeNull();
    expect(parseSaleCampaign({...saleCampaignFixture, product_id: 0})).toBeNull();
    expect(parseSaleCampaign(null)).toBeNull();
  });

  it('builds a create payload from a form draft', () => {
    expect(
      buildSaleCampaignCreateInput({
        nameEn: ' Autumn sale ',
        nameDe: '',
        discountPercent: '20',
        categoryId: '5',
        productId: '7',
        startsAt: '2026-02-01T10:00',
        endsAt: '2026-02-10T10:00'
      })
    ).toEqual({
      name: {en: 'Autumn sale'},
      discountPercent: '20.00',
      categoryId: 5,
      productId: 7,
      startsAt: new Date('2026-02-01T10:00').toISOString(),
      endsAt: new Date('2026-02-10T10:00').toISOString(),
      isActive: true
    });

    expect(
      buildSaleCampaignCreateInput({
        nameEn: 'Sale', nameDe: '', discountPercent: '10', categoryId: '', productId: '',
        startsAt: '', endsAt: ''
      })
    ).toEqual({
      name: {en: 'Sale'},
      discountPercent: '10.00',
      categoryId: null,
      productId: null,
      startsAt: null,
      endsAt: null,
      isActive: true
    });
    expect(
      buildSaleCampaignCreateInput({
        nameEn: '', nameDe: '', discountPercent: '20', categoryId: '', productId: '',
        startsAt: '', endsAt: ''
      })
    ).toBeNull();
    expect(
      buildSaleCampaignCreateInput({
        nameEn: 'Sale', nameDe: '', discountPercent: '0', categoryId: '', productId: '',
        startsAt: '', endsAt: ''
      })
    ).toBeNull();
    expect(
      buildSaleCampaignCreateInput({
        nameEn: 'Sale', nameDe: '', discountPercent: '150', categoryId: '', productId: '',
        startsAt: '', endsAt: ''
      })
    ).toBeNull();
    expect(
      buildSaleCampaignCreateInput({
        nameEn: 'Sale', nameDe: '', discountPercent: '10', categoryId: '3', productId: '0',
        startsAt: '', endsAt: ''
      })
    ).toBeNull();
    expect(
      buildSaleCampaignCreateInput({
        nameEn: 'Sale', nameDe: '', discountPercent: '10', categoryId: '', productId: '7',
        startsAt: '2026-02-10T10:00', endsAt: '2026-02-01T10:00'
      })
    ).toBeNull();
  });

  it('formats decimal percent strings without trailing zeros', () => {
    expect(formatPercentValue('20.00')).toBe('20');
    expect(formatPercentValue('16.67')).toBe('16.67');
    expect(formatPercentValue(12.5)).toBe('12.5');
    expect(formatPercentValue('n/a')).toBe('n/a');
  });
});

