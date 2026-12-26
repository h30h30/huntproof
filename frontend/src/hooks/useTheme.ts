import { useCallback, useEffect, useState } from 'react';
import { loadStoredTheme, saveStoredTheme } from '../lib/storage';
import type { ThemeMode } from '../types/huntproof';

export function useTheme() {
  const [theme, setThemeState] = useState<ThemeMode>(() => loadStoredTheme());

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    saveStoredTheme(theme);
  }, [theme]);

  const setTheme = useCallback((next: ThemeMode) => {
    setThemeState(next);
  }, []);

  const toggleTheme = useCallback(() => {
    setThemeState((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  return { theme, setTheme, toggleTheme };
}
