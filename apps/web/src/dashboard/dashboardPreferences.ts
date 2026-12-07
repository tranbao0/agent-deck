import { parseScopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useSyncExternalStore } from "react";
import { type DraftId, useComposerDraftStore } from "../composerDraftStore";

export type WorkspaceHomeMode = "dashboard" | "classic";
export type DashboardPreviewTarget =
  | { readonly kind: "server"; readonly threadKey: string }
  | { readonly kind: "draft"; readonly draftId: DraftId };

const LAST_OPENED_KEY = "t3code:dashboard-last-opened-by-project:v1";
const PREVIEW_THREAD_KEY = "t3code:dashboard-preview-thread:v1";
export const ALL_PROJECTS_KEY = "__all__";
export const DEFAULT_DASHBOARD_CARD_WIDTH = 240;
export const MIN_DASHBOARD_CARD_WIDTH = 180;
export const MAX_DASHBOARD_CARD_WIDTH = 380;
export const DASHBOARD_CARD_WIDTH_STEP = 20;

const win = typeof window !== "undefined" ? window : null;
const storageInvalidators = new Map<string, () => void>();
const cacheResetters: Array<() => void> = [];
const allListeners = new Set<() => void>();
let attached = false;

const ensureListener = () => {
  if (attached || !win) return;
  attached = true;
  win.addEventListener("storage", (e: StorageEvent) => {
    if (e.key === null) {
      for (const invalidate of storageInvalidators.values()) invalidate();
      return;
    }
    storageInvalidators.get(e.key)?.();
  });
};

const makeChannel = () => {
  const ls = new Set<() => void>();
  return {
    sub: (fn: () => void) => {
      ensureListener();
      ls.add(fn);
      return () => void ls.delete(fn);
    },
    notify: () => {
      for (const fn of ls) fn();
      for (const fn of allListeners) fn();
    },
  };
};

function pref<T>(
  key: string,
  fallback: T,
  parse: (r: string | null) => T,
  o?: {
    serialize?: (v: T) => string | null;
    normalize?: (v: T) => T;
    always?: boolean;
  },
) {
  const ch = makeChannel();
  let initialized = false;
  let cached: T = fallback;

  const read = (): T => {
    if (!win) return fallback;
    try {
      return parse(win.localStorage.getItem(key));
    } catch {
      return fallback;
    }
  };
  const invalidate = () => {
    initialized = false;
  };
  cacheResetters.push(invalidate);
  storageInvalidators.set(key, () => {
    invalidate();
    ch.notify();
  });

  const get = (): T => {
    if (!initialized) {
      ensureListener();
      cached = read();
      initialized = true;
    }
    return cached;
  };
  const set = (v: T): void => {
    if (!win) return;
    ensureListener();
    const next = o?.normalize ? o.normalize(v) : v;
    if (!o?.always && get() === next) return;
    cached = next;
    initialized = true;
    try {
      const enc = o?.serialize ? o.serialize(next) : String(next);
      if (enc === null) win.localStorage.removeItem(key);
      else win.localStorage.setItem(key, enc);
    } catch {}
    ch.notify();
  };
  return { get, set, use: (): T => useSyncExternalStore(ch.sub, get, () => fallback) };
}

export const subscribeDashboardPreferences = (fn: () => void): (() => void) => {
  ensureListener();
  allListeners.add(fn);
  return () => void allListeners.delete(fn);
};

export const clampDashboardCardWidth = (v: number): number =>
  Number.isFinite(v) ? Math.min(380, Math.max(180, Math.round(v / 20) * 20)) : 240;
export const clampDashboardPreviewWidthPct = (v: number): number =>
  Number.isFinite(v) ? Math.min(82, Math.max(30, Math.round(v * 100) / 100)) : 46;

const homeMode = pref<WorkspaceHomeMode>(
  "t3code:workspace-home-mode:v1",
  "dashboard",
  (r) => (r === "classic" ? "classic" : "dashboard"),
  { always: true },
);
const cardWidth = pref(
  "t3code:dashboard-card-width:v1",
  240,
  (r) => (r === null ? 240 : clampDashboardCardWidth(Number(r))),
  { normalize: clampDashboardCardWidth },
);
const previewWidth = pref(
  "t3code:dashboard-preview-width-pct:v1",
  46,
  (r) => (r === null ? 46 : clampDashboardPreviewWidthPct(Number(r))),
  { normalize: clampDashboardPreviewWidthPct },
);
const selectedProj = pref(
  "t3code:dashboard-selected-project:v1",
  ALL_PROJECTS_KEY,
  (r) => r || ALL_PROJECTS_KEY,
);
const collapsed = pref("t3code:dashboard-board-collapsed:v1", false, (r) => r === "1", {
  serialize: (v) => (v ? "1" : null),
});
const showSettled = pref("t3code:dashboard-show-settled:v1", false, (r) => r === "1", {
  serialize: (v) => (v ? "1" : null),
});

export const getWorkspaceHomeMode = homeMode.get;
export const setWorkspaceHomeMode = homeMode.set;
export const useWorkspaceHomeMode = homeMode.use;

export function isDashboardHomeShowing(router: {
  readonly state: {
    readonly location?: { readonly pathname?: string | undefined } | undefined;
  };
}): boolean {
  return router.state.location?.pathname === "/" && getWorkspaceHomeMode() === "dashboard";
}
export const setDashboardCardWidth = cardWidth.set;
export const useDashboardCardWidth = cardWidth.use;
export const setDashboardPreviewWidthPct = previewWidth.set;
export const useDashboardPreviewWidthPct = previewWidth.use;
export const getDashboardSelectedProjectKey = selectedProj.get;
export const setDashboardSelectedProjectKey = selectedProj.set;
export const useDashboardSelectedProjectKey = selectedProj.use;
export const getDashboardBoardCollapsed = collapsed.get;
export const setDashboardBoardCollapsed = collapsed.set;
export const useDashboardBoardCollapsed = collapsed.use;
export const setDashboardShowSettled = showSettled.set;
export const useDashboardShowSettled = showSettled.use;

