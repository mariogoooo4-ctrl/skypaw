import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import DesktopView from "./pages/DesktopView";
import OverlayView from "./pages/OverlayView";
import QuickControlsView from "./pages/QuickControlsView";
import { initUserLibrary } from "./data/userLibraryStore";
import { startLabUpdate } from "./dev/labUpdate";

// My wallpapers (the user's own pictures) are part of the library in every window: load them
// before the first render, then follow changes made by the main window (storage events).
initUserLibrary();

// Detect which Tauri window we are running in.
const tauriInternals = (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ as
  | Record<string, unknown>
  | undefined;
const currentWindowMeta = (
  tauriInternals?.metadata as Record<string, unknown> | undefined
)?.currentWindow as Record<string, unknown> | undefined;
const windowLabel = (currentWindowMeta?.label as string | undefined) ?? '';

// Update lab only (lab/update): off unless the Rust lab flag is on.
if (windowLabel === 'main') startLabUpdate();

function Root() {
  if (windowLabel === 'atmos-desktop') return <DesktopView />;
  if (windowLabel === 'atmos-overlay') return <OverlayView />;
  if (windowLabel === 'atmos-quick') return <QuickControlsView />;
  return <App />;
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <Root />
  </React.StrictMode>,
);
