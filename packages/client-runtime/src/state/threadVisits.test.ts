import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import { Atom, AtomRegistry } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";

import type { VisitThreadInput } from "../operations/commands.ts";
import {
  createThreadVisitTracker,
  type StickyUnreadWatermarkStore,
  VISIT_DISPATCH_THROTTLE_MS,
} from "./threadVisits.ts";

const environmentId = EnvironmentId.make("env-visits");

interface Shell {
  readonly environmentId: EnvironmentId;
  readonly id: ThreadId;
  readonly updatedAt: string;
  readonly lastVisitedAt?: string | null;
  readonly opens?: { readonly openedAt: number } | null;
  readonly latestRun: { readonly completedAt: string | null } | null;
  readonly wokeAt?: string | null;
}

function at(seconds: number) {
  return `2026-01-01T00:00:${String(seconds).padStart(2, "0")}.000Z`;
}

// claimThreadOpen dedupes per thread in module state, so each test opens its own thread.
function setup(
  threadName: string,
  initial: Omit<Shell, "environmentId" | "id"> | null,
  stickyUnreadWatermark?: StickyUnreadWatermarkStore,
) {
  vi.useFakeTimers({ now: Date.UTC(2026, 0, 1) });
  const threadId = ThreadId.make(threadName);
  const ref = { environmentId, threadId };
  const shellAtom = Atom.make<Shell | null>(
    initial === null ? null : { environmentId, id: threadId, ...initial },
  );
  // Visits the server accepted; offline ones fail without reaching it.
  const visits: Array<VisitThreadInput> = [];
  const localVisits: Array<string> = [];
  let online = true;
  let pendingResult: Effect.Effect<void, string> | undefined;
  const attempts: Array<VisitThreadInput> = [];
  const sessionGenerationAtom = Atom.make(1);
  const tracker = createThreadVisitTracker({
    threadShellAtom: () => shellAtom,
    sessionGenerationAtom: () => sessionGenerationAtom,
    visit: {
      label: "test-visit",
      run: (_registry, value) =>
        Effect.suspend(() => {
          attempts.push(value.input);
          const pending = pendingResult;
          pendingResult = undefined;
          if (online) visits.push(value.input);
          if (pending) return pending;
          if (!online) return Effect.fail("disconnected");
          return Effect.void;
        }),
    },
    markLocalVisit: (_ref, visitedAt) => localVisits.push(visitedAt),
    ...(stickyUnreadWatermark ? { stickyUnreadWatermark } : {}),
  });
  const registry = AtomRegistry.make();
  return {
    ref,
    visits,
    localVisits,
    attempts,
    deferNextVisit: () => {
      const deferred = Deferred.makeUnsafe<void, string>();
      pendingResult = Deferred.await(deferred);
      return () => Deferred.doneUnsafe(deferred, Effect.fail("disconnected"));
    },
    reconnect: () => registry.set(sessionGenerationAtom, registry.get(sessionGenerationAtom) + 1),
    mount: () => registry.mount(tracker(ref)),
    setOnline: (value: boolean) => {
      online = value;
    },
    update: (patch: Partial<Shell>) => {
      const current = registry.get(shellAtom);
      registry.set(shellAtom, {
        environmentId,
        id: threadId,
        updatedAt: at(0),
        latestRun: null,
        ...current,
        ...patch,
      });
    },
    [Symbol.dispose]: () => vi.useRealTimers(),
  };
}

it("records the open once, then throttles streaming visits", () => {
  using t = setup("thread-throttle", {
    updatedAt: at(10),
    lastVisitedAt: at(0),
    latestRun: null,
  });
  t.mount();
  expect(t.visits).toEqual([{ threadId: t.ref.threadId, visitedAt: at(10), opened: true }]);

  vi.advanceTimersByTime(1_000);
  t.update({ updatedAt: at(11) });
  t.update({ updatedAt: at(12) });
  expect(t.visits).toHaveLength(1);

  vi.advanceTimersByTime(VISIT_DISPATCH_THROTTLE_MS - 1_000);
  expect(t.visits.slice(1)).toEqual([{ threadId: t.ref.threadId, visitedAt: at(12) }]);
});

