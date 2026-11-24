import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { observeViewport } from './platform';
import '../../src/theme.css';
import './styles.css';

observeViewport();
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).catch(() => {});
}
