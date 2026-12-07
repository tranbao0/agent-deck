import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { type AnyRouter, useLocation, useNavigate, useRouter } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useEffect } from "react";
import { isCommandPaletteOpen } from "../commandPaletteBus";
import { resolveAdjacentThreadId } from "../components/Sidebar.logic";
import { useSidebar } from "../components/ui/sidebar";
import { stackedThreadToast, toastManager } from "../components/ui/toast";
import { useThreadActions } from "../hooks/useThreadActions";
import { m } from "../i18n/messages";
import {
  resolveShortcutCommand,
  threadJumpIndexFromCommand,
  threadTraversalDirectionFromCommand,
} from "../keybindings";
import { isModelPickerOpen } from "../modelPickerVisibility";
import { selectActiveRightPanel, useRightPanelStore } from "../rightPanelStore";
import { registerSettleAndAdvance } from "../settleAndAdvance";
import { primaryServerKeybindingsAtom } from "../state/server";
import { selectThreadTerminalUiState, useTerminalUiStateStore } from "../terminalUiStateStore";
import { buildThreadRouteParams, resolveThreadRouteTarget } from "../threadRoutes";
import { pickLastOpenedCardForProject, resolveEffectiveProjectKey } from "./dashboardModel";
import * as prefs from "./dashboardPreferences";
import { ProjectRail } from "./ProjectRail";
import { useDashboardModel } from "./useDashboardModel";

const EMPTY: ReadonlyArray<never> = [];
const serverRefOf = (r: AnyRouter) => {
  const rt = resolveThreadRouteTarget(r.state.matches.at(-1)?.params ?? {});
  return rt?.kind === "server" ? rt.threadRef : null;
};

export function DashboardSidebar() {
  const gt = useGT();
  const router = useRouter();
  const navigate = useNavigate();
  const pathname = useLocation({ select: (l) => l.pathname });
  const { isMobile, setOpenMobile } = useSidebar();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const { settleThread } = useThreadActions();
  const model = useDashboardModel();
  const selProj = prefs.useDashboardSelectedProjectKey();
  const selectedKey = resolveEffectiveProjectKey(
    selProj,
    model.railProjects,
    prefs.ALL_PROJECTS_KEY,
  );
  const visible =
    selectedKey === prefs.ALL_PROJECTS_KEY
      ? model.activeThreads
      : (model.activeThreadsByProjectKey.get(selectedKey) ?? EMPTY);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers Dashboard settle handler so thread.settle shortcut settles and returns to the board
  useEffect(
    () =>
      registerSettleAndAdvance((ref) => {
        void settleThread(ref).then((res) => {
          if (res._tag === "Failure") {
            if (isAtomCommandInterrupted(res)) return;
            const description =
              thrownErrorMessage(squashAtomCommandFailure(res), m) ?? gt`An error occurred.`;
            toastManager.add(
              stackedThreadToast({
                type: "error",
                title: gt`Failed to settle thread`,
                description,
              }),
            );
            return;
          }
          const key = scopedThreadKey(ref);
          if (prefs.getDashboardPreviewThreadId() === key) prefs.setDashboardPreviewThreadId(null);
          const cur = serverRefOf(router);
          if (cur && scopedThreadKey(cur) === key) void router.navigate({ to: "/" });
        });
      }),
    [gt, router, settleThread],
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- handles thread traversal and jump shortcuts across Dashboard active threads
  useEffect(() => {
    const ids = visible.map((t) => t.id);
    const byId = new Map(visible.map((t) => [t.id, t]));
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat || isCommandPaletteOpen() || isModelPickerOpen()) return;
      const ref = serverRefOf(router);
      const term = useTerminalUiStateStore.getState().terminalUiStateByThreadKey;
      const panel = useRightPanelStore.getState().byThreadKey;
      const terminalOpen = ref ? selectThreadTerminalUiState(term, ref).terminalOpen : false;
      const previewOpen = ref ? selectActiveRightPanel(panel, ref) === "preview" : false;
      const cmd = resolveShortcutCommand(e, keybindings, {
        platform: navigator.platform,
        context: { terminalOpen, previewOpen },
      });
      const dir = threadTraversalDirectionFromCommand(cmd);
      const jump = dir === null ? threadJumpIndexFromCommand(cmd ?? "") : null;
      const cur = ref ? scopedThreadKey(ref) : prefs.getDashboardPreviewThreadId();
      const targetId =
        dir !== null
          ? resolveAdjacentThreadId({ threadIds: ids, currentThreadId: cur, direction: dir })
          : jump !== null
            ? (ids[jump] ?? null)
            : null;
      const card = targetId ? byId.get(targetId) : undefined;
      if (!card) return;
      e.preventDefault();
      e.stopPropagation();
      prefs.setLastOpenedThreadForProject(card.projectKey, card.id);
      prefs.setLastOpenedThreadForProject(prefs.ALL_PROJECTS_KEY, card.id);
      prefs.setDashboardPreviewThreadId(card.id);
      if (router.state.location.pathname !== "/") {
        const params = buildThreadRouteParams(scopeThreadRef(card.environmentId, card.threadId));
        void router.navigate({ to: "/$environmentId/$threadId", params });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [keybindings, router, visible]);

  const onSelectProject = (nextKey: string) => {
    prefs.setDashboardSelectedProjectKey(nextKey);
    if (prefs.getDashboardPreviewTarget() !== null) {
      const next = pickLastOpenedCardForProject({
        projectKey: nextKey,
        allProjectsKey: prefs.ALL_PROJECTS_KEY,
        activeThreads: model.activeThreads,
        settledThreads: model.settledThreads,
        recordedCardId: prefs.getLastOpenedThreadForProject(nextKey),
      });
      prefs.setDashboardPreviewThreadId(next?.id ?? null);
      if (!next) prefs.setDashboardBoardCollapsed(false);
    }
    if (isMobile) setOpenMobile(false);
    if (pathname !== "/") void navigate({ to: "/" });
  };

  return (
    <ProjectRail
      projects={model.railProjects}
      allCounts={model.allCounts}
      selectedProjectKey={selectedKey}
      onSelectProject={onSelectProject}
    />
  );
}
