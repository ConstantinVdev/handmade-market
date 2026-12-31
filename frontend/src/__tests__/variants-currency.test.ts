import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {
  CURRENCY_STORAGE_KEY,
  DEFAULT_RATES,
  DEFAULT_USD_PER_EUR,
  convertEurAmount,
  fetchCurrencyRates,
  formatDisplayPrice,
  normalizeCurrency,
  parseCurrencyRates,
  readStoredCurrency,
  resetCurrencyRatesCache,
  storeCurrency,
  type CurrencyRates
} from '@/lib/currency';
import {fetchProductBySlug, isProductVariant, type ProductVariant} from '@/lib/products';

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
  Header: ['currencySwitcherLabel', 'currencyHint'],
  Product: ['variantSelectLabel', 'variantSkuLabel', 'attrSize', 'attrColor', 'attrMaterial'],
  MasterProducts: [
    'variantsTitle', 'variantsHint', 'variantsSaveBefore', 'variantsEmpty',
    'variantTitleEn', 'variantTitleDe', 'variantSize', 'variantColor', 'variantSku',
    'variantPrice', 'variantStock', 'variantAdd', 'variantAdding', 'variantRemove',
    'variantDefault', 'variantLastBlocked', 'variantSkuTaken', 'variantInvalid',
    'variantStockLimit', 'variantForbidden', 'variantGenericError'
  ]
};

describe('variant and currency messages', () => {
  it('keeps every touched namespace identical across locales', () => {
    const en = readMessages('en');
    const de = readMessages('de');
    for (const namespace of Object.keys(NEW_KEYS)) {
      expect(Object.keys(de[namespace]).sort(), namespace).toEqual(
        Object.keys(en[namespace]).sort()
      );
    }
  });

  it('defines the new variant and currency keys in both locales', () => {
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

describe('display currency helpers', () => {
  it('converts EUR amounts to USD with a fixed rate', () => {
    const rates: CurrencyRates = {EUR: '1.00', USD: '1.08'};
    expect(convertEurAmount(49.9, 'EUR', rates)).toBe(49.9);
    expect(convertEurAmount(49.9, 'USD', rates)).toBe(53.89);
    expect(convertEurAmount(Number.NaN, 'USD', rates)).toBeNull();
    expect(convertEurAmount(10, 'USD', {EUR: '1.00', USD: '0'})).toBeNull();
  });

  it('formats EUR and USD display prices', () => {
    const rates: CurrencyRates = {EUR: '1.00', USD: '1.08'};
    expect(formatDisplayPrice('49.90', 'EUR', rates, 'en')).toBe('€49.90');
    expect(formatDisplayPrice('49.90', 'EUR', rates, 'de')).toContain('49,90');

    const usd = formatDisplayPrice('49.90', 'USD', rates, 'en');
    expect(usd).toContain('$53.89');
    expect(usd).toContain('€49.90');

    const usdDe = formatDisplayPrice('49.90', 'USD', rates, 'de');
    expect(usdDe).toContain('53,89');
    expect(usdDe).toContain('49,90');

    expect(formatDisplayPrice('n/a', 'USD', rates, 'en')).toBe('n/a');
    expect(formatDisplayPrice('49.90', 'USD', {EUR: '1.00', USD: 'bad'}, 'en')).toBe('€49.90');
  });

  it('parses the public config payload and rejects malformed rates', () => {
    expect(parseCurrencyRates({base_currency: 'EUR', rates: {EUR: '1.00', USD: '1.08'}})).toEqual({
      EUR: '1.00',
      USD: '1.08'
    });
    expect(parseCurrencyRates({rates: {EUR: '1.00', USD: '0'}})).toBeNull();
    expect(parseCurrencyRates({rates: {USD: '1.08'}})).toBeNull();
    expect(parseCurrencyRates(null)).toBeNull();
    expect(DEFAULT_RATES.USD).toBe(DEFAULT_USD_PER_EUR);
  });
});

describe('stored display currency', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('defaults to EUR without a browser window', () => {
    expect(readStoredCurrency()).toBe('EUR');
    expect(normalizeCurrency('usd')).toBe('EUR');
    expect(normalizeCurrency('USD')).toBe('USD');
  });

  it('stores the chosen currency and reads it back', () => {
    const storage = installFakeWindow();
    expect(storeCurrency('USD')).toBe('USD');
    expect(storage.getItem(CURRENCY_STORAGE_KEY)).toBe('USD');
    expect(readStoredCurrency()).toBe('USD');

    expect(storeCurrency('EUR')).toBe('EUR');
    expect(readStoredCurrency()).toBe('EUR');
  });

  it('ignores unknown stored values', () => {
    const storage = installFakeWindow();
    storage.setItem(CURRENCY_STORAGE_KEY, 'GBP');
    expect(readStoredCurrency()).toBe('EUR');
  });
});

describe('public currency config fetch', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    resetCurrencyRatesCache();
  });

  it('reads USD per EUR from GET /api/config/public', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({base_currency: 'EUR', rates: {EUR: '1.00', USD: '1.10'}})
    }));
    vi.stubGlobal('fetch', fetchMock);
    vi.stubEnv('NEXT_PUBLIC_API_URL', 'https://api.example.test');

    const rates = await fetchCurrencyRates();
    expect(rates).toEqual({EUR: '1.00', USD: '1.10'});
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.example.test/api/config/public',
      expect.objectContaining({cache: 'no-store'})
    );
  });

  it('falls back to the default rate when the config is unavailable', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ok: false, status: 503, json: async () => ({})})));

    const rates = await fetchCurrencyRates();
    expect(rates).toEqual(DEFAULT_RATES);
    expect(rates.USD).toBe('1.08');
  });
});

const variantFixture: ProductVariant = {
  id: 7,
  product_id: 3,
  sku: 'MUG-BLUE-M',
  title: {en: 'Blue M', de: 'Blau M'},
  attributes: {size: 'M', color: 'Blue'},
  price: '49.90',
  stock: 2,
  is_default: false,
  position: 1
};

const productFixture = {
  id: 3,
  slug: 'blue-mug',
  title: {en: 'Blue mug', de: 'Blaue Tasse'},
  description: {en: 'Handmade', de: 'Handarbeit'},
  price: '49.90',
  vat_rate: '19.00',
  stock: 3,
  is_unique: false,
  is_published: true,
  views_count: 5,
  likes_count: 1,
  category_id: null,
  shop_slug: 'my-ceramics',
  shop_name: 'My Ceramics',
  images: [],
  variants: [
    {...variantFixture, id: 6, sku: null, title: {en: 'Standard'}, attributes: {}, is_default: true, position: 0},
    variantFixture
  ],
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-02T00:00:00Z'
};

describe('product variant payload parsing', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('accepts a valid variant and rejects malformed ones', () => {
    expect(isProductVariant(variantFixture)).toBe(true);
    expect(isProductVariant({...variantFixture, sku: null})).toBe(true);
    expect(isProductVariant({...variantFixture, sku: 12})).toBe(false);
    expect(isProductVariant({...variantFixture, attributes: {size: 3}})).toBe(false);
    expect(isProductVariant({...variantFixture, price: 49.9})).toBe(false);
    expect(isProductVariant(null)).toBe(false);
  });

  it('parses variants from a public product payload', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => productFixture
    })));

    const product = await fetchProductBySlug('blue-mug');
    expect(product?.variants).toHaveLength(2);
    expect(product?.variants[1]?.attributes).toEqual({size: 'M', color: 'Blue'});
    expect(product?.variants[0]?.is_default).toBe(true);
  });
});
