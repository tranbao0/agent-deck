import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { EnvironmentId, type ScopedThreadRef, ThreadId } from "@t3tools/contracts";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const mockPrefs = vi.hoisted(() => ({
  homeMode: "dashboard" as "dashboard" | "classic",
  previewRef: null as ScopedThreadRef | null,
  previewEpoch: 0,
}));

vi.mock("../dashboard/dashboardPreferences", () => ({
  getWorkspaceHomeMode: () => mockPrefs.homeMode,
  parseDashboardPreviewThreadRef: () => mockPrefs.previewRef,
  getDashboardPreviewChangeEpoch: () => mockPrefs.previewEpoch,
}));

import {
  __resetStickyUnreadForTests,
  recordStickyUnreadIfMounted,
  stickyUnreadWatermarkStore,
} from "./stickyUnreadWatermarks";

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key) => map.get(key) ?? null,
    key: (index) => Array.from(map.keys())[index] ?? null,
    removeItem: (key) => {
      map.delete(key);
    },
    setItem: (key, value) => {
      map.set(key, String(value));
    },
  };
}

let mockLocation = { pathname: "/", hash: "" };
let mockLocalStorage: Storage;
let mockSessionStorage: Storage;

beforeEach(() => {
  mockLocalStorage = createMemoryStorage();
  mockSessionStorage = createMemoryStorage();
  mockLocation = { pathname: "/", hash: "" };
  mockPrefs.homeMode = "dashboard";
  mockPrefs.previewRef = null;
  mockPrefs.previewEpoch = 0;
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      get localStorage() {
        return mockLocalStorage;
      },
      get sessionStorage() {
        return mockSessionStorage;
      },
      get location() {
        return mockLocation;
      },
    },
  });
  __resetStickyUnreadForTests({ capture: false });
});

describe("stickyUnreadWatermarks", () => {
  const ref = {
    environmentId: EnvironmentId.make("env-1"),
    threadId: ThreadId.make("thread-1"),
  };
  const otherRef = {
    environmentId: EnvironmentId.make("env-1"),
    threadId: ThreadId.make("thread-2"),
  };
  const updatedAt = "2026-01-01T00:00:20.000Z";

  it("restores a same-tab thread route reload from sessionStorage and clears on SPA unmount", () => {
    mockLocation = { pathname: "/env-1/thread-1", hash: "" };
    __resetStickyUnreadForTests();

    // Not mounted yet -> eager record is ignored.
    recordStickyUnreadIfMounted(ref, updatedAt);
    expect(stickyUnreadWatermarkStore.read(ref)).toBeNull();

    // Mount and mark unread eagerly.
    stickyUnreadWatermarkStore.onMount?.(ref);
    recordStickyUnreadIfMounted(ref, updatedAt);

    // Reload the same tab on the same thread URL.
    __resetStickyUnreadForTests();
    expect(stickyUnreadWatermarkStore.read(ref)).toBe(updatedAt);
    // A second consecutive reload still preserves the watermark.
    __resetStickyUnreadForTests();
    expect(stickyUnreadWatermarkStore.read(ref)).toBe(updatedAt);

    // SPA unmount clears the watermark synchronously, so reopening returns null.
    stickyUnreadWatermarkStore.onUnmount?.(ref);
    __resetStickyUnreadForTests();
    expect(stickyUnreadWatermarkStore.read(ref)).toBeNull();
  });

  it("does not honor a stale watermark after classic desktop restart onto home", () => {
    mockPrefs.homeMode = "classic";
    mockLocation = { pathname: "/env-1/thread-1", hash: "" };
    __resetStickyUnreadForTests();

    stickyUnreadWatermarkStore.onMount?.(ref);
    recordStickyUnreadIfMounted(ref, updatedAt);

    // Desktop quits without unmount (sessionStorage gone) and restarts at #/.
    mockSessionStorage.clear();
    mockLocation = { pathname: "/", hash: "#/" };
    __resetStickyUnreadForTests();

    // User clicks thread-1 in the sidebar: must be treated as a real open.
    mockLocation = { pathname: "/", hash: "#/env-1/thread-1" };
    expect(stickyUnreadWatermarkStore.read(ref)).toBeNull();
  });

  it("does not leak a sticky watermark from tab A to a fresh or already-open tab B", () => {
    mockLocation = { pathname: "/env-1/thread-1", hash: "" };
    __resetStickyUnreadForTests();
    stickyUnreadWatermarkStore.onMount?.(ref);
    recordStickyUnreadIfMounted(ref, updatedAt);

    // Fresh tab B opened directly to /env-1/thread-1 has its own empty sessionStorage.
    mockSessionStorage = createMemoryStorage();
    __resetStickyUnreadForTests();
    expect(stickyUnreadWatermarkStore.read(ref)).toBeNull();

    // Already-open tab B (started on / with no preview) later opens thread-1 -> real open.
    mockLocation = { pathname: "/", hash: "" };
    mockPrefs.previewRef = null;
    __resetStickyUnreadForTests();
    mockLocalStorage.setItem(
      "t3code:sticky-unread-watermarks:v1",
      JSON.stringify({ [scopedThreadKey(ref)]: updatedAt }),
    );
    expect(stickyUnreadWatermarkStore.read(ref)).toBeNull();
  });

  it("keeps the pending restore when a side chat mounts first, and drops it when the route or preview changes", () => {
    // Thread route reload: side chat mounts before main thread, main thread still restores.
    mockLocation = { pathname: "/env-1/thread-1", hash: "" };
    __resetStickyUnreadForTests();
    stickyUnreadWatermarkStore.onMount?.(ref);
    recordStickyUnreadIfMounted(ref, updatedAt);

    __resetStickyUnreadForTests();
    expect(stickyUnreadWatermarkStore.read(otherRef)).toBeNull();
    expect(stickyUnreadWatermarkStore.read(ref)).toBe(updatedAt);

    // Navigating away from the restored route drops the pending restore.
    __resetStickyUnreadForTests();
    mockLocation = { pathname: "/env-1/thread-2", hash: "" };
    expect(stickyUnreadWatermarkStore.read(otherRef)).toBeNull();
    mockLocation = { pathname: "/env-1/thread-1", hash: "" };
    expect(stickyUnreadWatermarkStore.read(ref)).toBeNull();

    // Dashboard preview restart: side chat mounting first does not steal the preview restore.
    mockPrefs.homeMode = "dashboard";
    mockPrefs.previewRef = ref;
    mockLocation = { pathname: "/", hash: "#/" };
    __resetStickyUnreadForTests();
    stickyUnreadWatermarkStore.onMount?.(ref);
    recordStickyUnreadIfMounted(ref, updatedAt);

    mockSessionStorage.clear();
    __resetStickyUnreadForTests();
    expect(stickyUnreadWatermarkStore.read(otherRef)).toBeNull();
    expect(stickyUnreadWatermarkStore.read(ref)).toBe(updatedAt);

    // Restart again, but the user changes the preview before the thread mounts -> drops restore.
    mockSessionStorage.clear();
    __resetStickyUnreadForTests();
    mockPrefs.previewEpoch += 1;
    expect(stickyUnreadWatermarkStore.read(ref)).toBeNull();
  });
});
