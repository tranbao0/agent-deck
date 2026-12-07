import { EnvironmentId, type ScopedThreadRef, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { Atom } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";

import { fakeTimers, render } from "../../../test/render";
import { AppAtomRegistryProvider, appAtomRegistry } from "../../rpc/atomRegistry";
import { __resetStickyUnreadForTests } from "../../lib/stickyUnreadWatermarks";

const mocks = vi.hoisted(() => ({
  visitRun: vi.fn(),
}));

const shellKey = (ref: ScopedThreadRef) => `${ref.environmentId}:${ref.threadId}`;

vi.mock(import("../../state/threads"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    environmentThreadShells: {
      ...actual.environmentThreadShells,
      threadShellAtom: ((ref: ScopedThreadRef) => shellAtom(shellKey(ref))) as never,
    },
    threadEnvironment: {
      ...actual.threadEnvironment,
      visit: { label: "visit", run: mocks.visitRun } as never,
    },
  };
});

import { ThreadVisitWatermark } from "./ThreadVisitWatermark";

// Kept alive so a shell set before its tracker mounts is still there when it does.
const shellAtom = Atom.family((_key: string) => Atom.make<unknown>(null).pipe(Atom.keepAlive));

const NOW = Date.parse("2026-01-04T00:00:00.000Z");
const ENVIRONMENT = EnvironmentId.make("environment-visit-watermark");

function setShell(ref: ScopedThreadRef, updatedAt: string) {
  appAtomRegistry.set(shellAtom(shellKey(ref)), {
    environmentId: ref.environmentId,
    id: ref.threadId,
    updatedAt,
    lastVisitedAt: "2026-01-01T00:00:00.000Z",
    latestRun: null,
  });
}

function visitedThreadIds() {
  return mocks.visitRun.mock.calls.map(
    ([, input]) => (input as { input: { threadId: string } }).input.threadId,
  );
}

it("does not mark a run that finishes in a background window as seen", async () => {
  mocks.visitRun.mockReset();
  mocks.visitRun.mockReturnValue(Effect.void);
  const threadC: ScopedThreadRef = { environmentId: ENVIRONMENT, threadId: ThreadId.make("c") };
  setShell(threadC, "2026-01-02T00:00:00.000Z");
  let focused = true;
  let visibility: DocumentVisibilityState = "visible";
  using _focus = vi.spyOn(document, "hasFocus").mockImplementation(() => focused);
  using _visibility = vi
    .spyOn(document, "visibilityState", "get")
    .mockImplementation(() => visibility);
  using _timers = fakeTimers();
  vi.setSystemTime(NOW);

  await using _screen = await render(
    <AppAtomRegistryProvider>
      <ThreadVisitWatermark threadRef={threadC} />
    </AppAtomRegistryProvider>,
  );
  expect(visitedThreadIds()).toEqual(["c"]);

  // The user switches to another app while the run is still working.
  focused = false;
  visibility = "hidden";
  window.dispatchEvent(new Event("blur"));
  document.dispatchEvent(new Event("visibilitychange"));

  const completedAt = "2026-01-03T00:00:00.000Z";
  appAtomRegistry.set(shellAtom(shellKey(threadC)), {
    environmentId: threadC.environmentId,
    id: threadC.threadId,
    updatedAt: completedAt,
    lastVisitedAt: "2026-01-02T00:00:00.000Z",
    latestRun: { completedAt },
  });
  vi.advanceTimersByTime(60_000);

  expect(visitedThreadIds()).toEqual(["c"]);

  focused = true;
  visibility = "visible";
  document.dispatchEvent(new Event("visibilitychange"));
  window.dispatchEvent(new Event("focus"));

  expect(visitedThreadIds()).toEqual(["c", "c"]);
});

it("keeps a restored thread unread on reload even when a side chat mounts first", async () => {
  mocks.visitRun.mockReset();
  mocks.visitRun.mockReturnValue(Effect.void);
  const mainThread: ScopedThreadRef = {
    environmentId: ENVIRONMENT,
    threadId: ThreadId.make("main-reload-fresh"),
  };
  const sideThread: ScopedThreadRef = {
    environmentId: ENVIRONMENT,
    threadId: ThreadId.make("side-reload-fresh"),
  };
  const updatedAt = "2026-01-02T00:00:00.000Z";
  setShell(mainThread, updatedAt);
  setShell(sideThread, updatedAt);
  using _focus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
  using _timers = fakeTimers();
  vi.setSystemTime(NOW);

  const prevHref = window.location.pathname + window.location.search + window.location.hash;
  window.history.replaceState(null, "", `/${ENVIRONMENT}/${mainThread.threadId}`);
  try {
    // Seed sessionStorage as if the previous page marked mainThread unread before a hard reload.
    window.sessionStorage.setItem(
      "t3code:sticky-unread-watermarks:session:v1",
      JSON.stringify({ [`${ENVIRONMENT}:${mainThread.threadId}`]: updatedAt }),
    );
    __resetStickyUnreadForTests();

    // Right panel mounts a side chat ThreadVisitWatermark before the main ThreadVisitWatermark.
    await using _reloaded = await render(
      <AppAtomRegistryProvider>
        <ThreadVisitWatermark threadRef={sideThread} />
        <ThreadVisitWatermark threadRef={mainThread} />
      </AppAtomRegistryProvider>,
    );
    expect(visitedThreadIds()).toEqual(["side-reload-fresh"]);
  } finally {
    window.history.replaceState(null, "", prevHref);
    window.sessionStorage.removeItem("t3code:sticky-unread-watermarks:session:v1");
    window.localStorage.removeItem("t3code:sticky-unread-watermarks:v1");
  }
});
