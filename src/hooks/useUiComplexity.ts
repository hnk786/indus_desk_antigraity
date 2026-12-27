import { useCallback, useEffect, useState } from 'react';

export type UiComplexityMode = 'SIMPLE' | 'PRO';

const STORAGE_KEY = 'vectoredge_ui_complexity';
const EVENT_NAME = 'vectoredge:ui-complexity';

function readStoredMode(): UiComplexityMode {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw === 'PRO' ? 'PRO' : 'SIMPLE';
  } catch {
    return 'SIMPLE';
  }
}

/**
 * Shared Simple / Pro progressive-disclosure preference.
 * Defaults to SIMPLE (calm, low learning curve) and syncs across all components in the tab.
 */
export function useUiComplexity(): {
  mode: UiComplexityMode;
  isSimple: boolean;
  isPro: boolean;
  setMode: (next: UiComplexityMode) => void;
  toggleMode: () => void;
} {
  const [mode, setModeState] = useState<UiComplexityMode>(() => readStoredMode());

  useEffect(() => {
    const onCustom = (e: Event) => {
      const detail = (e as CustomEvent<UiComplexityMode>).detail;
      if (detail === 'SIMPLE' || detail === 'PRO') setModeState(detail);
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY) setModeState(readStoredMode());
    };
    window.addEventListener(EVENT_NAME, onCustom);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(EVENT_NAME, onCustom);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const setMode = useCallback((next: UiComplexityMode) => {
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // ignore storage quota errors
    }
    setModeState(next);
    window.dispatchEvent(new CustomEvent<UiComplexityMode>(EVENT_NAME, { detail: next }));
  }, []);

  const toggleMode = useCallback(() => {
    setMode(mode === 'SIMPLE' ? 'PRO' : 'SIMPLE');
  }, [mode, setMode]);

  return {
    mode,
    isSimple: mode === 'SIMPLE',
    isPro: mode === 'PRO',
    setMode,
    toggleMode,
  };
}
