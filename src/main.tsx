import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { AccountGate } from './AccountGate';
import { FocusWidget } from './components/FocusWidget';
import './styles.css';
import './ui.css';
import './motion.css';
import './iteration3.css';
import './batch-direction.css';
import './calendar-refinement.css';
import './personalization.css';
import './assistant.css';
import './v2.css';

const isFocusWidget = new URLSearchParams(window.location.search).get('window') === 'focus-widget';

createRoot(document.getElementById('root')!).render(
  <StrictMode>{isFocusWidget ? <FocusWidget /> : <AccountGate />}</StrictMode>,
);
