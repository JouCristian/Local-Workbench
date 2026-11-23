import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { AccountGate } from '../../src/AccountGate';
import { accountApi } from '../../src/data/session';
import { demoPassword, demoUsername } from './browser/fixtures';
import { MobileNavigation, observeViewport } from './shell';
import '../../src/styles.css';
import '../../src/ui.css';
import '../../src/motion.css';
import '../../src/iteration3.css';
import '../../src/batch-direction.css';
import '../../src/calendar-refinement.css';
import '../../src/personalization.css';
import '../../src/assistant.css';
import './styles.css';

observeViewport();
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AccountGate
      renderMobileNavigation={(page, go, calendarParent) => (
        <MobileNavigation page={page} go={go} calendarParent={calendarParent} />
      )}
      onDemoLogin={() => accountApi.login(demoUsername, demoPassword, false)}
    />
  </StrictMode>,
);

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  void navigator.serviceWorker
    .register('/sw.js', { updateViaCache: 'none' })
    .then((registration) => {
      const checkForUpdate = () => {
        if (document.visibilityState === 'visible' && navigator.onLine)
          void registration.update().catch(() => {});
      };
      document.addEventListener('visibilitychange', checkForUpdate);
      window.addEventListener('online', checkForUpdate);
    })
    .catch(() => {});
}
