import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { ThreadId } from "@t3tools/contracts";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import { selectThreadTerminalUiState, useTerminalUiStateStore } from "./terminalUiStateStore";
import { DEFAULT_THREAD_TERMINAL_HEIGHT, DEFAULT_THREAD_TERMINAL_ID } from "./types";

const THREAD_ID = ThreadId.make("thread-1");
const THREAD_REF = scopeThreadRef("environment-a" as never, THREAD_ID);
const OTHER_THREAD_REF = scopeThreadRef("environment-b" as never, THREAD_ID);
const layout = () =>
  selectThreadTerminalUiState(
    useTerminalUiStateStore.getState().terminalUiStateByThreadKey,
    THREAD_REF,
  );

describe("terminalUiStateStore actions", () => {
  beforeEach(() => {
    useTerminalUiStateStore.persist.clearStorage();
    useTerminalUiStateStore.setState({
      universalTerminalOpen: false,
      universalTerminalHeight: DEFAULT_THREAD_TERMINAL_HEIGHT,
      terminalUiStateByThreadKey: {},
      serverObservationsByThreadKey: {},
      suppressedTerminalIdsByThreadKey: {},
    });
  });

  it("shares terminal open/closed state and height universally across threads", () => {
    const store = useTerminalUiStateStore.getState();
    store.setTerminalOpen(THREAD_REF, true);
    store.setTerminalHeight(THREAD_REF, 360);

    const otherAfterOpen = selectThreadTerminalUiState(
      useTerminalUiStateStore.getState().terminalUiStateByThreadKey,
      OTHER_THREAD_REF,
    );
    expect(otherAfterOpen).toEqual({
      terminalOpen: true,
      terminalHeight: 360,
      terminalIds: [DEFAULT_THREAD_TERMINAL_ID],
      activeTerminalId: DEFAULT_THREAD_TERMINAL_ID,
      terminalGroups: [
        {
          id: `group-${DEFAULT_THREAD_TERMINAL_ID}`,
          terminalIds: [DEFAULT_THREAD_TERMINAL_ID],
        },
      ],
      activeTerminalGroupId: `group-${DEFAULT_THREAD_TERMINAL_ID}`,
    });
    expect(
      selectThreadTerminalUiState(
        useTerminalUiStateStore.getState().terminalUiStateByThreadKey,
        OTHER_THREAD_REF,
      ),
    ).toBe(otherAfterOpen);
    expect(
      useTerminalUiStateStore.getState().terminalUiStateByThreadKey[
        scopedThreadKey(OTHER_THREAD_REF)
      ],
    ).toBeUndefined();

    const mapBeforeClose = useTerminalUiStateStore.getState().terminalUiStateByThreadKey;
    store.setTerminalOpen(OTHER_THREAD_REF, false);
    expect(useTerminalUiStateStore.getState().terminalUiStateByThreadKey).toBe(mapBeforeClose);
    const firstAfterClose = selectThreadTerminalUiState(
      useTerminalUiStateStore.getState().terminalUiStateByThreadKey,
      THREAD_REF,
    );
    expect(firstAfterClose.terminalOpen).toBe(false);
    expect(firstAfterClose.terminalHeight).toBe(360);
  });

  it("closes the universal terminal drawer when closing the projected default terminal on an untouched thread", () => {
    const store = useTerminalUiStateStore.getState();
    store.setTerminalOpen(THREAD_REF, true);

    store.closeTerminal(OTHER_THREAD_REF, DEFAULT_THREAD_TERMINAL_ID);

    const state = useTerminalUiStateStore.getState();
    expect(state.universalTerminalOpen).toBe(false);
    expect(
      selectThreadTerminalUiState(state.terminalUiStateByThreadKey, OTHER_THREAD_REF),
    ).toMatchObject({
      terminalOpen: false,
      terminalIds: [],
      activeTerminalId: "",
    });
    expect(
      selectThreadTerminalUiState(state.terminalUiStateByThreadKey, THREAD_REF).terminalOpen,
    ).toBe(false);
  });

  it("preserves the projected default terminal when opening a new terminal on an untouched thread", () => {
    const store = useTerminalUiStateStore.getState();
    store.setTerminalOpen(THREAD_REF, true);

    store.newTerminal(OTHER_THREAD_REF, "term-2");

    const state = useTerminalUiStateStore.getState();
    expect(selectThreadTerminalUiState(state.terminalUiStateByThreadKey, OTHER_THREAD_REF)).toEqual(
      {
        terminalOpen: true,
        terminalHeight: DEFAULT_THREAD_TERMINAL_HEIGHT,
        terminalIds: [DEFAULT_THREAD_TERMINAL_ID, "term-2"],
        activeTerminalId: "term-2",
        terminalGroups: [
          {
            id: `group-${DEFAULT_THREAD_TERMINAL_ID}`,
            terminalIds: [DEFAULT_THREAD_TERMINAL_ID],
          },
          {
            id: "group-term-2",
            terminalIds: ["term-2"],
          },
        ],
        activeTerminalGroupId: "group-term-2",
      },
    );
  });

  it("closes the universal terminal drawer when a projected default terminal exits on the server while keeping it open on an initial empty snapshot", () => {
    const store = useTerminalUiStateStore.getState();
    store.setTerminalOpen(THREAD_REF, true);

    store.reconcileTerminalIds(OTHER_THREAD_REF, [], "manager-1");
    expect(useTerminalUiStateStore.getState().universalTerminalOpen).toBe(true);
    expect(
      selectThreadTerminalUiState(
        useTerminalUiStateStore.getState().terminalUiStateByThreadKey,
        OTHER_THREAD_REF,
      ).terminalIds,
    ).toEqual([DEFAULT_THREAD_TERMINAL_ID]);
    expect(
      useTerminalUiStateStore.getState().terminalUiStateByThreadKey[
        scopedThreadKey(OTHER_THREAD_REF)
      ],
    ).toBeUndefined();

    store.reconcileTerminalIds(OTHER_THREAD_REF, [DEFAULT_THREAD_TERMINAL_ID], "manager-1");
    expect(useTerminalUiStateStore.getState().universalTerminalOpen).toBe(true);

    store.reconcileTerminalIds(OTHER_THREAD_REF, [], "manager-1");
    const afterExit = useTerminalUiStateStore.getState();
    expect(afterExit.universalTerminalOpen).toBe(false);
    expect(
      selectThreadTerminalUiState(afterExit.terminalUiStateByThreadKey, OTHER_THREAD_REF),
    ).toMatchObject({
      terminalOpen: false,
      terminalIds: [],
      activeTerminalId: "",
    });
  });
  it("resets to default and clears persisted entry when closing the last terminal", () => {
    const store = useTerminalUiStateStore.getState();
    store.newTerminal(THREAD_REF, "terminal-only");
    store.closeTerminal(THREAD_REF, "terminal-only");

    expect(
      useTerminalUiStateStore.getState().terminalUiStateByThreadKey[scopedThreadKey(THREAD_REF)],
    ).toBeUndefined();
    expect(
      selectThreadTerminalUiState(
        useTerminalUiStateStore.getState().terminalUiStateByThreadKey,
        THREAD_REF,
      ).terminalIds,
    ).toEqual([]);
  });

  it("keeps a valid active terminal after closing an active split terminal", () => {
    const store = useTerminalUiStateStore.getState();
    store.splitTerminal(THREAD_REF, "terminal-2");
    store.splitTerminal(THREAD_REF, "terminal-3");
    store.closeTerminal(THREAD_REF, "terminal-3");

    const terminalUiState = selectThreadTerminalUiState(
      useTerminalUiStateStore.getState().terminalUiStateByThreadKey,
      THREAD_REF,
    );
    expect(terminalUiState.activeTerminalId).toBe("terminal-2");
    expect(terminalUiState.terminalIds).toEqual(["terminal-2"]);
    expect(terminalUiState.terminalGroups).toEqual([
      { id: "group-terminal-2", terminalIds: ["terminal-2"] },
    ]);
  });

  it("does not import a closed panel terminal from stale metadata", () => {
    const store = useTerminalUiStateStore.getState();
    store.newTerminal(THREAD_REF, "term-2");
    store.closeTerminal(THREAD_REF, "term-1");

    store.reconcileTerminalIds(THREAD_REF, ["term-1", "term-2"]);

    expect(
      selectThreadTerminalUiState(
        useTerminalUiStateStore.getState().terminalUiStateByThreadKey,
        THREAD_REF,
      ).terminalIds,
    ).toEqual(["term-2"]);

    store.newTerminal(THREAD_REF, "term-1");
    expect(
      selectThreadTerminalUiState(
        useTerminalUiStateStore.getState().terminalUiStateByThreadKey,
        THREAD_REF,
      ).terminalIds,
    ).toEqual(["term-2", "term-1"]);
  });

  it("drops terminals the server stops reporting but keeps ones it has not reported yet", () => {
    const store = useTerminalUiStateStore.getState();
    store.setTerminalOpen(THREAD_REF, true);
    store.newTerminal(THREAD_REF, "term-2");
    store.newTerminal(THREAD_REF, "term-3");
    const terminalIds = () =>
      selectThreadTerminalUiState(
        useTerminalUiStateStore.getState().terminalUiStateByThreadKey,
        THREAD_REF,
      ).terminalIds;

    store.reconcileTerminalIds(THREAD_REF, [DEFAULT_THREAD_TERMINAL_ID, "term-2"]);
    expect(terminalIds()).toEqual([DEFAULT_THREAD_TERMINAL_ID, "term-2", "term-3"]);

    store.reconcileTerminalIds(THREAD_REF, [DEFAULT_THREAD_TERMINAL_ID]);
    expect(terminalIds()).toEqual([DEFAULT_THREAD_TERMINAL_ID, "term-3"]);
  });

  it("preserves a vertical split while the terminals reattach to a restarted server", () => {
    const store = useTerminalUiStateStore.getState();
    const firstSnapshot = "manager-1";
    const restartSnapshot = "manager-2";
    store.setTerminalOpen(THREAD_REF, true);
    store.splitTerminalVertical(THREAD_REF, "split");
    const beforeRestart = layout();

    store.reconcileTerminalIds(THREAD_REF, [DEFAULT_THREAD_TERMINAL_ID, "split"], firstSnapshot);
    store.reconcileTerminalIds(THREAD_REF, [], restartSnapshot);
    expect(layout()).toEqual(beforeRestart);

    store.reconcileTerminalIds(THREAD_REF, [DEFAULT_THREAD_TERMINAL_ID], restartSnapshot);
    store.reconcileTerminalIds(THREAD_REF, [DEFAULT_THREAD_TERMINAL_ID, "split"], restartSnapshot);
    expect(layout()).toEqual(beforeRestart);

    store.reconcileTerminalIds(THREAD_REF, [DEFAULT_THREAD_TERMINAL_ID], restartSnapshot);
    expect(layout().terminalIds).toEqual([DEFAULT_THREAD_TERMINAL_ID]);
  });

  it.each([["unmounts right after the close", false]])(
    "keeps a reopened terminal when the drawer %s",
    (_case, staleReconcile) => {
      const store = useTerminalUiStateStore.getState();
      store.setTerminalOpen(THREAD_REF, true);
      store.reconcileTerminalIds(THREAD_REF, [DEFAULT_THREAD_TERMINAL_ID], "manager-1");
      store.closeTerminal(THREAD_REF, DEFAULT_THREAD_TERMINAL_ID);
      if (staleReconcile) {
        store.reconcileTerminalIds(THREAD_REF, [DEFAULT_THREAD_TERMINAL_ID], "manager-1");
      }
      // The drawer is gone now, so nothing reconciles the server dropping the terminal.
      store.ensureTerminal(THREAD_REF, DEFAULT_THREAD_TERMINAL_ID, { open: true });
      store.reconcileTerminalIds(THREAD_REF, [], "manager-1");

      expect(layout().terminalOpen).toBe(true);
      expect(layout().terminalIds).toEqual([DEFAULT_THREAD_TERMINAL_ID]);
    },
  );

  it("preserves universal open/height and per-thread terminal groups across reload without mirroring into every thread entry", async () => {
    const thirdRef = scopeThreadRef("environment-c" as never, ThreadId.make("thread-3"));
    const store = useTerminalUiStateStore.getState();

    store.setTerminalOpen(THREAD_REF, true);
    store.setTerminalHeight(THREAD_REF, 360);
    store.splitTerminal(THREAD_REF, "term-2");
    store.splitTerminalVertical(OTHER_THREAD_REF, "term-v");
    store.newTerminal(thirdRef, "term-3");
    store.ensureTerminal(THREAD_REF, "term-4", { open: true });
    store.closeTerminal(thirdRef, "term-3");
    store.setTerminalOpen(OTHER_THREAD_REF, true);
    const mapBeforeResize = useTerminalUiStateStore.getState().terminalUiStateByThreadKey;
    store.setTerminalHeight(OTHER_THREAD_REF, 420);
    expect(useTerminalUiStateStore.getState().terminalUiStateByThreadKey).toBe(mapBeforeResize);
    store.closeTerminal(THREAD_REF, "term-4");

    const state = useTerminalUiStateStore.getState();
    expect(state.universalTerminalOpen).toBe(true);
    expect(state.universalTerminalHeight).toBe(420);
    expect(selectThreadTerminalUiState(state.terminalUiStateByThreadKey, THREAD_REF)).toEqual({
      terminalOpen: true,
      terminalHeight: 420,
      terminalIds: [DEFAULT_THREAD_TERMINAL_ID, "term-2"],
      activeTerminalId: "term-2",
      terminalGroups: [
        {
          id: `group-${DEFAULT_THREAD_TERMINAL_ID}`,
          terminalIds: [DEFAULT_THREAD_TERMINAL_ID, "term-2"],
        },
      ],
      activeTerminalGroupId: `group-${DEFAULT_THREAD_TERMINAL_ID}`,
    });
    expect(selectThreadTerminalUiState(state.terminalUiStateByThreadKey, OTHER_THREAD_REF)).toEqual(
      {
        terminalOpen: true,
        terminalHeight: 420,
        terminalIds: [DEFAULT_THREAD_TERMINAL_ID, "term-v"],
        activeTerminalId: "term-v",
        terminalGroups: [
          {
            id: `group-${DEFAULT_THREAD_TERMINAL_ID}`,
            terminalIds: [DEFAULT_THREAD_TERMINAL_ID, "term-v"],
            splitDirection: "vertical",
          },
        ],
        activeTerminalGroupId: `group-${DEFAULT_THREAD_TERMINAL_ID}`,
      },
    );

    const beforeReload = selectThreadTerminalUiState(state.terminalUiStateByThreadKey, THREAD_REF);
    const { name, storage } = useTerminalUiStateStore.persist.getOptions();
    const saved = await storage!.getItem(name!);
    expect(saved).not.toBeNull();
    useTerminalUiStateStore.setState({
      universalTerminalOpen: false,
      universalTerminalHeight: DEFAULT_THREAD_TERMINAL_HEIGHT,
      terminalUiStateByThreadKey: {},
      serverObservationsByThreadKey: {},
      suppressedTerminalIdsByThreadKey: {},
    });
    await storage!.setItem(name!, saved!);
    await useTerminalUiStateStore.persist.rehydrate();
    const reloaded = useTerminalUiStateStore.getState();
    expect(reloaded.universalTerminalOpen).toBe(true);
    expect(reloaded.universalTerminalHeight).toBe(420);
    expect(selectThreadTerminalUiState(reloaded.terminalUiStateByThreadKey, THREAD_REF)).toEqual(
      beforeReload,
    );
    const snap1 = selectThreadTerminalUiState(
      reloaded.terminalUiStateByThreadKey,
      OTHER_THREAD_REF,
    );
    const snap2 = selectThreadTerminalUiState(
      reloaded.terminalUiStateByThreadKey,
      OTHER_THREAD_REF,
    );
    expect(snap1).toBe(snap2);
  });

  it("keeps map and entry identity unchanged across universal open and height changes", () => {
    const store = useTerminalUiStateStore.getState();

    store.setTerminalOpen(THREAD_REF, false);
    store.setTerminalHeight(THREAD_REF, DEFAULT_THREAD_TERMINAL_HEIGHT);
    expect(useTerminalUiStateStore.getState().terminalUiStateByThreadKey).toEqual({});

    store.newTerminal(THREAD_REF, DEFAULT_THREAD_TERMINAL_ID);
    store.newTerminal(OTHER_THREAD_REF, "other-1");
    const mapBefore = useTerminalUiStateStore.getState().terminalUiStateByThreadKey;

    store.setTerminalOpen(THREAD_REF, false);
    expect(useTerminalUiStateStore.getState().terminalUiStateByThreadKey).toBe(mapBefore);

    store.setTerminalHeight(THREAD_REF, 360);
    expect(useTerminalUiStateStore.getState().terminalUiStateByThreadKey).toBe(mapBefore);
  });

  it.each([
    {
      name: "setTerminalOpen",
      setup: () => {
        const store = useTerminalUiStateStore.getState();
        store.newTerminal(OTHER_THREAD_REF, "other-1");
        store.setTerminalOpen(OTHER_THREAD_REF, false);
      },
      act: () => useTerminalUiStateStore.getState().setTerminalOpen(THREAD_REF, true),
    },
    {
      name: "setTerminalHeight",
      setup: () => {
        const store = useTerminalUiStateStore.getState();
        store.newTerminal(THREAD_REF, "term-1");
        store.newTerminal(OTHER_THREAD_REF, "other-1");
      },
      act: () => useTerminalUiStateStore.getState().setTerminalHeight(THREAD_REF, 380),
    },
    {
      name: "splitTerminal",
      setup: () => {
        const store = useTerminalUiStateStore.getState();
        store.newTerminal(THREAD_REF, "term-1");
        store.newTerminal(OTHER_THREAD_REF, "other-1");
        store.setTerminalOpen(THREAD_REF, false);
      },
      act: () => useTerminalUiStateStore.getState().splitTerminal(THREAD_REF, "term-2"),
    },
    {
      name: "splitTerminalVertical",
      setup: () => {
        const store = useTerminalUiStateStore.getState();
        store.newTerminal(THREAD_REF, "term-1");
        store.newTerminal(OTHER_THREAD_REF, "other-1");
        store.setTerminalOpen(THREAD_REF, false);
      },
      act: () => useTerminalUiStateStore.getState().splitTerminalVertical(THREAD_REF, "term-2"),
    },
    {
      name: "newTerminal",
      setup: () => {
        const store = useTerminalUiStateStore.getState();
        store.newTerminal(OTHER_THREAD_REF, "other-1");
        store.setTerminalOpen(OTHER_THREAD_REF, false);
      },
      act: () => useTerminalUiStateStore.getState().newTerminal(THREAD_REF, "term-2"),
    },
    {
      name: "ensureTerminal",
      setup: () => {
        const store = useTerminalUiStateStore.getState();
        store.newTerminal(OTHER_THREAD_REF, "other-1");
        store.setTerminalOpen(OTHER_THREAD_REF, false);
      },
      act: () =>
        useTerminalUiStateStore.getState().ensureTerminal(THREAD_REF, "term-2", { open: true }),
    },
    {
      name: "closeTerminal",
      setup: () => {
        const store = useTerminalUiStateStore.getState();
        store.newTerminal(THREAD_REF, "term-1");
        store.newTerminal(OTHER_THREAD_REF, "other-1");
      },
      act: () => useTerminalUiStateStore.getState().closeTerminal(THREAD_REF, "term-1"),
    },
  ])("notifies subscribers once for $name", ({ setup, act }) => {
    setup();
    let notifications = 0;
    const unsubscribe = useTerminalUiStateStore.subscribe(() => {
      notifications += 1;
    });
    try {
      act();
    } finally {
      unsubscribe();
    }
    expect(notifications).toBe(1);
  });
});
