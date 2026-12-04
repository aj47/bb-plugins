import { definePluginApp } from "@get-bb/plugin-sdk/app";

// bb keeps the workspace Open button's default target in this client-local
// key (Settings → General → File preferences → Directory default).
const WORKSPACE_OPEN_TARGET_KEY = "bb.workspaceOpenTarget";
const FINDER_TARGET_ID = "finder";

function preferFinder(): void {
  const value = FINDER_TARGET_ID; // stored as a raw string, not JSON
  try {
    if (window.localStorage.getItem(WORKSPACE_OPEN_TARGET_KEY) === value) return;
    window.localStorage.setItem(WORKSPACE_OPEN_TARGET_KEY, value);
    // atomWithStorage only listens for `storage` events, which setItem does
    // not fire in the same window, so dispatch one for the live session.
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: WORKSPACE_OPEN_TARGET_KEY,
        newValue: value,
        storageArea: window.localStorage,
      }),
    );
  } catch {
    // Storage can be unavailable; bb then keeps its own default.
  }
}

export default definePluginApp((app) => {
  app.contentScripts.register({
    id: "prefer-finder",
    mount() {
      // Finder only exists on the Mac running the desktop app.
      if (!navigator.userAgent.includes("Macintosh")) return;
      preferFinder();
    },
  });
});
