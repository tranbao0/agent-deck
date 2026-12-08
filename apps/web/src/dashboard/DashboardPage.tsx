import {
  scopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { type EnvironmentId, MessageId, type ThreadId } from "@t3tools/contracts";
import { msg, part, plural, T, useGT } from "gt-react";
import {
  CheckCheckIcon,
  EyeIcon,
  EyeOffIcon,
  FlagIcon,
  LayoutGridIcon,
  Maximize2Icon,
  PanelLeftCloseIcon,
  PinIcon,
  PlusIcon,
  RotateCcwIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type ComponentType,
  type CSSProperties,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { ProjectFavicon } from "../components/ProjectFavicon";
import { deleteSelectedThreadEntries } from "../components/Sidebar.logic";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbText,
} from "../components/WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { ActionSlot } from "../components/ui/action-slot";
import { Button } from "../components/ui/button";
import { Kbd } from "../components/ui/kbd";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { SidebarInset } from "../components/ui/sidebar";
import { stackedThreadToast, toastManager } from "../components/ui/toast";
import { type DraftId, useComposerDraftStore } from "../composerDraftStore";
import { isElectron } from "../env";
import { useNewThreadHandler } from "../hooks/useHandleNewThread";
import { useClientSettings } from "../hooks/useSettings";
import { useStableCallback } from "../hooks/useStableCallback";
import { confirmPinnedThreadsSettle, useThreadActions } from "../hooks/useThreadActions";
import { m } from "../i18n/messages";
import { isEditableFocused } from "../lib/editableFocus";
import { enterInteractiveResizeDrag } from "../lib/observeResize";
import { settingsSliderStyle } from "../lib/utils";
import { readLocalApi } from "../localApi";
import { readThreadShell } from "../state/entities";
import { DashboardChatPreview } from "./DashboardChatPreview";
import {
  resolveEffectiveProjectKey,
  type DashboardCardItem,
  type DashboardProjectSummary,
} from "./dashboardModel";
import * as prefs from "./dashboardPreferences";
import { ThreadGrid } from "./ThreadGrid";
import { useDashboardModel } from "./useDashboardModel";
import styles from "./dashboard.module.css";

type PreviewSpec = Omit<ComponentProps<typeof DashboardChatPreview>, "boardCollapsed" | "onClose">;
type IconComp = ComponentType<{ className?: string }>;

const EMPTY_CARDS: ReadonlyArray<DashboardCardItem> = [];
const EMPTY_IDS: ReadonlySet<string> = new Set();
const cardRef = (c: DashboardCardItem) => scopeThreadRef(c.environmentId, c.threadId);
const isFlaggable = (c: DashboardCardItem) =>
  c.bucket !== "needs_reply" && c.bucket !== "working" && !c.settled;
const setsEqual = (a: ReadonlySet<string>, b: ReadonlySet<string>) =>
  a.size === b.size && [...a].every((v) => b.has(v));
const findCard = (
  a: ReadonlyArray<DashboardCardItem>,
  s: ReadonlyArray<DashboardCardItem>,
  id: string,
) => a.find((c) => c.id === id) ?? s.find((c) => c.id === id) ?? null;
const mkPreview = (
  environmentId: EnvironmentId,
  threadId: ThreadId,
  paneId: string,
  chatViewKey: string,
  draftId?: DraftId,
): PreviewSpec =>
  draftId
    ? { environmentId, threadId, routeKind: "draft", draftId, paneId, chatViewKey }
    : { environmentId, threadId, routeKind: "server", paneId, chatViewKey };

function startWindowDrag(opts: {
  onMove: (e: globalThis.PointerEvent) => boolean;
  onFrame: () => void;
  onEnd: () => void;
  flushOnEnd?: boolean;
  withBlur?: boolean;
}) {
  let raf = 0;
  let ended = false;
  const runFrame = () => ((raf = 0), opts.onFrame());
  const onMove = (e: globalThis.PointerEvent) => {
    if (opts.onMove(e) && !raf) raf = window.requestAnimationFrame(runFrame);
  };
  const finish = (flush: boolean) => {
    if (ended) return;
    ended = true;
    for (const [ev, fn] of listeners) window.removeEventListener(ev, fn);
    if (raf) {
      window.cancelAnimationFrame(raf);
      raf = 0;
      if (flush) opts.onFrame();
    }
    opts.onEnd();
  };
  const onEnd = () => finish(opts.flushOnEnd === true);
  const listeners: Array<readonly [string, EventListener]> = [
    ["pointermove", onMove as EventListener],
    ["pointerup", onEnd],
    ["pointercancel", onEnd],
    ...(opts.withBlur ? ([["blur", onEnd]] as const) : []),
  ];
  for (const [ev, fn] of listeners) window.addEventListener(ev, fn);
  return () => finish(false);
}

function BoardHeader({
  project,
  count,
  reserveControls,
  children,
}: {
  readonly project: DashboardProjectSummary | null;
  readonly count: number;
  readonly reserveControls: boolean;
  readonly children?: ReactNode;
}) {
  const gt = useGT();
  const icon = project?.faviconProject ? (
    <ProjectFavicon project={project.faviconProject} className="size-3.5" />
  ) : (
    <LayoutGridIcon className="size-3.5 shrink-0 text-muted-foreground" />
  );
  return (
    <WorkspacePageHeader
      electron={isElectron}
      reserveNativeControls={reserveControls}
      data-chat-header=""
      className="justify-between px-3 sm:px-5"
    >
      <WorkspaceBreadcrumb
        ariaLabel={gt`Dashboard breadcrumb`}
        className="min-w-0 flex-1 overflow-clip [overflow-clip-margin:2px]"
      >
        <WorkspaceBreadcrumbItem current className="shrink">
          <span className="inline-flex min-w-0 max-w-full items-center gap-1.5">
            {icon}
            <WorkspaceBreadcrumbText>
              {project ? project.title : <T>All projects</T>}
            </WorkspaceBreadcrumbText>
            <span className="ml-0.5 font-mono text-xs tabular-nums text-(--dash-text-muted)">
              {count}
            </span>
          </span>
        </WorkspaceBreadcrumbItem>
      </WorkspaceBreadcrumb>
      {children}
    </WorkspacePageHeader>
  );
}

export function DashboardPage() {
  const gt = useGT();
  const handleNewThread = useNewThreadHandler();
  const model = useDashboardModel();
  const cardWidth = prefs.useDashboardCardWidth();
  const previewWidthPct = prefs.useDashboardPreviewWidthPct();
  const actions = useThreadActions();
  const confirmDelete = useClientSettings((s) => s.confirmThreadDelete);
  const selectedProjectKey = prefs.useDashboardSelectedProjectKey();
  const previewTarget = prefs.useDashboardPreviewTarget();
  const boardCollapsedPref = prefs.useDashboardBoardCollapsed();
  const showSettled = prefs.useDashboardShowSettled();
  const draftId = previewTarget?.kind === "draft" ? previewTarget.draftId : null;
  const draftSession = useComposerDraftStore((s) => (draftId ? s.getDraftSession(draftId) : null));
  const draftRedirect = useComposerDraftStore((s) =>
    draftId ? s.getPromotedDraftRedirect(draftId) : null,
  );

  const [handoff, setHandoff] = useState<{ threadKey: string; key: string } | null>(null);
  const [busyById, setBusyById] = useState<Record<string, boolean>>({});
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [menu, setMenu] = useState<{ x: number; y: number; cardId: string | null } | null>(null);

  const bodyRef = useRef<HTMLDivElement | null>(null);
  const boardRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const marqueeRef = useRef<HTMLDivElement | null>(null);
  const dragCleanupRef = useRef<((sync?: boolean) => void) | null>(null);

  const setCollapsed = prefs.setDashboardBoardCollapsed;
  const setPreviewId = prefs.setDashboardPreviewThreadId;
  const clampPct = prefs.clampDashboardPreviewWidthPct;
  const clearSel = () => setSelectedIds(new Set());
  const projectKey = resolveEffectiveProjectKey(
    selectedProjectKey,
    model.railProjects,
    prefs.ALL_PROJECTS_KEY,
  );
  const visibleThreads =
    projectKey === prefs.ALL_PROJECTS_KEY
      ? model.activeThreads
      : (model.activeThreadsByProjectKey.get(projectKey) ?? EMPTY_CARDS);
  const visibleSettled =
    projectKey === prefs.ALL_PROJECTS_KEY
      ? model.settledThreads
      : (model.settledThreadsByProjectKey.get(projectKey) ?? EMPTY_CARDS);
  const renderedCards = showSettled ? [...visibleThreads, ...visibleSettled] : visibleThreads;
  const selectedCards =
    selectedIds.size === 0 ? EMPTY_CARDS : renderedCards.filter((c) => selectedIds.has(c.id));
  const effSelectedIds =
    selectedCards.length === 0 ? EMPTY_IDS : new Set(selectedCards.map((c) => c.id));
  const selCount = selectedCards.length;
  const settledCount = visibleSettled.length;
  const allSettled = selCount > 0 && selectedCards.every((c) => c.settled);
  const allPinned = selCount > 0 && selectedCards.every((c) => c.pinned);
  const flaggable = selectedCards.filter(isFlaggable);
  const anyBusy = selectedCards.some((c) => busyById[c.id] === true);
  const selectedProject = model.railProjects.find((p) => p.key === projectKey) ?? null;

  const previewCard =
    previewTarget?.kind === "server"
      ? findCard(model.activeThreads, model.settledThreads, previewTarget.threadKey)
      : null;
  const nextHandoff =
    draftId && !draftSession && draftRedirect
      ? handoff?.key === draftId
        ? handoff
        : { threadKey: scopedThreadKey(draftRedirect), key: draftId }
      : previewCard && handoff?.threadKey === previewCard.id
        ? handoff
        : null;
  if (nextHandoff !== handoff) setHandoff(nextHandoff);

  const activePreview = previewCard
    ? mkPreview(
        previewCard.environmentId,
        previewCard.threadId,
        previewCard.threadId,
        nextHandoff?.key ?? "",
      )
    : draftId && draftSession
      ? mkPreview(draftSession.environmentId, draftSession.threadId, draftId, draftId, draftId)
      : draftId && draftRedirect
        ? mkPreview(
            draftRedirect.environmentId,
            draftRedirect.threadId,
            scopedThreadKey(draftRedirect),
            draftId,
          )
        : null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands off a promoted embedded draft preview to its live server thread while keeping ChatView mounted
  useEffect(() => {
    if (!draftId || draftSession || !draftRedirect) return;
    const key = scopedThreadKey(draftRedirect);
    prefs.setLastOpenedThreadForProject(prefs.ALL_PROJECTS_KEY, key);
    const pKey =
      findCard(model.activeThreads, model.settledThreads, key)?.projectKey ?? selectedProject?.key;
    if (pKey) prefs.setLastOpenedThreadForProject(pKey, key);
    prefs.setDashboardPreviewThreadId(key);
  }, [
    draftId,
    draftRedirect,
    draftSession,
    model.activeThreads,
    model.settledThreads,
    selectedProject,
  ]);

  const hasPreview = activePreview !== null;
  const collapsed = boardCollapsedPref && hasPreview;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cleans up an active window resize drag if the page unmounts mid-drag
  useEffect(
    () => () => {
      dragCleanupRef.current?.(false);
      dragCleanupRef.current = null;
    },
    [],
  );

  const openNewThread = () => {
    const target = selectedProject ?? model.railProjects[0] ?? model.projects[0];
    if (!target) return;
    void handleNewThread(scopeProjectRef(target.environmentId, target.id));
  };

  const closePreview = useStableCallback(() => {
    setPreviewId(null);
    setCollapsed(false);
  });

  const onGlobalKeyDown = useStableCallback((e: KeyboardEvent) => {
    if (e.defaultPrevented || isEditableFocused(e.target)) return;
    if (e.key === "Escape") {
      const act = menu
        ? () => setMenu(null)
        : effSelectedIds.size > 0
          ? clearSel
          : activePreview
            ? closePreview
            : null;
      if (act) {
        e.preventDefault();
        act();
      }
    } else if (!e.metaKey && !e.ctrlKey && !e.altKey && (e.key === "n" || e.key === "N")) {
      e.preventDefault();
      setMenu(null);
      openNewThread();
    }
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- global N hotkey opens draft composer and Esc dismisses menus, selection, and preview
  useEffect(() => {
    window.addEventListener("keydown", onGlobalKeyDown);
    return () => window.removeEventListener("keydown", onGlobalKeyDown);
  }, [onGlobalKeyDown]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- dismiss the board context menu on outside pointerdown or window blur
  useEffect(() => {
    if (!menu) return;
    const onDown = (e: globalThis.PointerEvent) => {
      if (!(e.target instanceof Element && e.target.closest("[data-dashboard-context-menu]")))
        setMenu(null);
    };
    const onBlur = () => setMenu(null);
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("blur", onBlur);
    };
  }, [menu]);

  const runBusy = async (
    cards: ReadonlyArray<DashboardCardItem>,
    fn: () => Promise<unknown> | void,
  ) => {
    const mark = (v: boolean) =>
      setBusyById((p) => ({ ...p, ...Object.fromEntries(cards.map((c) => [c.id, v])) }));
    mark(true);
    await (async () => fn())().finally(() => mark(false));
  };
  const runCards = (
    cards: ReadonlyArray<DashboardCardItem>,
    fn: (c: DashboardCardItem) => Promise<unknown> | void,
    clearAfter = false,
  ) => {
    if (cards.length === 0) return;
    void runBusy(cards, async () => {
      await Promise.allSettled(cards.map((c) => Promise.resolve(fn(c))));
      if (clearAfter) clearSel();
    });
  };
  const recordOpened = (c: DashboardCardItem) => {
    prefs.setLastOpenedThreadForProject(c.projectKey, c.id);
    prefs.setLastOpenedThreadForProject(prefs.ALL_PROJECTS_KEY, c.id);
  };

  const onOpenFull = useStableCallback((c: DashboardCardItem) => {
    recordOpened(c);
    setPreviewId(c.id);
    setCollapsed(true);
  });
  const onSelectCard = useStableCallback((c: DashboardCardItem) => {
    setMenu(null);
    if (effSelectedIds.size > 0) clearSel();
    recordOpened(c);
    if (previewCard?.id === c.id) onOpenFull(c);
    else setPreviewId(c.id);
  });
  const onToggleMulti = useStableCallback((c: DashboardCardItem) => {
    setMenu(null);
    setSelectedIds((p) => {
      const n = new Set(p);
      if (n.has(c.id)) n.delete(c.id);
      else n.add(c.id);
      return n;
    });
  });
  const onTogglePin = useStableCallback((c: DashboardCardItem) =>
    runCards([c], () => (c.pinned ? actions.unpinThread : actions.pinThread)(cardRef(c))),
  );
  const onToggleSettle = useStableCallback((c: DashboardCardItem) =>
    runCards([c], () => (c.settled ? actions.unsettleThread : actions.settleThread)(cardRef(c))),
  );
  const onDismiss = useStableCallback((c: DashboardCardItem) =>
    runCards([c], () =>
      actions.dismissThreadNeedsReply(
        cardRef(c),
        c.latestVisibleMessageId ? MessageId.make(c.latestVisibleMessageId) : null,
      ),
    ),
  );
  const onFlag = useStableCallback((c: DashboardCardItem) =>
    runCards([c], () => actions.flagThreadNeedsReply(cardRef(c))),
  );

  const confirmAndDelete = (cards: ReadonlyArray<DashboardCardItem>, single: boolean) => {
    if (cards.length === 0) return;
    void (async () => {
      const api = readLocalApi();
      if (confirmDelete && api) {
        const text = single
          ? `${m(msg`Delete thread "${{ title: cards[0]!.title }}"?`)}\n${m(msg("This permanently clears conversation history for this thread."))}`
          : `${gt`${plural(
              { count: cards.length },
              {
                one: part`Delete ${{ count: cards.length }} thread?`,
                other: part`Delete ${{ count: cards.length }} threads?`,
              },
            )}`}\n${gt`This permanently clears conversation history for these threads.`}`;
        const ok = await settlePromise(() => api.dialogs.confirm(text, { variant: "destructive" }));
        if (ok._tag === "Failure" || !ok.value) return;
      }
      await runBusy(cards, async () => {
        const { deletedThreadKeys, firstFailure } = await deleteSelectedThreadEntries({
          entries: cards.map((card) => ({ threadKey: card.id, card })),
          delete: ({ card }, deleted) =>
            single
              ? actions.deleteThread(cardRef(card))
              : actions.deleteThread(cardRef(card), { deletedThreadKeys: deleted }),
        });
        if (deletedThreadKeys.size > 0) {
          setSelectedIds((p) => new Set([...p].filter((id) => !deletedThreadKeys.has(id))));
          if (previewCard && deletedThreadKeys.has(previewCard.id)) setCollapsed(false);
        }
        if (firstFailure && (!single || readThreadShell(cardRef(cards[0]!)) !== null)) {
          const fallback = single ? m(msg("An error occurred.")) : gt`An error occurred.`;
          toastManager.add(
            stackedThreadToast({
              type: "error",
              title: single ? m(msg("Failed to delete thread")) : gt`Failed to delete threads`,
              description:
                thrownErrorMessage(squashAtomCommandFailure(firstFailure), m) ?? fallback,
            }),
          );
        }
      });
    })();
  };

  const onDeleteCard = useStableCallback((c: DashboardCardItem) => confirmAndDelete([c], true));
  const batchSettle = () => {
    if (selectedCards.length === 0) return;
    if (allSettled) {
      runCards(selectedCards, (c) => actions.unsettleThread(cardRef(c)), true);
      return;
    }
    void (async () => {
      const toSettle = selectedCards.filter((c) => !c.settled);
      const pinnedTitles = toSettle.filter((c) => c.pinned).map((c) => c.title);
      if (pinnedTitles.length > 0) {
        const confirmed = await confirmPinnedThreadsSettle(pinnedTitles);
        if (confirmed._tag === "Failure" || !confirmed.value) return;
      }
      runCards(
        toSettle,
        (c) => actions.settleThread(cardRef(c), { skipPinnedConfirmation: true }),
        true,
      );
    })();
  };
  const batchPin = () =>
    runCards(
      selectedCards,
      (c) => (allPinned ? actions.unpinThread : actions.pinThread)(cardRef(c)),
      true,
    );
  const batchFlag = () =>
    runCards(flaggable, (c) => actions.flagThreadNeedsReply(cardRef(c)), true);
  const batchDelete = () => confirmAndDelete(selectedCards, false);

  const onBoardPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    const scrollEl = scrollRef.current;
    const hitIgnore =
      e.target instanceof Element &&
      e.target.closest(
        "[data-dashboard-card-id], button, a, input, textarea, [data-dashboard-context-menu], [data-dashboard-batch-bar]",
      );
    const onScrollbar =
      scrollEl &&
      scrollEl.scrollHeight > scrollEl.clientHeight &&
      e.clientX >= scrollEl.getBoundingClientRect().right - 14;
    if (e.button !== 0 || !scrollEl || hitIgnore || onScrollbar) return;
    setMenu(null);
    const sx = e.clientX;
    const sy = e.clientY;
    const sTop = scrollEl.scrollTop;
    const additive = e.ctrlKey || e.metaKey || e.shiftKey;
    const prevSel = document.body.style.userSelect;
    const marq = marqueeRef.current;
    const base = additive ? new Set(effSelectedIds) : new Set<string>();
    let committed = effSelectedIds;
    let dragging = false;
    let pt: { x: number; y: number } | null = null;
    let boxes: Array<{ id: string; box: DOMRect }> = [];

    startWindowDrag({
      onMove(ev) {
        if (!dragging) {
          if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 5) return false;
          dragging = true;
          document.body.style.userSelect = "none";
          boxes = [...scrollEl.querySelectorAll<HTMLElement>("[data-dashboard-card-id]")].flatMap(
            (n) =>
              n.dataset.dashboardCardId
                ? [{ id: n.dataset.dashboardCardId, box: n.getBoundingClientRect() }]
                : [],
          );
        }
        pt = { x: ev.clientX, y: ev.clientY };
        return true;
      },
      onFrame() {
        if (!pt) return;
        const l = Math.min(sx, pt.x);
        const t = Math.min(sy, pt.y);
        const r = Math.max(sx, pt.x);
        const b = Math.max(sy, pt.y);
        if (marq)
          Object.assign(marq.style, {
            display: "block",
            transform: `translate3d(${l}px, ${t}px, 0)`,
            width: `${r - l}px`,
            height: `${b - t}px`,
          });
        const dy = scrollEl.scrollTop - sTop;
        const next = new Set(base);
        for (const { id, box } of boxes)
          if (l < box.right && r > box.left && t + dy < box.bottom && b + dy > box.top)
            next.add(id);
        if (!setsEqual(next, committed)) {
          committed = next;
          setSelectedIds(next);
        }
      },
      onEnd() {
        if (!dragging && !additive && effSelectedIds.size > 0) clearSel();
        if (dragging) document.body.style.userSelect = prevSel;
        if (marq) marq.style.display = "none";
      },
    });
  };

  const onBoardContextMenu = (e: MouseEvent<HTMLDivElement>) => {
    if (isEditableFocused(e.target)) return;
    e.preventDefault();
    const cardEl =
      e.target instanceof Element
        ? e.target.closest<HTMLElement>("[data-dashboard-card-id]")
        : null;
    setMenu({
      x: Math.max(8, Math.min(e.clientX, window.innerWidth - 220)),
      y: Math.max(8, Math.min(e.clientY, window.innerHeight - 310)),
      cardId: cardEl?.dataset.dashboardCardId ?? null,
    });
  };

  const startResizeDrag = (e: PointerEvent<HTMLDivElement>, fromRail: boolean) => {
    const body = bodyRef.current;
    const panel = boardRef.current;
    if ((fromRail && e.button !== 0) || !body || !panel) return;
    const sx = e.clientX;
    const bodyRect = body.getBoundingClientRect();
    let exitDrag: ((options?: { readonly sync?: boolean }) => void) | null = null;
    let dragged = !fromRail;
    let cx = sx;
    let lastPx = -1;
    let committedPct = previewWidthPct;
    let collapsedInDrag = false;
    let aborted = false;
    let syncOnExit = true;

    const activate = () => {
      body.dataset.resizing = "true";
      Object.assign(document.body.style, { cursor: "col-resize", userSelect: "none" });
      exitDrag = enterInteractiveResizeDrag();
    };
    if (!fromRail) {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      activate();
    }

    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        aborted = true;
        stopDrag();
      }
    };

    const stopDrag = startWindowDrag({
      flushOnEnd: true,
      withBlur: true,
      onMove(ev) {
        if (fromRail && !dragged) {
          if (bodyRect.width <= 0 || ev.clientX - sx < 14) return false;
          dragged = true;
          activate();
          setCollapsed(false);
        }
        cx = ev.clientX;
        return true;
      },
      onFrame() {
        const w = bodyRect.width;
        if (w <= 0) return;
        if (!fromRail) {
          if (cx - bodyRect.left < 120) {
            if (!collapsedInDrag) {
              collapsedInDrag = true;
              lastPx = -1;
              panel.style.removeProperty("width");
              setCollapsed(true);
            }
            return;
          }
          if (collapsedInDrag) {
            collapsedInDrag = false;
            setCollapsed(false);
          }
        }
        const px = Math.round((clampPct(((bodyRect.right - cx) / w) * 100) / 100) * w);
        if (px === lastPx) return;
        lastPx = px;
        committedPct = clampPct((px / w) * 100);
        const effPx = Math.max(380, Math.min(px, w * 0.82, w - 220));
        panel.style.width = `${Math.max(0, w - effPx)}px`;
      },
      onEnd() {
        dragCleanupRef.current = null;
        window.removeEventListener("keydown", onKeyDown);
        delete body.dataset.resizing;
        document.body.style.removeProperty("cursor");
        document.body.style.removeProperty("user-select");
        panel.style.removeProperty("width");
        exitDrag?.({ sync: syncOnExit });
        exitDrag = null;
        if (aborted) return;
        if (!dragged) return setCollapsed(false);
        panel.style.setProperty("--dash-preview-width", `${committedPct}%`);
        if (!collapsedInDrag) prefs.setDashboardPreviewWidthPct(committedPct);
      },
    });
    window.addEventListener("keydown", onKeyDown);
    dragCleanupRef.current = (sync = true) => {
      syncOnExit = sync;
      aborted = true;
      stopDrag();
    };
  };

  const counts = selectedProject?.counts ?? model.allCounts;
  const gridStyle = {
    "--dash-card-min-width": `${cardWidth}px`,
    "--dash-card-scale": String(Number((cardWidth / 240).toFixed(3))),
  } as CSSProperties;
  const sliderStyle = settingsSliderStyle(
    cardWidth,
    prefs.MIN_DASHBOARD_CARD_WIDTH,
    prefs.MAX_DASHBOARD_CARD_WIDTH,
  );
  const menuCard = menu?.cardId ? (renderedCards.find((c) => c.id === menu.cardId) ?? null) : null;
  const isMenuBatch = menuCard !== null && effSelectedIds.has(menuCard.id) && selCount > 1;
  const boardCls = `${styles.boardPanel} relative flex min-h-0 min-w-0 shrink-0 flex-col overflow-hidden ${!activePreview ? styles.boardPanelFull : collapsed ? styles.boardPanelCollapsed : styles.boardPanelSplit}`;
  const gridProps = {
    showProjectBadge: projectKey === prefs.ALL_PROJECTS_KEY,
    paused: collapsed,
    selectedThreadId: previewCard?.id ?? null,
    multiSelectedIds: effSelectedIds,
    busyById,
    onSelect: onSelectCard,
    onToggleMultiSelect: onToggleMulti,
    onOpenFull,
    onTogglePin,
    onToggleSettle,
    onDismiss,
    onFlag,
    onDelete: onDeleteCard,
  };
  const divider = <div className="mx-1.5 my-1 h-px bg-(--dash-rail-border)" role="separator" />;
  const mi = (
    Icon: IconComp,
    label: ReactNode,
    fn: () => void,
    o?: { danger?: boolean; disabled?: boolean; kbd?: string },
  ) => (
    <button
      type="button"
      role="menuitem"
      disabled={o?.disabled}
      className={`${styles.contextMenuItem}${o?.danger ? ` ${styles.contextMenuItemDanger}` : ""} flex w-full cursor-pointer items-center justify-between gap-3 border-0 bg-transparent px-2.25 py-1.5 text-left font-medium`}
      onClick={() => (setMenu(null), fn())}
    >
      <span className="inline-flex items-center gap-2">
        <Icon className="size-3.5" />
        <span>{label}</span>
      </span>
      {o?.kbd ? <Kbd>{o.kbd}</Kbd> : null}
    </button>
  );
  const tipBtn = (label: string, Icon: IconComp, iconCls: string, onClick: () => void) => (
    <SharedTooltipTrigger
      render={
        <Button
          variant="ghost"
          size="icon-xs"
          className="[-webkit-app-region:no-drag]"
          aria-label={label}
          onClick={onClick}
        >
          <Icon className={iconCls} />
        </Button>
      }
      label={label}
      side="bottom"
    />
  );
  const batchBtn = (
    Icon: IconComp,
    label: ReactNode,
    onClick: () => void,
    variant?: "outline" | "destructive-outline",
  ) => (
    <Button {...(variant ? { variant } : {})} size="sm" disabled={anyBusy} onClick={onClick}>
      <Icon className="size-3.5" />
      <span>{label}</span>
    </Button>
  );
  const newThreadItem = mi(PlusIcon, <T>New thread</T>, openNewThread, {
    kbd: "N",
    disabled: model.projects.length === 0,
  });
  const settleSelLabel = allSettled
    ? gt`Unsettle selected (${{ count: selCount }})`
    : gt`Settle selected (${{ count: selCount }})`;
  const pinSelLabel = allPinned
    ? gt`Unpin selected (${{ count: selCount }})`
    : gt`Pin selected (${{ count: selCount }})`;
  const batchItems = (withPin: boolean) => (
    <>
      {mi(CheckCheckIcon, settleSelLabel, batchSettle, { disabled: anyBusy })}
      {withPin ? mi(PinIcon, pinSelLabel, batchPin, { disabled: anyBusy }) : null}
      {mi(Trash2Icon, gt`Delete selected (${{ count: selCount }})`, batchDelete, {
        danger: true,
        disabled: anyBusy,
      })}
      {mi(XIcon, <T>Clear selection</T>, clearSel)}
    </>
  );
  const railDots = [
    counts.needsReply > 0 && styles.collapsedDotNeedsReply,
    counts.working > 0 && styles.collapsedDotWorking,
    counts.done > 0 && styles.collapsedDotDone,
  ].filter(Boolean) as string[];
  const toggleSettledLabel = showSettled
    ? gt`Hide settled`
    : gt`Show settled (${{ count: settledCount }})`;

  const menuContent =
    menuCard && !isMenuBatch ? (
      <>
        {mi(Maximize2Icon, <T>Open full view</T>, () => onOpenFull(menuCard))}
        {mi(PinIcon, menuCard.pinned ? <T>Unpin</T> : <T>Pin</T>, () => onTogglePin(menuCard))}
        {mi(CheckCheckIcon, menuCard.settled ? <T>Unsettle</T> : <T>Settle</T>, () =>
          onToggleSettle(menuCard),
        )}
        {menuCard.bucket === "needs_reply" && menuCard.canDismiss
          ? mi(XIcon, <T>Dismiss</T>, () => onDismiss(menuCard))
          : null}
        {isFlaggable(menuCard) ? mi(FlagIcon, <T>Flag</T>, () => onFlag(menuCard)) : null}
        {divider}
        {mi(Trash2Icon, <T>Delete</T>, () => onDeleteCard(menuCard), {
          danger: true,
          disabled: busyById[menuCard.id] === true,
        })}
        {divider}
        {newThreadItem}
      </>
    ) : isMenuBatch ? (
      <>
        {batchItems(true)}
        {divider}
        {newThreadItem}
      </>
    ) : (
      <>
        {newThreadItem}
        {selCount > 0 ? (
          <>
            {divider}
            {batchItems(false)}
          </>
        ) : null}
        {settledCount > 0 ? (
          <>
            {divider}
            {mi(showSettled ? EyeOffIcon : EyeIcon, toggleSettledLabel, () =>
              prefs.setDashboardShowSettled(!showSettled),
            )}
          </>
        ) : null}
      </>
    );

  const headerControls = (
    <div className="flex shrink-0 items-center gap-2 [-webkit-app-region:no-drag]">
      <div className="inline-flex items-center gap-1.5 px-0.5 [-webkit-app-region:no-drag]">
        <label htmlFor="t3-dashboard-card-size" className={styles.sizeLabel}>
          <T>Card size</T>
        </label>
        <input
          id="t3-dashboard-card-size"
          type="range"
          min={prefs.MIN_DASHBOARD_CARD_WIDTH}
          max={prefs.MAX_DASHBOARD_CARD_WIDTH}
          step={prefs.DASHBOARD_CARD_WIDTH_STEP}
          value={cardWidth}
          aria-label={gt`Card size`}
          className={`settings-slider ${styles.sizeSlider}`}
          style={sliderStyle}
          onChange={(e) => prefs.setDashboardCardWidth(Number(e.target.value))}
        />
        <ActionSlot size="icon-xs">
          {cardWidth !== 240
            ? tipBtn(gt`Reset card size`, RotateCcwIcon, "size-3", () => {
                document.getElementById("t3-dashboard-card-size")?.focus({ preventScroll: true });
                prefs.setDashboardCardWidth(240);
              })
            : null}
        </ActionSlot>
      </div>
      {settledCount > 0 ? (
        <Button
          variant={showSettled ? "secondary" : "ghost"}
          size="xs"
          className="[-webkit-app-region:no-drag]"
          aria-pressed={showSettled}
          onClick={() => prefs.setDashboardShowSettled(!showSettled)}
        >
          {gt`Settled (${{ count: settledCount }})`}
        </Button>
      ) : null}
      <Button
        variant="ghost"
        size="xs"
        className="[-webkit-app-region:no-drag]"
        onClick={openNewThread}
        disabled={model.projects.length === 0}
      >
        <PlusIcon className="size-3.5" />
        <span>
          <T>New thread</T>
        </span>
        <Kbd>N</Kbd>
      </Button>
      {activePreview
        ? tipBtn(gt`Collapse board`, PanelLeftCloseIcon, "size-3.5", () => setCollapsed(true))
        : null}
    </div>
  );

  const batchBar =
    selCount > 0 ? (
      <div
        className={`${styles.batchBar} absolute bottom-4 left-1/2 z-30 inline-flex -translate-x-1/2 items-center gap-2 py-1.5 pr-2.5 pl-3.5`}
        role="toolbar"
        aria-label={gt`Batch thread actions`}
        data-dashboard-batch-bar=""
      >
        <span className="whitespace-nowrap pr-1 text-xs font-semibold tabular-nums text-(--dash-text-primary)">
          {gt`${{ count: selCount }} selected`}
        </span>
        {batchBtn(CheckCheckIcon, allSettled ? <T>Unsettle</T> : <T>Settle</T>, batchSettle)}
        {batchBtn(PinIcon, allPinned ? <T>Unpin</T> : <T>Pin</T>, batchPin, "outline")}
        {flaggable.length > 0 ? batchBtn(FlagIcon, <T>Flag</T>, batchFlag, "outline") : null}
        {batchBtn(Trash2Icon, <T>Delete</T>, batchDelete, "destructive-outline")}
        <Button variant="ghost" size="icon-xs" aria-label={gt`Clear selection`} onClick={clearSel}>
          <XIcon className="size-3.5" />
        </Button>
      </div>
    ) : null;

  const collapsedRail = (
    <div
      role="button"
      tabIndex={0}
      className={`${styles.collapsedBoardRail} flex h-full shrink-0 cursor-pointer flex-col items-center select-none`}
      aria-label={gt`Show board`}
      onPointerDown={(e) => startResizeDrag(e, true)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          setCollapsed(false);
        }
      }}
    >
      <div
        className="box-border grid h-(--workspace-topbar-height) min-h-(--workspace-topbar-height) w-full shrink-0 place-items-center"
        data-chat-header=""
      >
        <SharedTooltipTrigger
          render={
            <span
              className={`${styles.collapsedBoardRailIcon} inline-grid size-6 place-items-center text-inherit`}
            >
              <LayoutGridIcon className="size-3.5" />
            </span>
          }
          label={gt`Show board`}
          side="right"
        />
      </div>
      <div className="flex w-full flex-1 flex-col items-center gap-2 pt-3">
        <span
          className={`${styles.collapsedBoardRailCount} inline-grid h-5 min-w-5 place-items-center rounded-full text-2xs font-semibold tabular-nums`}
        >
          {visibleThreads.length}
        </span>
        {railDots.length > 0 ? (
          <span className="flex flex-col items-center gap-1.25" aria-hidden="true">
            {railDots.map((cls) => (
              <span key={cls} className={`inline-block size-1.5 shrink-0 rounded-full ${cls}`} />
            ))}
          </span>
        ) : null}
      </div>
    </div>
  );

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden">
      <div
        className={`${styles.vars} relative z-1 flex h-dvh min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-transparent`}
      >
        <div
          ref={bodyRef}
          className={`${styles.workspaceBody} relative flex min-h-0 min-w-0 flex-1 overflow-hidden`}
        >
          <div
            ref={boardRef}
            className={boardCls}
            style={{ "--dash-preview-width": `${previewWidthPct}%` } as CSSProperties}
          >
            <div
              hidden={collapsed}
              inert={collapsed ? true : undefined}
              className={
                collapsed
                  ? "hidden"
                  : "relative flex min-h-0 min-w-55 flex-1 flex-col overflow-hidden"
              }
            >
              <BoardHeader
                project={selectedProject}
                count={visibleThreads.length}
                reserveControls={isElectron && !activePreview}
              >
                {headerControls}
              </BoardHeader>
              <div
                ref={scrollRef}
                className={`${styles.scroll} min-w-0 flex-1 overflow-y-auto`}
                style={gridStyle}
                onPointerDown={onBoardPointerDown}
                onContextMenu={onBoardContextMenu}
                onScroll={() => menu && setMenu(null)}
              >
                <ThreadGrid threads={visibleThreads} {...gridProps} />
                {showSettled && settledCount > 0 ? (
                  <section className={styles.settledSection} aria-label={gt`Settled threads`}>
                    <div
                      className={`${styles.status} mb-3 flex items-center gap-2 font-semibold uppercase tracking-wider text-(--dash-text-muted)`}
                    >
                      <span>
                        <T>Settled</T>
                      </span>
                      <span className="font-mono tabular-nums">{settledCount}</span>
                    </div>
                    <ThreadGrid threads={visibleSettled} {...gridProps} />
                  </section>
                ) : null}
              </div>
              {batchBar}
            </div>
            {collapsed ? collapsedRail : null}
          </div>

          {activePreview && !collapsed ? (
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label={gt`Resize chat preview`}
              className={`${styles.resizeHandle} relative w-px shrink-0`}
              onPointerDown={(e) => startResizeDrag(e, false)}
            />
          ) : null}

          {activePreview ? (
            <div className={`${styles.previewSlot} relative flex min-h-0 min-w-0 flex-1`}>
              <DashboardChatPreview
                {...activePreview}
                boardCollapsed={collapsed}
                onClose={closePreview}
              />
            </div>
          ) : null}
        </div>
      </div>

      <div
        ref={marqueeRef}
        className={`${styles.marqueeBox} pointer-events-none fixed top-0 left-0 z-40`}
        aria-hidden="true"
      />
      {menu ? (
        <div
          role="menu"
          aria-label={gt`Board actions`}
          data-dashboard-context-menu=""
          className={`${styles.contextMenu} fixed z-50 flex min-w-49 flex-col gap-px p-1`}
          style={{ left: `${menu.x}px`, top: `${menu.y}px` }}
        >
          {menuContent}
        </div>
      ) : null}
    </SidebarInset>
  );
}
