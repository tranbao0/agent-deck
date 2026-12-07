import { afterEach, beforeEach } from "vite-plus/test";
import { cdp } from "vite-plus/test/browser";

const WORKSPACE_HOME_MODE_KEY = "t3code:workspace-home-mode:v1";

const TRACKED_MODULE_SUFFIXES = [
  "/src/rightPanelStore.ts",
  "/src/terminalUiStateStore.ts",
  "/src/dashboard/dashboardPreferences.ts",
  "/src/lib/stickyUnreadWatermarks.ts",
] as const;

// Expand the resource timing buffer before test-file imports exceed the default 250-entry cap.
performance.setResourceTimingBufferSize(10_000);

const loadedModules = new Set<string>();
let scannedResourceCount = 0;

function syncLoadedModules(): void {
  const entries = performance.getEntriesByType("resource");
  for (let index = scannedResourceCount; index < entries.length; index++) {
    const pathname = entries[index]!.name.split(/[?#]/, 1)[0] ?? "";
    for (const suffix of TRACKED_MODULE_SUFFIXES) {
      if (pathname.endsWith(suffix)) loadedModules.add(suffix);
    }
  }
  scannedResourceCount = entries.length;
}

// Browser tests default to classic home mode; tests exercising dashboard mode opt in explicitly.
function resetWorkspaceHomeMode(): void {
  if (window.localStorage.getItem(WORKSPACE_HOME_MODE_KEY) !== "classic") {
    window.localStorage.setItem(WORKSPACE_HOME_MODE_KEY, "classic");
    window.dispatchEvent(
      new StorageEvent("storage", { key: WORKSPACE_HOME_MODE_KEY, newValue: "classic" }),
    );
  }
}

function resetLocalStorage(): void {
  const storage = window.localStorage;
  const wasClassic = storage.getItem(WORKSPACE_HOME_MODE_KEY) === "classic";
  const removedKeys: Array<string> = [];

  // Some tests stub localStorage without length or key().
  if (typeof storage.length === "number" && typeof storage.key === "function") {
    for (let index = 0; index < storage.length; index++) {
      const key = storage.key(index);
      if (key !== null && key !== WORKSPACE_HOME_MODE_KEY) {
        removedKeys.push(key);
      }
    }
  }

  storage.clear();
  storage.setItem(WORKSPACE_HOME_MODE_KEY, "classic");

  for (const key of removedKeys) {
    window.dispatchEvent(new StorageEvent("storage", { key, newValue: null }));
  }

  if (!wasClassic) {
    window.dispatchEvent(
      new StorageEvent("storage", { key: WORKSPACE_HOME_MODE_KEY, newValue: "classic" }),
    );
  }
}

/*
Reset loaded app stores inside hooks so test-file vi.mock registrations run before
browser ESM caching, and skip importing stores a test file never loaded.
*/
async function resetAppState(): Promise<void> {
  syncLoadedModules();

  resetLocalStorage();
  window.sessionStorage.clear();

  const tasks: Array<Promise<void>> = [];

  if (loadedModules.has("/src/rightPanelStore.ts")) {
    tasks.push(
      import("../src/rightPanelStore").then(({ useRightPanelStore }) => {
        // DevicePanel.browser.test.tsx mocks useRightPanelStore with only getState.
        if (typeof useRightPanelStore.setState === "function") {
          useRightPanelStore.setState(useRightPanelStore.getInitialState(), true);
        }
      }),
    );
  }

  if (loadedModules.has("/src/terminalUiStateStore.ts")) {
    tasks.push(
      import("../src/terminalUiStateStore").then(({ useTerminalUiStateStore }) => {
        useTerminalUiStateStore.setState(useTerminalUiStateStore.getInitialState(), true);
      }),
    );
  }

  if (loadedModules.has("/src/dashboard/dashboardPreferences.ts")) {
    tasks.push(
      import("../src/dashboard/dashboardPreferences").then((mod) => {
        mod.__resetDashboardPreviewMemoryForTests();
      }),
    );
  }

  if (loadedModules.has("/src/lib/stickyUnreadWatermarks.ts")) {
    tasks.push(
      import("../src/lib/stickyUnreadWatermarks").then((mod) => {
        mod.__resetStickyUnreadForTests({ capture: false });
      }),
    );
  }

  if (tasks.length > 0) await Promise.all(tasks);
}

/*
Vitest reuses one Playwright BrowserContext across sequential test files; clear origin storage
before imports hydrate persisted stores, plus synchronous clears for sessionStorage and cache lag.
*/
await cdp().send("Storage.clearDataForOrigin", {
  origin: window.location.origin,
  storageTypes: "all",
});
window.localStorage.clear();
window.sessionStorage.clear();
resetWorkspaceHomeMode();
beforeEach(resetAppState);
afterEach(resetAppState);
