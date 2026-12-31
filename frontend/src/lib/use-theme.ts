'use client';

import {useCallback, useEffect, useSyncExternalStore} from 'react';
import {
  applyTheme,
  readStoredTheme,
  storeTheme,
  subscribeToTheme,
  toggleTheme,
  type ThemeMode
} from '@/lib/theme';

export interface ThemeController {
  theme: ThemeMode;
  setTheme: (theme: ThemeMode) => void;
  toggle: () => void;
}

const SERVER_THEME: ThemeMode = 'light';
const getServerSnapshot = (): ThemeMode => SERVER_THEME;

export function useTheme(): ThemeController {
  const theme = useSyncExternalStore(subscribeToTheme, readStoredTheme, getServerSnapshot);

  // Keeps the .dark class in sync after mount and on cross-tab storage updates.
  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  const setTheme = useCallback((next: ThemeMode) => {
    storeTheme(next);
  }, []);

  const toggle = useCallback(() => {
    storeTheme(toggleTheme(readStoredTheme()));
  }, []);

  return {theme, setTheme, toggle};
}
