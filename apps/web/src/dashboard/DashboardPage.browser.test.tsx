import "~/index.css";
import { minuteTick, secondTick } from "@t3tools/client-runtime/clock";
import { EnvironmentId, ProjectId, type ProviderDriverKind, ThreadId } from "@t3tools/contracts";
import type { ComponentProps } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { DraftId, useComposerDraftStore } from "../composerDraftStore";
import { render } from "../../test/render";
import type { DashboardCardItem, DashboardModelResult } from "./dashboardModel";
import * as prefs from "./dashboardPreferences";
import {
  clampDashboardCardWidth,
  DEFAULT_DASHBOARD_CARD_WIDTH,
  MAX_DASHBOARD_CARD_WIDTH,
  MIN_DASHBOARD_CARD_WIDTH,
} from "./dashboardPreferences";
import { ALL_PROJECTS_KEY, ProjectRail } from "./ProjectRail";
import { ThreadGrid } from "./ThreadGrid";

let mockedDashboardModel: DashboardModelResult | null = null;

vi.mock("./useDashboardModel", () => ({
  useDashboardModel: () => {
    if (!mockedDashboardModel)
      throw new Error("setupDashboardPage must be called before rendering");
    return mockedDashboardModel;
  },
}));

vi.mock("./DashboardChatPreview", () => ({
  DashboardChatPreview: (props: Record<string, unknown>) => (
    <div
      data-testid="mock-chat-preview"
      data-chat-view-key={String(props.chatViewKey ?? "")}
      className="flex flex-1 min-w-0 min-h-0"
    />
  ),
}));

vi.mock("../hooks/useHandleNewThread", () => ({
  useNewThreadHandler: () => vi.fn(),
}));

const mockedThreadActions = {
  pinThread: vi.fn(),
  unpinThread: vi.fn(),
  settleThread: vi.fn(),
  unsettleThread: vi.fn(),
  dismissThreadNeedsReply: vi.fn(),
  flagThreadNeedsReply: vi.fn(),
  deleteThread: vi.fn(),
};

const mockedConfirmPinnedThreadsSettle = vi.fn<
  (titles: ReadonlyArray<string | null>) => Promise<{ _tag: "Success"; value: boolean }>
>(async () => ({ _tag: "Success", value: true }));

vi.mock("../hooks/useThreadActions", () => ({
  useThreadActions: () => mockedThreadActions,
  confirmPinnedThreadsSettle: (titles: ReadonlyArray<string | null>) =>
    mockedConfirmPinnedThreadsSettle(titles),
}));

vi.mock("../hooks/useSettings", () => ({
  useClientSettings: () => false,
}));

import { DashboardPage } from "./DashboardPage";

const ENV = EnvironmentId.make("env-local");
const makeCard = (
  id = "env-local:thread-1",
  overrides: Partial<DashboardCardItem> = {},
): DashboardCardItem => ({
  id,
  environmentId: ENV,
  threadId: ThreadId.make(id.split(":")[1] ?? id),
  projectKey: "env-local:proj-1",
  projectTitle: "t3code-fork",
  projectMonogram: "TF",
  title: "Refactor OAuth callback flow",
  bucket: "needs_reply",
  statusLabel: "Needs reply",
  canDismiss: true,
  pinned: false,
  settled: false,
  latestVisibleMessageId: "msg-1",
  providerDriverKind: "claudeAgent" as ProviderDriverKind,
  providerDisplayName: "Claude",
  modelName: "Sonnet",
  branch: "feat/oauth",
  preview: "Which callback path should I keep?",
  workingStartedAt: null,
  lastActiveAt: "2026-11-25T11:30:00.000Z",
  updatedAt: "2026-11-25T11:30:00.000Z",
  ...overrides,
});

const baseGrid = (overrides: Partial<ComponentProps<typeof ThreadGrid>>) => (
  <ThreadGrid
    threads={[]}
    showProjectBadge
    selectedThreadId={null}
    busyById={{}}
    onSelect={vi.fn()}
    onOpenFull={vi.fn()}
    onTogglePin={vi.fn()}
    onToggleSettle={vi.fn()}
    onDismiss={vi.fn()}
    onFlag={vi.fn()}
    {...overrides}
  />
);
const renderGrid = (overrides: Partial<ComponentProps<typeof ThreadGrid>>, width?: string) =>
  render(width ? <div style={{ width }}>{baseGrid(overrides)}</div> : baseGrid(overrides), {
    router: false,
  });

