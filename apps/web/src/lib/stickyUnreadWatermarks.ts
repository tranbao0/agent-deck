import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { StickyUnreadWatermarkStore } from "@t3tools/client-runtime/state/thread-visits";
import type { EnvironmentId, ScopedThreadRef, ThreadId } from "@t3tools/contracts";

import {
  getDashboardPreviewChangeEpoch,
  getWorkspaceHomeMode,
  parseDashboardPreviewThreadRef,
} from "../dashboard/dashboardPreferences";
import { isElectron } from "../env";

const LOCAL_STICKY_UNREAD_KEY = "t3code:sticky-unread-watermarks:v1";
const SESSION_STICKY_UNREAD_KEY = "t3code:sticky-unread-watermarks:session:v1";
const MAX_STICKY_ENTRIES = 50;

interface PendingStartupRestore {
  readonly key: string;
  readonly watermark: string;
  readonly routePath: string | null;
  readonly previewEpoch: number | null;
}

const mountedKeys = new Set<string>();
let pendingRestore: PendingStartupRestore | null = null;

function readStorageMap(storage: Storage | undefined, storageKey: string): Record<string, string> {
  if (!storage) return {};
  try {
    const parsed: unknown = JSON.parse(storage.getItem(storageKey) ?? "");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed).filter(
        (entry): entry is [string, string] => typeof entry[1] === "string",
      ),
    );
  } catch {
    return {};
  }
}

function writeStorageMap(
  storage: Storage | undefined,
  storageKey: string,
  entries: Record<string, string>,
): void {
  if (!storage) return;
  try {
    const keys = Object.keys(entries);
    if (keys.length === 0) {
      storage.removeItem(storageKey);
      return;
    }
    const trimmed =
      keys.length > MAX_STICKY_ENTRIES
        ? Object.fromEntries(keys.slice(-MAX_STICKY_ENTRIES).map((key) => [key, entries[key]!]))
        : entries;
    storage.setItem(storageKey, JSON.stringify(trimmed));
  } catch {}
}

function writeStickyWatermark(key: string, visitedAt: string): void {
  if (typeof window === "undefined") return;
  const sessionEntries = readStorageMap(window.sessionStorage, SESSION_STICKY_UNREAD_KEY);
  if (sessionEntries[key] !== visitedAt) {
    writeStorageMap(window.sessionStorage, SESSION_STICKY_UNREAD_KEY, {
      ...sessionEntries,
      [key]: visitedAt,
    });
  }
  const localEntries = readStorageMap(window.localStorage, LOCAL_STICKY_UNREAD_KEY);
  if (localEntries[key] !== visitedAt) {
    writeStorageMap(window.localStorage, LOCAL_STICKY_UNREAD_KEY, {
      ...localEntries,
      [key]: visitedAt,
    });
  }
}

function removeStickyWatermark(key: string): void {
  if (typeof window === "undefined") return;
  const sessionEntries = readStorageMap(window.sessionStorage, SESSION_STICKY_UNREAD_KEY);
  if (key in sessionEntries) {
    delete sessionEntries[key];
    writeStorageMap(window.sessionStorage, SESSION_STICKY_UNREAD_KEY, sessionEntries);
  }
  const localEntries = readStorageMap(window.localStorage, LOCAL_STICKY_UNREAD_KEY);
  if (key in localEntries) {
    delete localEntries[key];
    writeStorageMap(window.localStorage, LOCAL_STICKY_UNREAD_KEY, localEntries);
  }
}

