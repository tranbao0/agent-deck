import {
  scopedProjectKey,
  scopedThreadKey,
  scopeProjectRef,
} from "@t3tools/client-runtime/environment";
import {
  deriveLogicalProjectKeyFromSettings,
  selectProjectGroupingSettings,
} from "@t3tools/client-runtime/state/project-grouping";
import type { EnvironmentId, ProjectId, ScopedThreadRef } from "@t3tools/contracts";
import type { AnyRouter } from "@tanstack/react-router";
import type { AtomRegistry } from "effect/reactivity";
import { type DraftId, useComposerDraftStore } from "../composerDraftStore";
import { getClientSettings } from "../hooks/useSettings";
import { readProject, readThreadShell } from "../state/entities";
import { environmentThreadShells } from "../state/threads";
import { resolveActiveThreadRouteRef, resolveThreadRouteTarget } from "../threadRoutes";
import * as prefs from "./dashboardPreferences";

const routeTarget = (r: AnyRouter) =>
  resolveThreadRouteTarget(r.state.matches.at(-1)?.params ?? {});
const getDraft = (id: DraftId) => useComposerDraftStore.getState().getDraftSession(id);

export function readVisibleOpenThreadRef(router: AnyRouter): ScopedThreadRef | null {
  const target = routeTarget(router);
  const draft = target?.kind === "draft" ? getDraft(target.draftId) : null;
  const ref = resolveActiveThreadRouteRef(target, draft);
  if (ref) return ref;
  return prefs.isDashboardHomeShowing(router) ? prefs.parseDashboardPreviewThreadRef() : null;
}

function syncProject(envId: EnvironmentId, projectId: ProjectId, cardId?: string) {
  const ref = scopeProjectRef(envId, projectId);
  const proj = readProject(ref);
  const grp = selectProjectGroupingSettings(getClientSettings());
  const key = proj
    ? deriveLogicalProjectKeyFromSettings(proj, grp, { groupScratchProjects: true })
    : scopedProjectKey(ref);
  if (cardId) prefs.setLastOpenedThreadForProject(key, cardId);
  const sel = prefs.getDashboardSelectedProjectKey();
  if (sel !== prefs.ALL_PROJECTS_KEY && sel !== key) prefs.setDashboardSelectedProjectKey(key);
}

export function startDashboardRouteSync(
  router: AnyRouter,
  registry: AtomRegistry.AtomRegistry,
): () => void {
  let lastSyncedKey: string | null = null;
  let lastSyncedProjectResolved = false;
  let unsubscribeShells: (() => void) | null = null;

  const stopShellWatch = () => {
    unsubscribeShells?.();
    unsubscribeShells = null;
  };

  const sync = () => {
    if (prefs.getWorkspaceHomeMode() !== "dashboard") {
      stopShellWatch();
      lastSyncedKey = null;
      lastSyncedProjectResolved = false;
      return;
    }
    const t = routeTarget(router);
    if (!t) {
      stopShellWatch();
      lastSyncedKey = null;
      lastSyncedProjectResolved = false;
      return;
    }
    if (t.kind === "server") {
      const cardId = scopedThreadKey(t.threadRef);
      const s = readThreadShell(t.threadRef);
      if (lastSyncedKey === cardId && (lastSyncedProjectResolved || !s)) return;
      lastSyncedKey = cardId;
      prefs.setDashboardPreviewThreadId(cardId);
      prefs.setLastOpenedThreadForProject(prefs.ALL_PROJECTS_KEY, cardId);
      if (s) {
        lastSyncedProjectResolved = true;
        stopShellWatch();
        syncProject(s.environmentId, s.projectId, cardId);
      } else {
        lastSyncedProjectResolved = false;
        unsubscribeShells ??= registry.subscribe(
          environmentThreadShells.quietThreadShellsAtom,
          sync,
        );
      }
      return;
    }
    stopShellWatch();
    const draftKey = `draft:${t.draftId}`;
    if (lastSyncedKey === draftKey) return;
    const d = getDraft(t.draftId);
    if (!d) return;
    lastSyncedKey = draftKey;
    lastSyncedProjectResolved = true;
    prefs.setDashboardPreviewDraftId(t.draftId);
    syncProject(d.environmentId, d.projectId);
  };

  sync();
  const u1 = router.subscribe("onResolved", sync);
  const u2 = prefs.subscribeDashboardPreferences(sync);
  return () => {
    stopShellWatch();
    u1();
    u2();
  };
}