describe("Dashboard UI components", () => {
  it("supports roving tabIndex, keyboard navigation, preview select, and full-view open", async () => {
    const [onSelectProject, onSelect, onOpenFull] = [vi.fn(), vi.fn(), vi.fn()];
    const counts = { needsReply: 1, done: 1, working: 0, inactive: 0, total: 2 };
    const cards = [
      makeCard("env-local:thread-1", { title: "First card" }),
      makeCard("env-local:thread-2", {
        title: "Second card",
        bucket: "done",
        statusLabel: "Done",
        canDismiss: false,
      }),
    ];
    const projects = [
      {
        key: "env-local:proj-1",
        environmentId: ENV,
        id: ProjectId.make("proj-1"),
        title: "t3code-fork",
        monogram: "TF",
        pinned: false,
        counts,
      },
    ];

    await using screen = await render(
      <div>
        <ProjectRail
          projects={projects}
          allCounts={counts}
          selectedProjectKey={ALL_PROJECTS_KEY}
          onSelectProject={onSelectProject}
          renderChrome={false}
        />
        {baseGrid({ threads: cards, selectedThreadId: cards[1]!.id, onSelect, onOpenFull })}
      </div>,
      { router: false },
    );

    await userEvent.click(screen.getByRole("option", { name: /All projects/ }));
    await userEvent.keyboard("{ArrowDown}");
    expect(onSelectProject).toHaveBeenCalledWith("env-local:proj-1");

    const [first, second] = [0, 1].map((i) => screen.getByRole("article").nth(i));
    await userEvent.click(first!);
    expect(onSelect).toHaveBeenCalledWith(cards[0]);
    (first!.element() as HTMLElement).focus();
    await userEvent.keyboard("{ArrowRight}");
    await expect.element(second!).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    expect(onOpenFull).toHaveBeenCalledWith(cards[1]);
  });

  it("supports Ctrl+Click multi-selection on cards for batch settle", async () => {
    const [onSelect, onToggleMultiSelect] = [vi.fn(), vi.fn()];
    const cards = [
      makeCard("env-local:thread-1", { title: "First card" }),
      makeCard("env-local:thread-2", { title: "Second card" }),
    ];
    await using screen = await renderGrid({
      threads: cards,
      multiSelectedIds: new Set([cards[0]!.id]),
      onSelect,
      onToggleMultiSelect,
    });
    const [first, second] = [0, 1].map((i) => screen.getByRole("article").nth(i));
    await expect.element(first!).toHaveAttribute("data-multi-selected", "true");
    await expect.element(second!).toHaveAttribute("data-dashboard-card-id", "env-local:thread-2");
    second!
      .element()
      .dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey: true }));
    expect(onToggleMultiSelect).toHaveBeenCalledWith(cards[1]);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("triggers onDelete from a card action button without selecting the card", async () => {
    const [onSelect, onDelete] = [vi.fn(), vi.fn()];
    const card = makeCard("env-local:thread-del", { title: "Delete me" });
    await using screen = await renderGrid({ threads: [card], onSelect, onDelete });
    await userEvent.hover(screen.getByRole("article"));
    await userEvent.click(screen.getByRole("button", { name: "Delete thread" }));
    expect(onDelete).toHaveBeenCalledWith(card);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("clamps independent dashboard card widths to valid stepped bounds", () => {
    expect([100, 900, NaN, 251].map(clampDashboardCardWidth)).toEqual([
      MIN_DASHBOARD_CARD_WIDTH,
      MAX_DASHBOARD_CARD_WIDTH,
      DEFAULT_DASHBOARD_CARD_WIDTH,
      260,
    ]);
  });

  it("renders type badge, goal progress, context fill warning, provider color, and non-overlapping footer actions", async () => {
    const cards = [
      makeCard("env-local:thread-plan", {
        title: "Plan card",
        typeBadge: { kind: "plan", label: "Plan" },
        contextFill: { label: "142k/200k", percentage: 71, warning: false },
      }),
      makeCard("env-local:thread-warn", {
        title: "High context card",
        bucket: "done",
        statusLabel: "Done",
        canDismiss: false,
        providerDriverKind: "codex" as ProviderDriverKind,
        providerDisplayName: "Codex",
        modelName: "GPT-5.4",
        branch: "custom/main",
        contextFill: { label: "215k/272k", percentage: 79, warning: true },
      }),
      makeCard("env-local:thread-goal", {
        title: "Goal card",
        bucket: "working",
        statusLabel: "Working",
        canDismiss: false,
        providerDriverKind: "antigravity" as ProviderDriverKind,
        providerDisplayName: "Antigravity",
        modelName: "4 Neon",
        typeBadge: { kind: "goal", label: "Goal" },
        goalProgress: { status: "active", summary: "Pursuing goal · 45k / 200k tokens · 2 checks" },
      }),
      makeCard("env-local:thread-plain", {
        title: "Plain card",
        bucket: "inactive",
        statusLabel: "Inactive",
        canDismiss: false,
        branch: null,
        typeBadge: null,
        goalProgress: null,
        contextFill: null,
      }),
    ];

    await using screen = await renderGrid({ threads: cards, onDelete: vi.fn() }, "220px");
    const [plan, warn, goal, plain] = [0, 1, 2, 3].map((i) => screen.getByRole("article").nth(i));
    await expect.element(plan!.getByText("Plan")).toBeVisible();
    await expect.element(plan!.getByText("142k/200k")).toBeVisible();
    await expect.element(warn!.getByText("215k/272k")).toBeVisible();
    const warnFill = warn!.element().querySelector("[data-context-warning='true']") as HTMLElement;
    expect(warnFill).not.toBeNull();
    expect(getComputedStyle(warnFill).color).not.toMatch(/rgb\(234,\s*179,\s*8\)/);
    expect(getComputedStyle(warnFill).backgroundColor).not.toContain("234, 179, 8");
    await expect.element(goal!.getByText("Goal")).toBeVisible();
    await expect
      .element(goal!.getByText("Pursuing goal · 45k / 200k tokens · 2 checks"))
      .toBeVisible();
    for (const a of ["data-card-type-badge", "data-card-goal-progress", "data-card-context-fill"])
      expect(plain!.element().querySelector(`[${a}]`)).toBeNull();

    const colors = [plan, goal].map(
      (c) =>
        (c!.element().querySelector("[data-provider-color]") as HTMLElement)?.dataset.providerColor,
    );
    expect(colors.every(Boolean) && new Set(colors).size === 2).toBe(true);
    expect(
      (warn!.element().querySelector("[data-provider-color]") as HTMLElement)?.dataset
        .providerColor,
    ).toBeUndefined();
    const modelWrap = goal!.element().querySelector("[data-card-model]") as HTMLElement;
    expect([
      getComputedStyle(modelWrap).backgroundColor,
      getComputedStyle(modelWrap).borderTopWidth,
    ]).toEqual(["rgba(0, 0, 0, 0)", "0px"]);

    await userEvent.hover(warn!);
    const meta = warn!.element().querySelector("[data-card-footer-meta]") as HTMLElement;
    const actionsRow = warn!.element().querySelector("[data-card-footer-actions]") as HTMLElement;
    await expect.poll(() => Number.parseFloat(getComputedStyle(meta).opacity)).toBe(0);
    await expect.poll(() => Number.parseFloat(getComputedStyle(actionsRow).opacity)).toBe(1);

    const cardRect = warn!.element().getBoundingClientRect();
    const buttons = [...actionsRow.querySelectorAll("button")];
    expect(buttons.length).toBeGreaterThanOrEqual(3);
    for (const b of buttons) {
      const r = b.getBoundingClientRect();
      expect(r.left).toBeGreaterThanOrEqual(cardRect.left - 1);
      expect(r.right).toBeLessThanOrEqual(cardRect.right + 1);
    }
  });
});

function setupDashboardPage(options?: {
  previewWidthPct?: number;
  cardCount?: number;
  resetStorage?: boolean;
}) {
  if (options?.resetStorage !== false) {
    window.localStorage.clear();
    prefs.__resetDashboardPreviewMemoryForTests();
  }
  for (const action of Object.values(mockedThreadActions)) {
    action.mockReset();
  }
  mockedConfirmPinnedThreadsSettle.mockReset().mockResolvedValue({ _tag: "Success", value: true });
  const cardCount = options?.cardCount ?? 4;
  const cards = Array.from({ length: cardCount }, (_, i) =>
    makeCard(`env-local:thread-${i + 1}`, {
      title: `Card ${i + 1}`,
      bucket: i === 0 ? "needs_reply" : "done",
      statusLabel: i === 0 ? "Needs reply" : "Done",
      canDismiss: i === 0,
    }),
  );
  const counts = {
    needsReply: 1,
    done: Math.max(0, cardCount - 1),
    working: 0,
    inactive: 0,
    total: cardCount,
  };
  const project = {
    key: "env-local:proj-1",
    environmentId: ENV,
    id: ProjectId.make("proj-1"),
    title: "t3code-fork",
    monogram: "TF",
    pinned: false,
    counts,
  };
  mockedDashboardModel = {
    projects: [project],
    railProjects: [project],
    allCounts: counts,
    activeThreads: cards,
    settledThreads: [],
    activeThreadsByProjectKey: new Map([["env-local:proj-1", cards]]),
    settledThreadsByProjectKey: new Map([["env-local:proj-1", []]]),
  };
  prefs.setDashboardSelectedProjectKey(ALL_PROJECTS_KEY);
  prefs.setDashboardCardWidth(DEFAULT_DASHBOARD_CARD_WIDTH);
  prefs.setDashboardBoardCollapsed(false);
  if (options?.previewWidthPct !== undefined) {
    prefs.setDashboardPreviewWidthPct(options.previewWidthPct);
  }
  prefs.setDashboardPreviewThreadId(cards[0]!.id);
  return cards;
}

function getSplitElements(screen: Awaited<ReturnType<typeof render>>) {
  const separator = screen
    .getByRole("separator", { name: "Resize chat preview" })
    .element() as HTMLElement;
  const body = separator.parentElement as HTMLElement;
  const panel = body.firstElementChild as HTMLElement;
  const previewSlot = separator.nextElementSibling as HTMLElement;
  return { separator, body, panel, previewSlot };
}

function beginSplitterDrag(separator: HTMLElement, clientX: number) {
  separator.dispatchEvent(
    new PointerEvent("pointerdown", {
      bubbles: true,
      cancelable: true,
      button: 0,
      pointerId: 1,
      clientX,
    }),
  );
}

function movePointer(clientX: number) {
  window.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX }));
}