let lastOpenedInitialized = false;
let lastOpenedValue: Record<string, string> = {};

const resetLastOpenedCache = () => {
  lastOpenedInitialized = false;
  lastOpenedValue = {};
};
cacheResetters.push(resetLastOpenedCache);
storageInvalidators.set(LAST_OPENED_KEY, resetLastOpenedCache);

function readLastOpened(): Record<string, string> {
  if (!win) return {};
  if (!lastOpenedInitialized) {
    ensureListener();
    lastOpenedInitialized = true;
    try {
      const raw = win.localStorage.getItem(LAST_OPENED_KEY);
      const parsed: unknown = raw ? JSON.parse(raw) : null;
      lastOpenedValue =
        parsed && typeof parsed === "object" && !Array.isArray(parsed)
          ? Object.fromEntries(
              Object.entries(parsed).filter((e): e is [string, string] => typeof e[1] === "string"),
            )
          : {};
    } catch {
      lastOpenedValue = {};
    }
  }
  return lastOpenedValue;
}

export const getLastOpenedThreadForProject = (key: string): string | null =>
  readLastOpened()[key] ?? null;
export const setLastOpenedThreadForProject = (key: string, cardId: string): void => {
  if (!win) return;
  try {
    const cur = readLastOpened();
    if (cur[key] !== cardId) {
      const next = { ...cur, [key]: cardId };
      lastOpenedValue = next;
      lastOpenedInitialized = true;
      win.localStorage.setItem(LAST_OPENED_KEY, JSON.stringify(next));
    }
  } catch {}
};

let draftPreviewTarget: Extract<DashboardPreviewTarget, { readonly kind: "draft" }> | null = null;
let serverPreviewInitialized = false;
let serverPreviewTarget: Extract<DashboardPreviewTarget, { readonly kind: "server" }> | null = null;
let previewChangeEpoch = 0;
const previewCh = makeChannel();

storageInvalidators.set(PREVIEW_THREAD_KEY, () => {
  serverPreviewInitialized = false;
  serverPreviewTarget = null;
  previewCh.notify();
});

const pKey = (t: DashboardPreviewTarget | null) =>
  !t ? null : t.kind === "server" ? `s:${t.threadKey}` : `d:${t.draftId}`;

function readServerPreviewTarget(): Extract<
  DashboardPreviewTarget,
  { readonly kind: "server" }
> | null {
  if (!serverPreviewInitialized) {
    ensureListener();
    serverPreviewInitialized = true;
    if (win) {
      try {
        const raw = win.localStorage.getItem(PREVIEW_THREAD_KEY);
        serverPreviewTarget =
          raw && raw.length > 0 ? ({ kind: "server", threadKey: raw } as const) : null;
      } catch {
        serverPreviewTarget = null;
      }
    }
  }
  return serverPreviewTarget;
}

export const getDashboardPreviewChangeEpoch = (): number => previewChangeEpoch;
export const __resetDashboardPreviewMemoryForTests = (): void => {
  for (const reset of cacheResetters) reset();
  draftPreviewTarget = null;
  serverPreviewInitialized = false;
  serverPreviewTarget = null;
  previewChangeEpoch = 0;
};

export const getDashboardPreviewTarget = (): DashboardPreviewTarget | null =>
  draftPreviewTarget ?? readServerPreviewTarget();
export const useDashboardPreviewTarget = (): DashboardPreviewTarget | null =>
  useSyncExternalStore(previewCh.sub, getDashboardPreviewTarget, () => null);
export const getDashboardPreviewThreadId = (): string | null => {
  const target = getDashboardPreviewTarget();
  return target?.kind === "server" ? target.threadKey : null;
};

export function parseDashboardPreviewThreadRef(): ScopedThreadRef | null {
  const target = getDashboardPreviewTarget();
  if (!target) return null;
  if (target.kind === "server") return parseScopedThreadKey(target.threadKey);
  const d = useComposerDraftStore.getState().getDraftSession(target.draftId);
  return d ? scopeThreadRef(d.environmentId, d.threadId) : null;
}

const setPreview = (next: DashboardPreviewTarget | null) => {
  if (pKey(getDashboardPreviewTarget()) === pKey(next)) return;
  previewChangeEpoch += 1;
  if (next?.kind === "draft") {
    draftPreviewTarget = next;
    serverPreviewInitialized = true;
    serverPreviewTarget = null;
    try {
      win?.localStorage.removeItem(PREVIEW_THREAD_KEY);
    } catch {}
  } else {
    draftPreviewTarget = null;
    serverPreviewInitialized = true;
    serverPreviewTarget = next;
    try {
      if (next === null) {
        win?.localStorage.removeItem(PREVIEW_THREAD_KEY);
      } else {
        win?.localStorage.setItem(PREVIEW_THREAD_KEY, next.threadKey);
      }
    } catch {}
  }
  previewCh.notify();
};

export const setDashboardPreviewThreadId = (id: string | null): void =>
  setPreview(id === null ? null : { kind: "server", threadKey: id });
export const setDashboardPreviewDraftId = (draftId: DraftId): void =>
  setPreview({ kind: "draft", draftId });
