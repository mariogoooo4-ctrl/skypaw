/**
 * Dev-only preview of the Quick Controls panel (served by `npm run dev` at /quick-lab.html; not part of
 * the app build). Renders the real QuickControlsView open, at its panel size, reading the same
 * localStorage as the main window (open the main window in another tab of the same dev server to
 * drive it). Tauri calls fail quietly here, as in any plain browser.
 */
import { createRoot } from 'react-dom/client';
import { LS_QUICK_UI, loadQuickUi } from '../data/quickActions';
import QuickControlsView from '../pages/QuickControlsView';

localStorage.setItem(LS_QUICK_UI, JSON.stringify({ ...loadQuickUi(), open: true }));
createRoot(document.getElementById('root')!).render(<QuickControlsView />);