function endPointer(type: "pointerup" | "pointercancel" = "pointerup") {
  window.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1 }));
}

describe("DashboardPage splitter drag", () => {
  it("tracks panel and preview widths across clamp limits, drag end, resize, and remount", async () => {
    await page.viewport(1200, 720);
    setupDashboardPage({ previewWidthPct: 46 });

    const container = document.createElement("div");
    container.style.width = "1200px";
    container.style.height = "720px";
    await using screen = await render(<DashboardPage />, { container });

    const { separator, body, panel, previewSlot } = getSplitElements(screen);
    const firstCard = screen.getByRole("article").first().element() as HTMLElement;
    const cardPreviewVarBefore =
      getComputedStyle(firstCard).getPropertyValue("--dash-preview-width");
    using _capture = vi.spyOn(separator, "setPointerCapture").mockImplementation(() => undefined);
    const bodyRect = body.getBoundingClientRect();
    expect(Math.round(bodyRect.width)).toBe(1200);

    beginSplitterDrag(separator, bodyRect.left + Math.round(panel.getBoundingClientRect().width));

    // Mid-range unclamped position (50% preview -> 600px board, 599px preview)
    movePointer(bodyRect.left + 600);
    await expect.poll(() => Math.round(panel.getBoundingClientRect().width)).toBe(600);
    expect(Math.round(previewSlot.getBoundingClientRect().width)).toBe(599);
    expect(getComputedStyle(firstCard).getPropertyValue("--dash-preview-width")).toBe(
      cardPreviewVarBefore,
    );

    // Lower preview clamp (380px minimum preview -> 820px board, 379px preview)
    movePointer(bodyRect.left + 1000);
    await expect.poll(() => Math.round(panel.getBoundingClientRect().width)).toBe(820);
    expect(Math.round(previewSlot.getBoundingClientRect().width)).toBe(379);
    expect(getComputedStyle(firstCard).getPropertyValue("--dash-preview-width")).toBe(
      cardPreviewVarBefore,
    );

    // Upper preview clamp at 1200px (220px minimum board -> 220px board, 979px preview)
    movePointer(bodyRect.left + 160);
    await expect.poll(() => Math.round(panel.getBoundingClientRect().width)).toBe(220);
    expect(Math.round(previewSlot.getBoundingClientRect().width)).toBe(979);

    // Drag to 55% preview (540px board, 659px preview) and release
    movePointer(bodyRect.left + 540);
    await expect.poll(() => Math.round(panel.getBoundingClientRect().width)).toBe(540);
    endPointer("pointerup");

    await expect.poll(() => body.dataset.resizing).toBeUndefined();
    expect(Math.round(panel.getBoundingClientRect().width)).toBe(540);
    expect(Math.round(previewSlot.getBoundingClientRect().width)).toBe(659);
    expect(panel.style.width).toBe("");

    // Resizing the container after drag uses the saved percent via CSS
    container.style.width = "1000px";
    await expect.poll(() => Math.round(panel.getBoundingClientRect().width)).toBe(450);
    expect(Math.round(previewSlot.getBoundingClientRect().width)).toBe(549);

    // On a wider container, dragging left hits the 82% preview cap before the 220px board floor
    await page.viewport(1400, 720);
    container.style.width = "1400px";
    await expect.poll(() => Math.round(body.getBoundingClientRect().width)).toBe(1400);
    const wideRect = body.getBoundingClientRect();
    beginSplitterDrag(separator, wideRect.left + Math.round(panel.getBoundingClientRect().width));
    movePointer(wideRect.left + 160);
    await expect.poll(() => Math.round(panel.getBoundingClientRect().width)).toBe(252);
    expect(Math.round(previewSlot.getBoundingClientRect().width)).toBe(1147);
    movePointer(wideRect.left + 630);
    await expect.poll(() => Math.round(panel.getBoundingClientRect().width)).toBe(630);
    endPointer("pointerup");
    await expect.poll(() => body.dataset.resizing).toBeUndefined();
    expect(panel.style.width).toBe("");

    // Remounting keeps the saved percent width (55% preview -> 450px board at 1000px)
    await screen.unmount();
    setupDashboardPage({ resetStorage: false });
    const reloadContainer = document.createElement("div");
    reloadContainer.style.width = "1000px";
    reloadContainer.style.height = "720px";
    await using reloaded = await render(<DashboardPage />, { container: reloadContainer });
    const reloadedSplit = getSplitElements(reloaded);
    expect(Math.round(reloadedSplit.panel.getBoundingClientRect().width)).toBe(450);
    expect(Math.round(reloadedSplit.previewSlot.getBoundingClientRect().width)).toBe(549);
    expect(reloadedSplit.panel.style.width).toBe("");
  });

  it("handles collapse during drag, drag back, end while collapsed, pointercancel, and Escape", async () => {
    await page.viewport(1200, 720);
    setupDashboardPage({ previewWidthPct: 45 });

    const container = document.createElement("div");
    container.style.width = "1200px";
    container.style.height = "720px";
    await using screen = await render(<DashboardPage />, { container });

    const initial = getSplitElements(screen);
    const { body, panel } = initial;
    using _capture = vi
      .spyOn(initial.separator, "setPointerCapture")
      .mockImplementation(() => undefined);
    const bodyRect = body.getBoundingClientRect();

    beginSplitterDrag(
      initial.separator,
      bodyRect.left + Math.round(panel.getBoundingClientRect().width),
    );
    movePointer(bodyRect.left + 600);
    await expect.poll(() => Math.round(panel.getBoundingClientRect().width)).toBe(600);

    // Drag past collapse threshold (< 120px)
    movePointer(bodyRect.left + 80);
    await expect.element(screen.getByRole("button", { name: "Show board" })).toBeVisible();
    await expect.poll(() => Math.round(panel.getBoundingClientRect().width)).toBe(36);
    expect(Math.round(initial.previewSlot.getBoundingClientRect().width)).toBe(1164);

    // Drag back above threshold
    movePointer(bodyRect.left + 480);
    await expect
      .element(screen.getByRole("separator", { name: "Resize chat preview" }))
      .toBeVisible();
    await expect.poll(() => Math.round(panel.getBoundingClientRect().width)).toBe(480);

    // Collapse again and release while collapsed
    movePointer(bodyRect.left + 80);
    await expect.element(screen.getByRole("button", { name: "Show board" })).toBeVisible();
    await expect.poll(() => Math.round(panel.getBoundingClientRect().width)).toBe(36);
    endPointer("pointerup");

    await expect.poll(() => body.dataset.resizing).toBeUndefined();
    expect(Math.round(panel.getBoundingClientRect().width)).toBe(36);
    expect(panel.style.width).toBe("");

    // Clicking the collapsed rail expands cleanly without overwriting the saved 45% preference
    expect(window.localStorage.getItem("t3code:dashboard-preview-width-pct:v1")).toBe("45");
    await userEvent.click(screen.getByRole("button", { name: "Show board" }));
    await expect
      .element(screen.getByRole("separator", { name: "Resize chat preview" }))
      .toBeVisible();
    await expect.poll(() => Math.round(panel.getBoundingClientRect().width)).toBe(480);
    expect(panel.style.width).toBe("");

    // Drag and cancel with pointercancel leaves no inline width
    const sepAfterExpand = screen
      .getByRole("separator", { name: "Resize chat preview" })
      .element() as HTMLElement;
    using _capture2 = vi
      .spyOn(sepAfterExpand, "setPointerCapture")
      .mockImplementation(() => undefined);
    beginSplitterDrag(sepAfterExpand, bodyRect.left + 480);
    movePointer(bodyRect.left + 500);
    await expect.poll(() => Math.round(panel.getBoundingClientRect().width)).toBe(500);
    endPointer("pointercancel");
    await expect.poll(() => body.dataset.resizing).toBeUndefined();
    expect(panel.style.width).toBe("");

    // Drag and press Escape to close preview restores full board width without leftover inline width
    beginSplitterDrag(sepAfterExpand, bodyRect.left + 500);
    movePointer(bodyRect.left + 560);
    await expect.poll(() => Math.round(panel.getBoundingClientRect().width)).toBe(560);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await expect.poll(() => Math.round(panel.getBoundingClientRect().width)).toBe(1200);
    endPointer("pointerup");
    expect(panel.style.width).toBe("");
  });
});

