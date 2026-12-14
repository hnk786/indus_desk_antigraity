import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

// Recover seamlessly when a new deploy invalidates lazy-loaded chunk hashes in an open tab.
window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault();
  try {
    const key = 'nv_chunk_reload_at';
    const last = Number(window.sessionStorage.getItem(key) || '0');
    if (Date.now() - last > 15_000) {
      window.sessionStorage.setItem(key, String(Date.now()));
      window.location.reload();
    }
  } catch {
    window.location.reload();
  }
});

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

createRoot(document.getElementById('root')!).render(<App />);
