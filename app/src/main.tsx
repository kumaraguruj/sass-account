import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import { getState } from './store/appStore';
import { startBackgroundSync } from './sync/background';
import { pull, push, userDeletedFrom } from './sync/engine';
import { App } from './ui/App';

const root = document.getElementById('root');
if (!root) throw new Error('#root is missing from index.html');

if (import.meta.env.MODE === 'test') {
  // For tests/harness.js, which drives this app and the original one alike.
  Object.assign(window, { __t: { get state() { return getState(); }, sync: pull, push, deleted: userDeletedFrom } });
}

createRoot(root).render(<StrictMode><App /></StrictMode>);
startBackgroundSync();
