import { useCallback, useEffect, useState } from 'react';

const KEY = 've_ethical_mode_v1';
const EVENT_NAME = 've-ethical-mode-change';

export function useEthicalMode(): { ethicalOnly: boolean; setEthicalOnly: (v: boolean) => void; toggle: () => void } {
  const [ethicalOnly, setState] = useState<boolean>(() => {
    try {
      return localStorage.getItem(KEY) === '1';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    const sync = () => {
      try {
        setState(localStorage.getItem(KEY) === '1');
      } catch {
        // ignore
      }
    };
    window.addEventListener(EVENT_NAME, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(EVENT_NAME, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  const setEthicalOnly = useCallback((v: boolean) => {
    setState(v);
    try {
      localStorage.setItem(KEY, v ? '1' : '0');
    } catch {
      // ignore
    }
    window.dispatchEvent(new Event(EVENT_NAME));
  }, []);

  const toggle = useCallback(() => setEthicalOnly(!ethicalOnly), [ethicalOnly, setEthicalOnly]);

  return { ethicalOnly, setEthicalOnly, toggle };
}
