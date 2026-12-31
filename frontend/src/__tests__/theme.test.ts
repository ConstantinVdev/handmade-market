import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {
  THEMES,
  THEME_CHANGED_EVENT,
  THEME_INIT_SCRIPT,
  THEME_STORAGE_KEY,
  applyTheme,
  normalizeTheme,
  readStoredTheme,
  storeTheme,
  subscribeToTheme,
  toggleTheme
} from '@/lib/theme';

const THEME_KEYS = ['themeToggleLabel', 'themeLight', 'themeDark'];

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

function createFakeClassList(): DOMTokenList {
  const names = new Set<string>();
  return {
    add: (...tokens: string[]) => {
      for (const token of tokens) {
        names.add(token);
      }
    },
    remove: (...tokens: string[]) => {
      for (const token of tokens) {
        names.delete(token);
      }
    },
    contains: (token: string) => names.has(token),
    toggle: (token: string, force?: boolean) => {
      const next = force ?? !names.has(token);
      if (next) {
        names.add(token);
      } else {
        names.delete(token);
      }
      return next;
    },
    item: (index: number) => [...names][index] ?? null,
    forEach: () => undefined,
    replace: () => false,
    supports: () => true,
    toString: () => [...names].join(' '),
    get length(): number {
      return names.size;
    },
    get value(): string {
      return [...names].join(' ');
    }
  } as unknown as DOMTokenList;
}

function installFakeBrowser(): {storage: Storage; classList: DOMTokenList} {
  const localStorage = createMemoryStorage();
  const events = new EventTarget();
  const classList = createFakeClassList();
  vi.stubGlobal('window', {
    localStorage,
    dispatchEvent: (event: Event) => events.dispatchEvent(event),
    addEventListener: (type: string, listener: EventListenerOrEventListenerObject) =>
      events.addEventListener(type, listener),
    removeEventListener: (type: string, listener: EventListenerOrEventListenerObject) =>
      events.removeEventListener(type, listener)
  });
  vi.stubGlobal('document', {documentElement: {classList}});
  return {storage: localStorage, classList};
}

describe('theme messages', () => {
  it('keeps the Header namespace identical across locales', () => {
    const en = readMessages('en');
    const de = readMessages('de');
    expect(Object.keys(de.Header).sort()).toEqual(Object.keys(en.Header).sort());
  });

  it('defines the theme toggle keys in both locales', () => {
    for (const locale of ['en', 'de'] as const) {
      const bundle = readMessages(locale).Header;
      expect(Object.keys(bundle), locale).toEqual(expect.arrayContaining(THEME_KEYS));
      for (const key of THEME_KEYS) {
        expect(bundle[key]?.trim(), `${locale}.Header.${key}`).not.toBe('');
      }
    }
  });
});

describe('theme selection', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('normalizes unknown values to light and exposes both modes', () => {
    expect(normalizeTheme('dark')).toBe('dark');
    expect(normalizeTheme(' DARK ')).toBe('dark');
    expect(normalizeTheme('light')).toBe('light');
    expect(normalizeTheme(null)).toBe('light');
    expect(THEMES).toEqual(['light', 'dark']);
    expect(toggleTheme('light')).toBe('dark');
    expect(toggleTheme('dark')).toBe('light');
  });

  it('falls back to light without a browser window', () => {
    expect(readStoredTheme()).toBe('light');
    expect(() => applyTheme('dark')).not.toThrow();
    expect(THEME_INIT_SCRIPT).toContain(THEME_STORAGE_KEY);
  });

  it('stores the mode and toggles the dark class on the document root', () => {
    const {storage, classList} = installFakeBrowser();

    expect(storeTheme('dark')).toBe('dark');
    expect(storage.getItem(THEME_STORAGE_KEY)).toBe('dark');
    expect(readStoredTheme()).toBe('dark');
    expect(classList.contains('dark')).toBe(true);

    expect(storeTheme('light')).toBe('light');
    expect(storage.getItem(THEME_STORAGE_KEY)).toBe('light');
    expect(readStoredTheme()).toBe('light');
    expect(classList.contains('dark')).toBe(false);
  });

  it('notifies subscribers about a theme change until they unsubscribe', () => {
    const {classList} = installFakeBrowser();
    const seen: string[] = [];
    const unsubscribe = subscribeToTheme(() => seen.push(classList.contains('dark') ? 'dark' : 'light'));

    storeTheme('dark');
    expect(seen).toEqual(['dark']);

    unsubscribe();
    storeTheme('light');
    expect(seen).toEqual(['dark']);
    expect(THEME_CHANGED_EVENT).toBe('handmade-market:theme-changed');
  });
});
