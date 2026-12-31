import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {
  MAX_RECENTLY_VIEWED,
  RECENTLY_VIEWED_STORAGE_KEY,
  WISHLIST_STORAGE_KEY,
  readGuestWishlistIds,
  readRecentlyViewedIds,
  recordRecentlyViewedId,
  toggleGuestWishlistId
} from '@/lib/client-lists';
import {formatPrice, normalizeProductIds, pickLocalized, resolveMediaUrl} from '@/lib/products';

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

function readMessages(locale: 'en' | 'de'): Record<string, Record<string, string>> {
  const path = fileURLToPath(new URL(`../../messages/${locale}.json`, import.meta.url));
  return JSON.parse(readFileSync(path, 'utf8')) as Record<string, Record<string, string>>;
}

describe('catalog locale messages', () => {
  const namespaces = ['Catalog', 'Product', 'Wishlist', 'MasterProducts'];

  const requiredKeys: Record<string, string[]> = {
    Catalog: ['title', 'searchLabel', 'allCategories', 'inStockOnly', 'resultsCount', 'empty', 'likeAdd'],
    Product: ['shareTitle', 'shareCopy', 'likeAdd', 'recentlyViewed', 'soldOut', 'photoAlt'],
    Wishlist: ['title', 'empty', 'guestNotice', 'itemCount', 'browseCatalog'],
    MasterProducts: ['title', 'newProduct', 'tabEn', 'tabDe', 'priceLabel', 'vatRateLabel', 'upload']
  };

  it('keeps the catalog namespaces identical across locales', () => {
    const en = readMessages('en');
    const de = readMessages('de');
    for (const namespace of namespaces) {
      expect(Object.keys(de[namespace]).sort(), namespace).toEqual(Object.keys(en[namespace]).sort());
    }
  });

  it('defines every key used by the catalog UI in both locales', () => {
    for (const locale of ['en', 'de'] as const) {
      const messages = readMessages(locale);
      for (const [namespace, keys] of Object.entries(requiredKeys)) {
        expect(Object.keys(messages[namespace]).sort(), `${locale}.${namespace}`).toEqual(
          expect.arrayContaining(keys)
        );
      }
    }
  });
});

describe('localized product helpers', () => {
  it('prefers the requested locale', () => {
    expect(pickLocalized({en: 'Cup', de: 'Tasse'}, 'de')).toBe('Tasse');
    expect(pickLocalized({en: 'Cup', de: 'Tasse'}, 'en')).toBe('Cup');
    expect(pickLocalized({en: 'Cup', de: 'Tasse'}, 'de-DE')).toBe('Tasse');
  });

  it('falls back to en and then de', () => {
    expect(pickLocalized({en: 'Cup'}, 'de')).toBe('Cup');
    expect(pickLocalized({de: 'Tasse'}, 'en')).toBe('Tasse');
    expect(pickLocalized({de: 'Tasse'}, 'fr')).toBe('Tasse');
  });

  it('falls back to the first non-empty value and ignores blank text', () => {
    expect(pickLocalized({fr: 'Tasse'}, 'en')).toBe('Tasse');
    expect(pickLocalized({en: '   ', de: 'Tasse'}, 'en')).toBe('Tasse');
    expect(pickLocalized({en: '  Cup  '}, 'en')).toBe('Cup');
    expect(pickLocalized({}, 'en')).toBe('');
    expect(pickLocalized(null, 'en')).toBe('');
  });

  it('deduplicates and caps product id batches', () => {
    expect(normalizeProductIds([3, 1, 3, 0, -2, 2])).toEqual([3, 1, 2]);
    expect(normalizeProductIds([])).toEqual([]);
    expect(normalizeProductIds(Array.from({length: 30}, (_, index) => index + 1))).toHaveLength(20);
  });

  it('resolves relative media paths against the API host', () => {
    vi.stubEnv('NEXT_PUBLIC_API_URL', 'https://api.example.test');
    expect(resolveMediaUrl('/uploads/products/1/a.webp')).toBe(
      'https://api.example.test/uploads/products/1/a.webp'
    );
    expect(resolveMediaUrl('https://cdn.example.test/a.webp')).toBe('https://cdn.example.test/a.webp');
  });

  it('formats prices as euro amounts', () => {
    expect(formatPrice('49.90', 'en')).toContain('49.90');
    expect(formatPrice('49.90', 'de')).toContain('49,90');
    expect(formatPrice('n/a', 'en')).toBe('n/a');
  });
});

describe('client lists storage', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('returns empty lists without a browser window', () => {
    expect(readRecentlyViewedIds()).toEqual([]);
    expect(readGuestWishlistIds()).toEqual([]);
  });

  it('stores recently viewed ids newest first without duplicates', () => {
    installFakeWindow();
    recordRecentlyViewedId(1);
    recordRecentlyViewedId(2);
    recordRecentlyViewedId(1);

    expect(readRecentlyViewedIds()).toEqual([1, 2]);
  });

  it('caps the recently viewed list at twelve entries', () => {
    installFakeWindow();
    for (let id = 1; id <= 15; id += 1) {
      recordRecentlyViewedId(id);
    }

    const ids = readRecentlyViewedIds();
    expect(ids).toHaveLength(MAX_RECENTLY_VIEWED);
    expect(ids[0]).toBe(15);
    expect(ids).not.toContain(3);
  });

  it('ignores malformed stored lists', () => {
    const storage = installFakeWindow();
    storage.setItem(RECENTLY_VIEWED_STORAGE_KEY, '{not-json');
    expect(readRecentlyViewedIds()).toEqual([]);

    storage.setItem(RECENTLY_VIEWED_STORAGE_KEY, JSON.stringify([4, 'x', 4, -1, 2.5, 2]));
    expect(readRecentlyViewedIds()).toEqual([4, 2]);
  });

  it('toggles guest wishlist ids newest first', () => {
    installFakeWindow();

    expect(toggleGuestWishlistId(5)).toEqual({ids: [5], liked: true});
    expect(toggleGuestWishlistId(7)).toEqual({ids: [7, 5], liked: true});
    expect(toggleGuestWishlistId(5)).toEqual({ids: [7], liked: false});
    expect(readGuestWishlistIds()).toEqual([7]);
  });

  it('keeps the guest wishlist and recently viewed lists apart', () => {
    const storage = installFakeWindow();
    toggleGuestWishlistId(1);
    recordRecentlyViewedId(2);

    expect(storage.getItem(WISHLIST_STORAGE_KEY)).toBe('[1]');
    expect(storage.getItem(RECENTLY_VIEWED_STORAGE_KEY)).toBe('[2]');
  });
});