it("sends an unseen completion without waiting for the throttle", () => {
  using t = setup("thread-completion", {
    updatedAt: at(10),
    lastVisitedAt: at(0),
    latestRun: null,
  });
  t.mount();
  t.update({ updatedAt: at(20), latestRun: { completedAt: at(20) } });
  expect(t.visits.slice(1)).toEqual([{ threadId: t.ref.threadId, visitedAt: at(20) }]);
});

it("keeps a mark-unread on the open thread until new activity lands", () => {
  using t = setup("thread-unread", { updatedAt: at(10), lastVisitedAt: at(0), latestRun: null });
  t.mount();
  t.update({ lastVisitedAt: at(10) });
  t.update({ lastVisitedAt: at(5) });
  vi.advanceTimersByTime(VISIT_DISPATCH_THROTTLE_MS);
  expect(t.visits).toHaveLength(1);

  t.update({ updatedAt: at(30) });
  expect(t.visits.slice(1)).toEqual([{ threadId: t.ref.threadId, visitedAt: at(30) }]);
});

it("waits for the shell and records local visits for servers without tracking", () => {
  using t = setup("thread-local", null);
  t.mount();
  expect(t.visits).toEqual([]);
  t.update({ updatedAt: at(10), latestRun: null });
  t.update({ updatedAt: at(11) });
  expect(t.visits).toEqual([]);
  expect(t.localVisits).toEqual([at(10), at(11)]);
});

it("drops a pending visit when the thread is no longer viewed", () => {
  using t = setup("thread-unmount", { updatedAt: at(10), lastVisitedAt: at(0), latestRun: null });
  const unmount = t.mount();
  t.update({ updatedAt: at(11) });
  unmount();
  vi.advanceTimersByTime(VISIT_DISPATCH_THROTTLE_MS);
  expect(t.visits).toHaveLength(1);
});

it("retries a failed visit when the same shell returns after reconnect", async () => {
  using t = setup("thread-retry-failed", {
    updatedAt: at(10),
    lastVisitedAt: at(0),
    latestRun: null,
  });
  t.setOnline(false);
  t.mount();
  await vi.advanceTimersByTimeAsync(0);
  expect(t.visits).toEqual([]);

  t.setOnline(true);
  t.reconnect();
  await vi.advanceTimersByTimeAsync(VISIT_DISPATCH_THROTTLE_MS);
  expect(t.visits).toEqual([{ threadId: t.ref.threadId, visitedAt: at(10), opened: true }]);
});

it("retries rejected opens only once per connection generation", async () => {
  using t = setup("thread-rejection-throttle", {
    updatedAt: at(10),
    lastVisitedAt: at(0),
    latestRun: null,
  });
  t.setOnline(false);
  t.mount();
  await vi.advanceTimersByTimeAsync(0);
  for (let second = 1; second < 10; second++) {
    await vi.advanceTimersByTimeAsync(1_000);
    t.update({});
    await vi.advanceTimersByTimeAsync(0);
  }
  expect(t.attempts).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(t.attempts).toHaveLength(1);
  t.reconnect();
  await vi.advanceTimersByTimeAsync(0);
  expect(t.attempts).toHaveLength(2);
  t.update({ updatedAt: at(20), latestRun: { completedAt: at(20) } });
  await vi.advanceTimersByTimeAsync(3 * VISIT_DISPATCH_THROTTLE_MS);
  expect(t.attempts).toHaveLength(2);
});

function createRestoreScopedStickyStore(): StickyUnreadWatermarkStore & {
  readonly entries: Map<string, string>;
  armRestore: (threadName: string | null) => void;
} {
  const entries = new Map<string, string>();
  const keyOf = (ref: { readonly environmentId: string; readonly threadId: string }) =>
    `${ref.environmentId}:${ref.threadId}`;
  let pendingRestoreKey: string | null = null;
  return {
    entries,
    armRestore: (threadName) => {
      pendingRestoreKey = threadName === null ? null : `${environmentId}:${threadName}`;
    },
    read: (ref) => {
      const key = keyOf(ref);
      const armed = pendingRestoreKey;
      pendingRestoreKey = null;
      if (armed !== key) return null;
      return entries.get(key) ?? null;
    },
    write: (ref, visitedAt) => {
      entries.set(keyOf(ref), visitedAt);
    },
    clear: (ref) => {
      const key = keyOf(ref);
      if (pendingRestoreKey === key) pendingRestoreKey = null;
      entries.delete(key);
    },
    onUnmount: (ref) => {
      const key = keyOf(ref);
      if (pendingRestoreKey === key) pendingRestoreKey = null;
      entries.delete(key);
    },
  };
}

