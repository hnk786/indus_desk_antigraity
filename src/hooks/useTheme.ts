import { useCallback, useEffect, useState } from 'react';

export type AppTheme = 'light' | 'dark';

const STORAGE_KEY = 'indus-theme';
const CB_STORAGE_KEY = 'nv_colorblind_safe_v1';

function getInitialTheme(): AppTheme {
  if (typeof window === 'undefined') return 'dark';
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // ignore storage restrictions
  }
  return document.documentElement.classList.contains('dark') ? 'dark' : 'light';
}

function getInitialColorblindSafe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(CB_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function useTheme() {
  const [theme, setThemeState] = useState<AppTheme>(getInitialTheme);
  const [colorblindSafe, setColorblindSafeState] = useState<boolean>(getInitialColorblindSafe);

  useEffect(() => {
    const root = document.documentElement;
    const isDark = theme === 'dark';
    root.classList.toggle('dark', isDark);
    root.style.colorScheme = theme;
    try {
      window.localStorage.setItem(STORAGE_KEY, theme);
    } catch {
      // ignore storage restrictions
    }
  }, [theme]);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('colorblind-safe', colorblindSafe);
    try {
      window.localStorage.setItem(CB_STORAGE_KEY, colorblindSafe ? '1' : '0');
    } catch {
      // ignore storage restrictions
    }
  }, [colorblindSafe]);

  const setTheme = useCallback((next: AppTheme) => {
    setThemeState(next);
  }, []);

  const toggleTheme = useCallback(() => {
    setThemeState((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  const toggleColorblindSafe = useCallback(() => {
    setColorblindSafeState((prev) => !prev);
  }, []);

  return {
    theme,
    isDark: theme === 'dark',
    colorblindSafe,
    setTheme,
    toggleTheme,
    toggleColorblindSafe,
  };
}
