export type ThemeMode = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'handmade-market.theme';
export const THEME_CHANGED_EVENT = 'handmade-market:theme-changed';
export const THEMES: readonly ThemeMode[] = ['light', 'dark'];

const DARK_CLASS = 'dark';

// Script body for a pre-hydration restore; no layout inlines it now (a <script> in the dynamic
// [locale] layout breaks client locale switches), so Header applies the stored theme after mount.
export const THEME_INIT_SCRIPT = `(function(){try{if(localStorage.getItem(${JSON.stringify(
  THEME_STORAGE_KEY
)})==='dark'){document.documentElement.classList.add('dark');}}catch(e){}})();`;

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

export function normalizeTheme(value: unknown): ThemeMode {
  return typeof value === 'string' && value.trim().toLowerCase() === DARK_CLASS ? 'dark' : 'light';
}

export function readStoredTheme(): ThemeMode {
  const storage = getStorage();
  if (storage === null) {
    return 'light';
  }
  try {
    return normalizeTheme(storage.getItem(THEME_STORAGE_KEY));
  } catch {
    return 'light';
  }
}

export function applyTheme(theme: ThemeMode): void {
  if (typeof document === 'undefined') {
    return;
  }
  const root = document.documentElement;
  if (root === null || typeof root.classList === 'undefined') {
    return;
  }
  if (normalizeTheme(theme) === 'dark') {
    root.classList.add(DARK_CLASS);
  } else {
    root.classList.remove(DARK_CLASS);
  }
}

export function storeTheme(theme: ThemeMode): ThemeMode {
  const normalized = normalizeTheme(theme);
  const storage = getStorage();
  if (storage !== null) {
    try {
      storage.setItem(THEME_STORAGE_KEY, normalized);
    } catch {
      // Blocked storage (private mode) keeps the choice for this page only.
    }
  }
  applyTheme(normalized);
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new Event(THEME_CHANGED_EVENT));
  }
  return normalized;
}

export function toggleTheme(theme: ThemeMode): ThemeMode {
  return normalizeTheme(theme) === 'dark' ? 'light' : 'dark';
}

export function subscribeToTheme(listener: () => void): () => void {
  if (typeof window === 'undefined') {
    return () => undefined;
  }
  const handleStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === THEME_STORAGE_KEY) {
      listener();
    }
  };
  window.addEventListener(THEME_CHANGED_EVENT, listener);
  window.addEventListener('storage', handleStorage);
  return () => {
    window.removeEventListener(THEME_CHANGED_EVENT, listener);
    window.removeEventListener('storage', handleStorage);
  };
}