it("preserves an explicit mark-unread across reloads until new activity arrives", () => {
  const stickyStore = createRestoreScopedStickyStore();
  const threadName = "thread-reload-mark-unread";
  const rewoundAt = "2026-01-01T00:00:19.999Z";

  using firstLoad = setup(
    threadName,
    {
      updatedAt: at(20),
      lastVisitedAt: at(0),
      latestRun: { completedAt: at(20) },
    },
    stickyStore,
  );
  firstLoad.mount();
  expect(firstLoad.visits).toEqual([
    { threadId: firstLoad.ref.threadId, visitedAt: at(20), opened: true },
  ]);
  firstLoad.update({ lastVisitedAt: at(20) });
  // Mark unread rewinds lastVisitedAt while the thread stays open.
  firstLoad.update({ lastVisitedAt: rewoundAt });
  expect(stickyStore.entries.get(`${environmentId}:${threadName}`)).toBe(at(20));

  // Page reload mounts a fresh tracker after the open dedupe window so claimThreadOpen returns true.
  using reload1 = setup(
    threadName,
    {
      updatedAt: at(20),
      lastVisitedAt: rewoundAt,
      latestRun: { completedAt: at(20) },
    },
    stickyStore,
  );
  vi.setSystemTime(Date.UTC(2026, 0, 1, 0, 10, 0));
  stickyStore.armRestore(threadName);
  reload1.mount();
  // A follow-up shell tick with no newer activity must still suppress any pending open visit.
  reload1.update({ lastVisitedAt: rewoundAt });
  expect(reload1.visits).toEqual([]);

  // A second consecutive reload still keeps the unread mark intact.
  using reload2 = setup(
    threadName,
    {
      updatedAt: at(20),
      lastVisitedAt: rewoundAt,
      latestRun: { completedAt: at(20) },
    },
    stickyStore,
  );
  vi.setSystemTime(Date.UTC(2026, 0, 1, 0, 20, 0));
  stickyStore.armRestore(threadName);
  reload2.mount();
  reload2.update({ lastVisitedAt: rewoundAt });
  expect(reload2.visits).toEqual([]);

  // New activity clears the sticky watermark and resumes normal visit tracking.
  reload2.update({ updatedAt: at(30), latestRun: { completedAt: at(30) } });
  expect(reload2.visits).toEqual([{ threadId: reload2.ref.threadId, visitedAt: at(30) }]);
  expect(stickyStore.entries.size).toBe(0);
});

it("clears the sticky mark-unread on SPA navigation so reopening marks the thread read", () => {
  const stickyStore = createRestoreScopedStickyStore();
  const threadName = "thread-spa-nav-mark-unread";
  const rewoundAt = "2026-01-01T00:00:19.999Z";

  using first = setup(
    threadName,
    {
      updatedAt: at(20),
      lastVisitedAt: at(20),
      latestRun: { completedAt: at(20) },
    },
    stickyStore,
  );
  const unmount = first.mount();
  first.update({ lastVisitedAt: rewoundAt });
  expect(stickyStore.entries.get(`${environmentId}:${threadName}`)).toBe(at(20));

  // Navigating away unmounts the tracker and clears the sticky watermark.
  unmount();
  vi.advanceTimersByTime(0);
  expect(stickyStore.entries.size).toBe(0);

  using reopened = setup(
    threadName,
    {
      updatedAt: at(20),
      lastVisitedAt: rewoundAt,
      latestRun: { completedAt: at(20) },
    },
    stickyStore,
  );
  vi.setSystemTime(Date.UTC(2026, 0, 1, 0, 10, 0));
  reopened.mount();
  expect(reopened.visits).toEqual([
    { threadId: reopened.ref.threadId, visitedAt: at(20), opened: true },
  ]);
});
