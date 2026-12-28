import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { DisplayModeProvider } from './lib/displayMode.tsx';
import { LanguageProvider } from './lib/i18n.tsx';
import './index.css';

// Recover automatically once if a stale lazy-loaded chunk fails after a deploy
window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault();
  const key = 'dn_chunk_reload_once';
  try {
    if (!sessionStorage.getItem(key)) {
      sessionStorage.setItem(key, '1');
      window.location.reload();
    }
  } catch {
    window.location.reload();
  }
});

// Clear any stale service worker caches from older builds that could trap browsers on a white screen
if ('serviceWorker' in navigator) {
  navigator.serviceWorker
    .getRegistrations()
    .then((regs) => {
      for (const reg of regs) {
        reg.unregister().catch(() => {});
      }
    })
    .catch(() => {});
}
if ('caches' in window) {
  caches
    .keys()
    .then((keys) => {
      for (const k of keys) {
        if (k.startsWith('dn-static-')) {
          caches.delete(k).catch(() => {});
        }
      }
    })
    .catch(() => {});
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <LanguageProvider>
      <DisplayModeProvider>
        <App />
      </DisplayModeProvider>
    </LanguageProvider>
  </ErrorBoundary>,
);