function readCurrentPath(): string {
  if (typeof window === "undefined") return "/";
  const hash = window.location.hash;
  if (isElectron || hash.startsWith("#/")) {
    const raw = hash.startsWith("#") ? hash.slice(1) : hash;
    const withoutQuery = raw.split(/[?#]/, 1)[0] ?? "/";
    return withoutQuery.startsWith("/") ? withoutQuery : `/${withoutQuery}`;
  }
  return window.location.pathname || "/";
}

function parseThreadRouteKeyFromPath(pathname: string): string | null {
  const normalized = pathname.replace(/\/+$/, "");
  if (normalized === "" || normalized === "/") return null;
  const parts = normalized.split("/");
  if (parts[0] !== "") return null;
  const segments =
    parts.length === 3
      ? [parts[1]!, parts[2]!]
      : parts.length === 4 && parts[1] === "threads"
        ? [parts[2]!, parts[3]!]
        : null;
  if (!segments) return null;
  try {
    const environmentId = decodeURIComponent(segments[0]!);
    const threadId = decodeURIComponent(segments[1]!);
    if (!environmentId || !threadId) return null;
    return scopedThreadKey(scopeThreadRef(environmentId as EnvironmentId, threadId as ThreadId));
  } catch {
    return null;
  }
}

export function captureStartupStickyRestore(): void {
  pendingRestore = null;
  if (typeof window === "undefined") return;

  const startupPath = readCurrentPath();
  const routeKey = parseThreadRouteKeyFromPath(startupPath);
  if (routeKey !== null) {
    /*
    Thread URL restores read sessionStorage only so same-tab reloads keep the
    mark while a fresh tab opened directly to the thread counts as a real open.
    */
    const watermark = readStorageMap(window.sessionStorage, SESSION_STICKY_UNREAD_KEY)[routeKey];
    if (watermark) {
      pendingRestore = {
        key: routeKey,
        watermark,
        routePath: startupPath,
        previewEpoch: null,
      };
    }
    return;
  }

  const normalized = startupPath.replace(/\/+$/, "");
  if (
    normalized === "/dashboard" ||
    ((normalized === "" || normalized === "/") && getWorkspaceHomeMode() === "dashboard")
  ) {
    const previewRef = parseDashboardPreviewThreadRef();
    if (!previewRef) return;
    const previewKey = scopedThreadKey(previewRef);
    const watermark =
      readStorageMap(window.sessionStorage, SESSION_STICKY_UNREAD_KEY)[previewKey] ??
      readStorageMap(window.localStorage, LOCAL_STICKY_UNREAD_KEY)[previewKey];
    if (watermark) {
      pendingRestore = {
        key: previewKey,
        watermark,
        routePath: null,
        previewEpoch: getDashboardPreviewChangeEpoch(),
      };
    }
  }
}

export function __resetStickyUnreadForTests(options?: { readonly capture?: boolean }): void {
  mountedKeys.clear();
  pendingRestore = null;
  if (options?.capture !== false) {
    captureStartupStickyRestore();
  }
}

export function recordStickyUnreadIfMounted(ref: ScopedThreadRef, updatedAt: string | null): void {
  if (!updatedAt) return;
  const key = scopedThreadKey(ref);
  if (!mountedKeys.has(key)) return;
  writeStickyWatermark(key, updatedAt);
}

export const stickyUnreadWatermarkStore: StickyUnreadWatermarkStore = {
  read: (ref) => {
    const pending = pendingRestore;
    if (!pending) return null;
    if (pending.routePath !== null && readCurrentPath() !== pending.routePath) {
      pendingRestore = null;
      return null;
    }
    if (
      pending.previewEpoch !== null &&
      getDashboardPreviewChangeEpoch() !== pending.previewEpoch
    ) {
      pendingRestore = null;
      return null;
    }
    const key = scopedThreadKey(ref);
    if (pending.key !== key) return null;
    pendingRestore = null;
    writeStickyWatermark(key, pending.watermark);
    return pending.watermark;
  },
  write: (ref, visitedAt) => {
    writeStickyWatermark(scopedThreadKey(ref), visitedAt);
  },
  clear: (ref) => {
    const key = scopedThreadKey(ref);
    if (pendingRestore?.key === key) pendingRestore = null;
    removeStickyWatermark(key);
  },
  onMount: (ref) => {
    mountedKeys.add(scopedThreadKey(ref));
  },
  onUnmount: (ref) => {
    const key = scopedThreadKey(ref);
    mountedKeys.delete(key);
    if (pendingRestore?.key === key) pendingRestore = null;
    removeStickyWatermark(key);
  },
};
