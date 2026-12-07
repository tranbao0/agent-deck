import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const mockSavePreferencesPatch = vi.hoisted(() => vi.fn(async () => ({})));

vi.mock("../persistence/imperative", () => ({
  savePreferencesPatch: mockSavePreferencesPatch,
}));

import {
  __resetMobileStickyUnreadForTests,
  armMobileStickyUnreadRestore,
  hydrateMobileStickyUnreadWatermarks,
  mobileStickyUnreadWatermarkStore,
  recordMobileStickyUnreadIfMounted,
} from "./sticky-unread-watermarks";

beforeEach(() => {
  mockSavePreferencesPatch.mockClear();
  __resetMobileStickyUnreadForTests();
});

describe("mobileStickyUnreadWatermarkStore", () => {
  const ref = scopeThreadRef(EnvironmentId.make("env-ios"), ThreadId.make("thread-ipad"));
  const otherRef = scopeThreadRef(EnvironmentId.make("env-ios"), ThreadId.make("thread-other"));
  const updatedAt = "2026-01-01T00:00:20.000Z";

  it("preserves mark-unread across iPad split-view cold start restore and clears on unmount", () => {
    mobileStickyUnreadWatermarkStore.onMount?.(ref);
    recordMobileStickyUnreadIfMounted(ref, updatedAt);
    expect(mockSavePreferencesPatch).toHaveBeenCalledWith({
      stickyUnreadWatermarks: { "env-ios:thread-ipad": updatedAt },
    });

    // Cold start restores the saved map and arms only the reopened split-view thread.
    __resetMobileStickyUnreadForTests();
    hydrateMobileStickyUnreadWatermarks({ "env-ios:thread-ipad": updatedAt });
    armMobileStickyUnreadRestore(ref);
    expect(mobileStickyUnreadWatermarkStore.read(ref)).toBe(updatedAt);

    // Leaving the thread clears persisted storage so a later user tap marks read.
    mobileStickyUnreadWatermarkStore.onUnmount?.(ref);
    expect(mockSavePreferencesPatch).toHaveBeenLastCalledWith({
      stickyUnreadWatermarks: {},
    });
    expect(mobileStickyUnreadWatermarkStore.read(ref)).toBeNull();
  });

  it("ignores hydrated watermarks when the thread was opened by the user rather than restored", () => {
    hydrateMobileStickyUnreadWatermarks({ "env-ios:thread-ipad": updatedAt });
    expect(mobileStickyUnreadWatermarkStore.read(ref)).toBeNull();

    // Another thread reading does not steal the armed restore, and the armed thread consumes it once.
    armMobileStickyUnreadRestore(ref);
    expect(mobileStickyUnreadWatermarkStore.read(otherRef)).toBeNull();
    expect(mobileStickyUnreadWatermarkStore.read(ref)).toBe(updatedAt);
    expect(mobileStickyUnreadWatermarkStore.read(ref)).toBeNull();
  });
});
