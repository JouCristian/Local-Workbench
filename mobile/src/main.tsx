import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { CloudAccountProvider, hasPendingCloudEmailLink } from './cloud-auth';
import { observeViewport } from './platform';
import './styles.css';

observeViewport();
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <CloudAccountProvider>
      <App />
    </CloudAccountProvider>
  </StrictMode>,
);

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  const serviceWorker = navigator.serviceWorker;
  let controller = serviceWorker.controller;
  let reloading = false;
  serviceWorker.addEventListener('controllerchange', () => {
    const next = serviceWorker.controller;
    if (controller && next && controller !== next && !reloading && !hasPendingCloudEmailLink()) {
      reloading = true;
      location.reload();
    }
    controller = next;
  });

  void serviceWorker
    .register('/sw.js', { updateViaCache: 'none' })
    .then((registration) => {
      const checkForUpdate = () => {
        if (document.visibilityState === 'visible' && navigator.onLine)
          void registration.update().catch(() => {});
      };
      checkForUpdate();
      document.addEventListener('visibilitychange', checkForUpdate);
      window.addEventListener('pageshow', checkForUpdate);
      window.addEventListener('online', checkForUpdate);
    })
    .catch(() => {});
}