describe("DashboardPage card actions", () => {
  it("marks a card busy while a card action runs and clears it when the action settles", async () => {
    await page.viewport(1200, 720);
    setupDashboardPage({ cardCount: 2 });

    let finishFirst!: () => void;
    let failSecond!: (reason?: unknown) => void;
    mockedThreadActions.settleThread
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            finishFirst = resolve;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<void>((_, reject) => {
            failSecond = reject;
          }),
      );

    const container = document.createElement("div");
    container.style.width = "1200px";
    container.style.height = "720px";
    await using screen = await render(<DashboardPage />, { container });

    const firstCard = screen.getByRole("article").nth(0);
    const secondCard = screen.getByRole("article").nth(1);
    const firstSettle = firstCard.getByRole("button", { name: "Settle" });
    const secondSettle = secondCard.getByRole("button", { name: "Settle" });

    await userEvent.hover(firstCard);
    await userEvent.click(firstSettle);
    expect(mockedThreadActions.settleThread).toHaveBeenCalledTimes(1);
    await expect.element(firstSettle).toBeDisabled();

    await userEvent.hover(secondCard);
    await expect.element(secondSettle).toBeEnabled();

    await userEvent.hover(firstCard);
    await expect.element(firstSettle).toBeDisabled();
    finishFirst();
    await expect.element(firstSettle).toBeEnabled();

    await userEvent.click(firstSettle);
    expect(mockedThreadActions.settleThread).toHaveBeenCalledTimes(2);
    await expect.element(firstSettle).toBeDisabled();

    failSecond(new Error("settle failed"));
    await expect.element(firstSettle).toBeEnabled();
  });

  it("reuses the preview and board DOM across card switch, collapse/expand, and preview close without stuck exit animations", async () => {
    await page.viewport(1200, 720);
    setupDashboardPage({ cardCount: 3 });

    const container = document.createElement("div");
    container.style.width = "1200px";
    container.style.height = "720px";
    await using screen = await render(<DashboardPage />, { container });

    const gridBefore = container.querySelector("[data-dashboard-grid]")!;
    const boardContent = gridBefore.closest("[data-dashboard-grid]")!.parentElement!
      .parentElement as HTMLElement;
    const previewBefore = screen.getByTestId("mock-chat-preview").element();
    expect(previewBefore.getAttribute("data-chat-view-key")).toBe("");

    // Switching to another server card keeps the same preview host & empty chatViewKey
    await userEvent.click(screen.getByRole("article").nth(1));
    const previewAfterSwitch = screen.getByTestId("mock-chat-preview").element();
    expect(previewAfterSwitch).toBe(previewBefore);
    expect(previewAfterSwitch.getAttribute("data-chat-view-key")).toBe("");

    // Collapsing hides the persistent board node
    await userEvent.click(screen.getByRole("button", { name: "Collapse board" }));
    await expect.element(screen.getByRole("button", { name: "Show board" })).toBeVisible();
    await expect.poll(() => boardContent.hidden).toBe(true);
    expect(container.querySelectorAll("[data-dashboard-grid]").length).toBe(1);

    // Expanding via "Show board" restores full visibility
    await userEvent.click(screen.getByRole("button", { name: "Show board" }));
    await expect
      .element(screen.getByRole("separator", { name: "Resize chat preview" }))
      .toBeVisible();
    expect(boardContent.hidden).toBe(false);
    expect(Number.parseFloat(getComputedStyle(boardContent).opacity)).toBe(1);
    expect(getComputedStyle(boardContent).transform).toBe("none");
    await expect.element(screen.getByRole("article").first()).toBeVisible();
    expect(container.querySelector("[data-dashboard-grid]")).toBe(gridBefore);

    // Collapsing again and closing the preview also restores the board to full visibility
    await userEvent.click(screen.getByRole("button", { name: "Collapse board" }));
    await expect.poll(() => boardContent.hidden).toBe(true);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await expect.poll(() => boardContent.hidden).toBe(false);
    expect(Number.parseFloat(getComputedStyle(boardContent).opacity)).toBe(1);
    expect(getComputedStyle(boardContent).transform).toBe("none");
    await expect.element(screen.getByRole("article").first()).toBeVisible();
  });

  it("pauses live card timer subscriptions while the board is collapsed and resumes on expand", async () => {
    await page.viewport(1200, 720);
    setupDashboardPage({ cardCount: 2 });
    const workingCard = makeCard("env-local:thread-working", {
      title: "Working card",
      bucket: "working",
      statusLabel: "Working",
      canDismiss: false,
      workingStartedAt: "2026-11-25T11:30:00.000Z",
    });
    const inactiveCard = makeCard("env-local:thread-inactive", {
      title: "Inactive card",
      bucket: "inactive",
      statusLabel: "Inactive",
      canDismiss: false,
    });
    const cards = [workingCard, inactiveCard];
    mockedDashboardModel = {
      ...mockedDashboardModel!,
      activeThreads: cards,
      activeThreadsByProjectKey: new Map([["env-local:proj-1", cards]]),
    };
    prefs.setDashboardPreviewThreadId(workingCard.id);

    let activeSecondSubs = 0;
    let activeMinuteSubs = 0;
    const origSecondSub = secondTick.subscribe;
    const origMinuteSub = minuteTick.subscribe;
    using _secSpy = vi.spyOn(secondTick, "subscribe").mockImplementation((listener) => {
      activeSecondSubs += 1;
      const unsub = origSecondSub(listener);
      return () => {
        activeSecondSubs -= 1;
        unsub();
      };
    });
    using _minSpy = vi.spyOn(minuteTick, "subscribe").mockImplementation((listener) => {
      activeMinuteSubs += 1;
      const unsub = origMinuteSub(listener);
      return () => {
        activeMinuteSubs -= 1;
        unsub();
      };
    });

    const container = document.createElement("div");
    container.style.width = "1200px";
    container.style.height = "720px";
    await using screen = await render(<DashboardPage />, { container });

    await expect.poll(() => activeSecondSubs).toBe(1);
    await expect.poll(() => activeMinuteSubs).toBe(1);

    await userEvent.click(screen.getByRole("button", { name: "Collapse board" }));
    await expect.poll(() => activeSecondSubs).toBe(0);
    await expect.poll(() => activeMinuteSubs).toBe(0);

    await userEvent.click(screen.getByRole("button", { name: "Show board" }));
    await expect.poll(() => activeSecondSubs).toBe(1);
    await expect.poll(() => activeMinuteSubs).toBe(1);
  });

  it("keeps the preview animation key stable across draft-to-server handoff", async () => {
    await page.viewport(1200, 720);
    const cards = setupDashboardPage({ cardCount: 2 });
    const draftId = DraftId.make("draft-handoff-1");
    const promotedThreadId = cards[0]!.threadId;
    const prevDraftState = useComposerDraftStore.getState();

    useComposerDraftStore.setState({
      draftThreadsByThreadKey: {
        ...prevDraftState.draftThreadsByThreadKey,
        [draftId]: {
          environmentId: ENV,
          projectId: ProjectId.make("proj-1"),
          logicalProjectKey: "env-local:proj-1",
          threadId: ThreadId.make("draft-thread-1"),
          createdAt: "2026-11-25T11:30:00.000Z",
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: null,
          worktreePath: null,
          envMode: "local",
          startFromOrigin: false,
        },
      },
    });
    prefs.setDashboardPreviewDraftId(draftId);

    const container = document.createElement("div");
    container.style.width = "1200px";
    container.style.height = "720px";
    try {
      await using screen = await render(<DashboardPage />, { container });
      const previewEl = screen.getByTestId("mock-chat-preview").element();
      expect(previewEl.getAttribute("data-chat-view-key")).toBe(draftId);

      // Promote draft to live server thread: draft session clears and redirect points at card 0
      useComposerDraftStore.setState((state) => {
        const nextDrafts = { ...state.draftThreadsByThreadKey };
        delete nextDrafts[draftId];
        return {
          draftThreadsByThreadKey: nextDrafts,
          promotedDraftRedirects: {
            ...state.promotedDraftRedirects,
            [draftId]: { environmentId: ENV, threadId: promotedThreadId },
          },
        };
      });

      await expect
        .poll(() => prefs.getDashboardPreviewTarget())
        .toEqual({ kind: "server", threadKey: cards[0]!.id });
      expect(screen.getByTestId("mock-chat-preview").element()).toBe(previewEl);
      expect(previewEl.getAttribute("data-chat-view-key")).toBe(draftId);

      // Switching to a different server card clears the handoff key
      await userEvent.click(screen.getByRole("article").nth(1));
      await expect
        .poll(() =>
          screen.getByTestId("mock-chat-preview").element().getAttribute("data-chat-view-key"),
        )
        .toBe("");
    } finally {
      useComposerDraftStore.setState({
        draftThreadsByThreadKey: prevDraftState.draftThreadsByThreadKey,
        promotedDraftRedirects: prevDraftState.promotedDraftRedirects,
      });
    }
  });

  it("confirms once before batch settling selected cards that include pinned threads", async () => {
    await page.viewport(1200, 720);
    setupDashboardPage({ cardCount: 2 });
    const pinnedCard = makeCard("env-local:thread-1", {
      title: "Pinned card",
      pinned: true,
    });
    const plainCard = makeCard("env-local:thread-2", {
      title: "Plain card",
      bucket: "done",
      statusLabel: "Done",
      canDismiss: false,
    });
    const cards = [pinnedCard, plainCard];
    mockedDashboardModel = {
      ...mockedDashboardModel!,
      activeThreads: cards,
      activeThreadsByProjectKey: new Map([["env-local:proj-1", cards]]),
    };
    prefs.setDashboardPreviewThreadId(null);

    const container = document.createElement("div");
    container.style.width = "1200px";
    container.style.height = "720px";
    await using screen = await render(<DashboardPage />, { container });

    const first = screen.getByRole("article").nth(0).element();
    const second = screen.getByRole("article").nth(1).element();
    first.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey: true }),
    );
    second.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey: true }),
    );
    const batchBar = screen.getByRole("toolbar", { name: "Batch thread actions" });
    await expect.element(batchBar).toBeVisible();

    mockedConfirmPinnedThreadsSettle.mockResolvedValueOnce({ _tag: "Success", value: false });
    await userEvent.click(batchBar.getByRole("button", { name: "Settle" }));
    await expect.poll(() => mockedConfirmPinnedThreadsSettle.mock.calls.length).toBe(1);
    expect(mockedConfirmPinnedThreadsSettle).toHaveBeenCalledWith(["Pinned card"]);
    expect(mockedThreadActions.settleThread).not.toHaveBeenCalled();
    await expect.element(batchBar).toBeVisible();

    mockedConfirmPinnedThreadsSettle.mockResolvedValueOnce({ _tag: "Success", value: true });
    await userEvent.click(batchBar.getByRole("button", { name: "Settle" }));
    await expect.poll(() => mockedThreadActions.settleThread.mock.calls.length).toBe(2);
    expect(mockedThreadActions.settleThread).toHaveBeenCalledWith(
      expect.objectContaining({ threadId: pinnedCard.threadId }),
      { skipPinnedConfirmation: true },
    );
  });

  it("persists show settled, open split preview, and collapsed board across remount", async () => {
    await page.viewport(1200, 720);
    const activeCards = setupDashboardPage({ cardCount: 2 });
    const settledCard = makeCard("env-local:thread-settled", {
      title: "Settled thread",
      bucket: "done",
      statusLabel: "Done",
      canDismiss: false,
      settled: true,
    });
    mockedDashboardModel = {
      ...mockedDashboardModel!,
      settledThreads: [settledCard],
      settledThreadsByProjectKey: new Map([["env-local:proj-1", [settledCard]]]),
    };
    prefs.setDashboardPreviewThreadId(null);

    const container = document.createElement("div");
    container.style.width = "1200px";
    container.style.height = "720px";
    await using firstMount = await render(<DashboardPage />, { container });

    const settledBtn = firstMount.getByRole("button", { name: "Settled (1)" });
    await expect.element(settledBtn).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(settledBtn);
    await expect.element(settledBtn).toHaveAttribute("aria-pressed", "true");
    await expect.element(firstMount.getByText("Settled thread")).toBeVisible();

    await userEvent.click(firstMount.getByRole("article").nth(1));
    await expect.element(firstMount.getByTestId("mock-chat-preview")).toBeVisible();
    await userEvent.click(firstMount.getByRole("button", { name: "Collapse board" }));
    await expect.element(firstMount.getByRole("button", { name: "Show board" })).toBeVisible();

    await firstMount.unmount();

    // Verify preview was persisted to localStorage and clear in-memory cache so remount truly restores from storage.
    expect(window.localStorage.getItem("t3code:dashboard-preview-thread:v1")).toBe(
      activeCards[1]!.id,
    );
    prefs.__resetDashboardPreviewMemoryForTests();

    const reloadContainer = document.createElement("div");
    reloadContainer.style.width = "1200px";
    reloadContainer.style.height = "720px";
    await using reloaded = await render(<DashboardPage />, { container: reloadContainer });

    expect(prefs.getDashboardPreviewThreadId()).toBe(activeCards[1]!.id);
    await expect.element(reloaded.getByTestId("mock-chat-preview")).toBeVisible();
    await expect.element(reloaded.getByRole("button", { name: "Show board" })).toBeVisible();

    await userEvent.click(reloaded.getByRole("button", { name: "Show board" }));
    const reloadedSettledBtn = reloaded.getByRole("button", { name: "Settled (1)" });
    await expect.element(reloadedSettledBtn).toHaveAttribute("aria-pressed", "true");
    await expect.element(reloaded.getByText("Settled thread")).toBeVisible();
  });

  it("keeps the card size slider steady across default and restores focus on reset", async () => {
    await page.viewport(1200, 720);
    setupDashboardPage({ cardCount: 2 });
    prefs.setDashboardPreviewThreadId(null);
    prefs.setDashboardCardWidth(DEFAULT_DASHBOARD_CARD_WIDTH);

    const container = document.createElement("div");
    container.style.width = "1200px";
    container.style.height = "720px";
    await using screen = await render(<DashboardPage />, { container });

    const sliderLocator = screen.getByRole("slider", { name: "Card size" });
    await expect.element(sliderLocator).toBeVisible();
    const slider = sliderLocator.element() as HTMLInputElement;
    const resetLocator = screen.getByRole("button", { name: "Reset card size" });
    const readBox = () => {
      const r = slider.getBoundingClientRect();
      return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width) };
    };
    const setSlider = (next: number) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
        slider,
        String(next),
      );
      slider.dispatchEvent(new Event("input", { bubbles: true }));
      slider.dispatchEvent(new Event("change", { bubbles: true }));
    };

    await expect.element(resetLocator).not.toBeInTheDocument();
    const atDefault = readBox();

    setSlider(DEFAULT_DASHBOARD_CARD_WIDTH - prefs.DASHBOARD_CARD_WIDTH_STEP);
    await expect.element(resetLocator).toBeVisible();
    expect(readBox()).toEqual(atDefault);

    setSlider(DEFAULT_DASHBOARD_CARD_WIDTH);
    await expect.element(resetLocator).not.toBeInTheDocument();
    expect(readBox()).toEqual(atDefault);

    setSlider(DEFAULT_DASHBOARD_CARD_WIDTH + prefs.DASHBOARD_CARD_WIDTH_STEP);
    await expect.element(resetLocator).toBeVisible();
    expect(readBox()).toEqual(atDefault);

    await userEvent.click(resetLocator);
    await expect.element(resetLocator).not.toBeInTheDocument();
    expect(Number(slider.value)).toBe(DEFAULT_DASHBOARD_CARD_WIDTH);
    expect(readBox()).toEqual(atDefault);
    expect(document.activeElement).toBe(slider);
  });
});
