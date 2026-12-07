import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { StickyUnreadWatermarkStore } from "@t3tools/client-runtime/state/thread-visits";
import type { ScopedThreadRef } from "@t3tools/contracts";

import { savePreferencesPatch } from "../persistence/imperative";

const MAX_STICKY_ENTRIES = 50;

let watermarks: Record<string, string> = {};
const mountedKeys = new Set<string>();
let pendingRestore: { readonly key: string; readonly watermark: string } | null = null;

function persistWatermarks(): void {
  const keys = Object.keys(watermarks);
  const trimmed =
    keys.length > MAX_STICKY_ENTRIES
      ? Object.fromEntries(keys.slice(-MAX_STICKY_ENTRIES).map((key) => [key, watermarks[key]!]))
      : { ...watermarks };
  watermarks = trimmed;
  void savePreferencesPatch({ stickyUnreadWatermarks: trimmed }).catch(() => undefined);
}

export function hydrateMobileStickyUnreadWatermarks(
  saved: Readonly<Record<string, string>> | undefined,
): void {
  if (!saved) return;
  watermarks = { ...saved, ...watermarks };
}

export function armMobileStickyUnreadRestore(ref: ScopedThreadRef): void {
  const key = scopedThreadKey(ref);
  const watermark = watermarks[key];
  pendingRestore = watermark ? { key, watermark } : null;
}

export function recordMobileStickyUnreadIfMounted(
  ref: ScopedThreadRef,
  updatedAt: string | null,
): void {
  if (!updatedAt) return;
  const key = scopedThreadKey(ref);
  if (!mountedKeys.has(key)) return;
  if (watermarks[key] === updatedAt) return;
  watermarks[key] = updatedAt;
  persistWatermarks();
}

export function __resetMobileStickyUnreadForTests(): void {
  watermarks = {};
  mountedKeys.clear();
  pendingRestore = null;
}

export const mobileStickyUnreadWatermarkStore: StickyUnreadWatermarkStore = {
  read: (ref) => {
    const key = scopedThreadKey(ref);
    const pending = pendingRestore;
    if (!pending || pending.key !== key) return null;
    pendingRestore = null;
    return pending.watermark;
  },
  write: (ref, visitedAt) => {
    const key = scopedThreadKey(ref);
    if (watermarks[key] === visitedAt) return;
    watermarks[key] = visitedAt;
    persistWatermarks();
  },
  clear: (ref) => {
    const key = scopedThreadKey(ref);
    if (pendingRestore?.key === key) pendingRestore = null;
    if (!(key in watermarks)) return;
    delete watermarks[key];
    persistWatermarks();
  },
  onMount: (ref) => {
    mountedKeys.add(scopedThreadKey(ref));
  },
  onUnmount: (ref) => {
    const key = scopedThreadKey(ref);
    mountedKeys.delete(key);
    if (pendingRestore?.key === key) pendingRestore = null;
    if (!(key in watermarks)) return;
    delete watermarks[key];
    persistWatermarks();
  },
};
