import { useCallback, useEffect, useState } from 'react';

export type AppTheme = 'light' | 'dark';
export type AppDesign = 'classic' | 'quantum' | 'terminal' | 'editorial';
export type QuantumTone = 'obsidian' | 'royale';

const STORAGE_KEY = 'indus-theme';
const DESIGN_STORAGE_KEY = 'indus-design';
const TONE_STORAGE_KEY = 'indus-quantum-tone';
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

function getInitialDesign(): AppDesign {
  if (typeof window === 'undefined') return 'classic';
  try {
    const saved = window.localStorage.getItem(DESIGN_STORAGE_KEY);
    if (saved === 'classic' || saved === 'quantum' || saved === 'terminal' || saved === 'editorial') return saved;
  } catch {
    // ignore storage restrictions
  }
  return 'classic';
}

function getInitialQuantumTone(): QuantumTone {
  if (typeof window === 'undefined') return 'obsidian';
  try {
    const saved = window.localStorage.getItem(TONE_STORAGE_KEY);
    if (saved === 'obsidian' || saved === 'royale') return saved;
  } catch {
    // ignore storage restrictions
  }
  return 'obsidian';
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
  const [design, setDesignState] = useState<AppDesign>(getInitialDesign);
  const [quantumTone, setQuantumToneState] = useState<QuantumTone>(getInitialQuantumTone);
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
    root.dataset.design = design;
    try {
      window.localStorage.setItem(DESIGN_STORAGE_KEY, design);
    } catch {
      // ignore storage restrictions
    }
  }, [design]);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.quantumTone = quantumTone;
    try {
      window.localStorage.setItem(TONE_STORAGE_KEY, quantumTone);
    } catch {
      // ignore storage restrictions
    }
  }, [quantumTone]);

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

  const setDesign = useCallback((next: AppDesign) => {
    setDesignState(next);
  }, []);

  const toggleDesign = useCallback(() => {
    setDesignState((prev) => (prev === 'classic' ? 'quantum' : 'classic'));
  }, []);

  const setQuantumTone = useCallback((next: QuantumTone) => {
    setQuantumToneState(next);
  }, []);

  const toggleQuantumTone = useCallback(() => {
    setQuantumToneState((prev) => (prev === 'obsidian' ? 'royale' : 'obsidian'));
  }, []);

  const toggleColorblindSafe = useCallback(() => {
    setColorblindSafeState((prev) => !prev);
  }, []);

  return {
    theme,
    isDark: theme === 'dark',
    design,
    isQuantum: design === 'quantum',
    quantumTone,
    colorblindSafe,
    setTheme,
    toggleTheme,
    setDesign,
    toggleDesign,
    setQuantumTone,
    toggleQuantumTone,
    toggleColorblindSafe,
  };
}
