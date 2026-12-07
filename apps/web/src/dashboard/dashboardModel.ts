import type {
  EnvironmentId,
  OrchestrationV2ProviderGoal,
  ProjectId,
  ProviderDriverKind,
  ServerProvider,
  ThreadId,
  ThreadTokenUsageSnapshot,
} from "@t3tools/contracts";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import {
  deriveLogicalProjectKeyFromSettings,
  deriveProjectGroupLabel,
  selectGroupDefaultProject,
  type ProjectGroupingSettings,
} from "@t3tools/client-runtime/state/project-grouping";
import { normalizeProviderAccentColor } from "@t3tools/client-runtime/state/provider-instance-display";
import { presentProviderGoal } from "@t3tools/client-runtime/state/thread-execution";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import { scopedProjectKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  classifyDashboardThread,
  countDashboardThreadBuckets,
  emptyDashboardStatusCounts,
  parseMs,
  sortDashboardThreads,
  type DashboardStatusCounts,
  type DashboardThreadBucket,
} from "@t3tools/shared/needsReply";
import { projectMonogram } from "@t3tools/shared/projectMonogram";
import { msg } from "gt-react";
import { getTriggerDisplayModelName } from "../components/chat/providerIconUtils";
import type { ProjectFaviconProject } from "../components/ProjectFavicon";
import { m } from "../i18n/messages";
import { formatContextWindowTokens } from "../lib/contextWindow";
import { toNeedsReplyThreadInput } from "./needsReplyBanner";

const DEFAULT_GROUPING: ProjectGroupingSettings = {
  sidebarProjectGroupingMode: "repository",
  sidebarProjectGroupingOverrides: {},
};

const classificationCache = new WeakMap<
  EnvironmentThreadShell,
  {
    readonly lastVisitedAt: string | null;
    readonly nowMs: number;
    readonly result: ReturnType<typeof classifyDashboardThread>;
  }
>();

function classifyDashboardThreadCached(
  t: EnvironmentThreadShell,
  lastVisitedAt: string | null,
  nowMs: number,
) {
  const hit = classificationCache.get(t);
  if (hit && hit.lastVisitedAt === lastVisitedAt && hit.nowMs === nowMs) {
    return hit.result;
  }
  const result = classifyDashboardThread(
    {
      ...toNeedsReplyThreadInput(t),
      projectId: t.projectId,
      title: t.title,
      branch: t.branch,
      pinnedAt: t.pinnedAt,
      updatedAt: t.updatedAt,
      lastVisitedAt,
      latestRunStatus: t.latestRun?.status ?? null,
      latestRunRequestedAt: t.latestRun?.requestedAt ?? null,
      latestRunStartedAt: t.latestRun?.startedAt ?? null,
      latestRunCompletedAt: t.latestRun?.completedAt ?? null,
      activityRunStartedAt: t.runtime?.activityStartedAt ?? null,
    },
    nowMs,
  );
  classificationCache.set(t, { lastVisitedAt, nowMs, result });
  return result;
}

export type DashboardCardTypeBadgeKind = "goal" | "workflow" | "plan" | "tag";
export interface DashboardCardItem {
  readonly id: string;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly projectKey: string;
  readonly projectTitle: string;
  readonly projectMonogram: string;
  readonly projectFavicon?: ProjectFaviconProject | null;
  readonly title: string;
  readonly bucket: DashboardThreadBucket;
  readonly statusLabel: string;
  readonly canDismiss: boolean;
  readonly pinned: boolean;
  readonly settled: boolean;
  readonly latestVisibleMessageId: string | null;
  readonly providerDriverKind: ProviderDriverKind;
  readonly providerDisplayName: string;
  readonly providerAccentColor?: string | undefined;
  readonly providerAcpIconUrl?: string | undefined;
  readonly modelName: string;
  readonly typeBadge?: { readonly kind: DashboardCardTypeBadgeKind; readonly label: string } | null;
  readonly goalProgress?: {
    readonly status: OrchestrationV2ProviderGoal["status"];
    readonly summary: string;
  } | null;
  readonly contextFill?: {
    readonly label: string;
    readonly percentage: number | null;
    readonly warning: boolean;
  } | null;
  readonly branch: string | null;
  readonly preview: string;
  readonly workingStartedAt: string | null;
  readonly lastActiveAt: string;
  readonly lastVisitedAt?: string | null;
  readonly updatedAt: string;
}
export interface DashboardProjectSummary {
  readonly key: string;
  readonly environmentId: EnvironmentId;
  readonly id: ProjectId;
  readonly title: string;
  readonly monogram: string;
  readonly faviconProject?: ProjectFaviconProject | null;
  readonly isScratch?: boolean;
  readonly pinned: boolean;
  readonly counts: DashboardStatusCounts;
}
export interface DashboardModelResult {
  readonly projects: ReadonlyArray<DashboardProjectSummary>;
  readonly railProjects: ReadonlyArray<DashboardProjectSummary>;
  readonly allCounts: DashboardStatusCounts;
  readonly activeThreads: ReadonlyArray<DashboardCardItem>;
  readonly settledThreads: ReadonlyArray<DashboardCardItem>;
  readonly activeThreadsByProjectKey: ReadonlyMap<string, ReadonlyArray<DashboardCardItem>>;
  readonly settledThreadsByProjectKey: ReadonlyMap<string, ReadonlyArray<DashboardCardItem>>;
}

type ContextUsage = ThreadTokenUsageSnapshot & { readonly usagePercentage?: number | null };

export const resolveEffectiveProjectKey = (
  selected: string,
  rail: ReadonlyArray<DashboardProjectSummary>,
  allKey: string,
): string => (selected !== allKey && rail.some((p) => p.key === selected) ? selected : allKey);

const pKey = (environmentId: EnvironmentId, projectId: ProjectId) =>
  scopedProjectKey({ environmentId, projectId });
const posNum = (v: number | null | undefined) =>
  typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null;
const prettySlug = (slug: string) =>
  slug
    .replace(/^claude-/, "")
    .replace(/-\d{8}$/, "")
    .split("-")
    .map((p) => (p === "gpt" ? "GPT" : /^\d/.test(p) ? p : p[0]!.toUpperCase() + p.slice(1)))
    .join(" ");
// Working threads anchor on run start so in-flight messages do not swap project order.
const threadActivityMs = (c: DashboardCardItem) =>
  (c.bucket === "working" ? parseMs(c.workingStartedAt) : 0) ||
  parseMs(c.lastActiveAt) ||
  parseMs(c.updatedAt) ||
  0;
const toFav = (p: EnvironmentProject): ProjectFaviconProject => ({
  environmentId: p.environmentId,
  workspaceRoot: p.workspaceRoot,
  title: p.title,
  faviconPath: p.faviconPath,
  projectIcon: p.projectIcon,
});

function deriveTypeBadge(t: EnvironmentThreadShell) {
  if ((t.goal ?? t.source?.goal ?? null) !== null)
    return { kind: "goal" as const, label: m(msg("Goal")) };
  if ((t.workflowRun ?? t.source?.workflowRun ?? null) !== null)
    return { kind: "workflow" as const, label: m(msg("Workflow")) };
  if (t.interactionMode === "plan") return { kind: "plan" as const, label: m(msg("Plan")) };
  const tag = (t.tags ?? t.source?.tags ?? []).map((x) => x.trim()).find(Boolean);
  return tag ? { kind: "tag" as const, label: tag } : null;
}

function deriveContextFill(u: ContextUsage | null | undefined) {
  if (!u) return null;
  const used = posNum(u.usedTokens);
  const max = posNum(u.maxTokens);
  const rPct = posNum(u.usagePercentage);
  const pct0 = rPct !== null ? Math.min(100, rPct) : null;
  if (used === null)
    return pct0 !== null
      ? { label: `${Math.round(pct0)}%`, percentage: pct0, warning: pct0 >= 80 }
      : null;
  const ru = Math.round(used);
  const rm = max !== null ? Math.round(max) : null;
  const pct = rm !== null ? Math.min(100, (ru / rm) * 100) : pct0;
  return {
    label:
      rm !== null
        ? `${formatContextWindowTokens(ru)}/${formatContextWindowTokens(rm)}`
        : formatContextWindowTokens(ru),
    percentage: pct,
    warning: ru >= 200_000 || (pct !== null && pct >= 80),
  };
}

function groupByKey<T>(items: ReadonlyArray<T>, keyOf: (item: T) => string) {
  const map = new Map<string, Array<T>>();
  for (const item of items) {
    const k = keyOf(item);
    const list = map.get(k);
    if (list) list.push(item);
    else map.set(k, [item]);
  }
  return map;
}

export function buildDashboardModel(input: {
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly providersByEnvironment: ReadonlyMap<EnvironmentId, ReadonlyArray<ServerProvider>>;
  readonly localLastVisitedByThreadKey?: Readonly<Record<string, string>>;
  readonly projectGroupingSettings?: ProjectGroupingSettings;
  readonly nowMs: number;
}): DashboardModelResult {
  const nowIso = new Date(input.nowMs).toISOString();
  const grp = input.projectGroupingSettings ?? DEFAULT_GROUPING;
  const metaBySKey = new Map<string, { project: EnvironmentProject; lKey: string | null }>();
  const liveProjs: Array<{ p: EnvironmentProject; k: string }> = [];
  for (const p of input.projects) {
    const lKey =
      p.archivedAt == null
        ? deriveLogicalProjectKeyFromSettings(p, grp, { groupScratchProjects: true })
        : null;
    metaBySKey.set(pKey(p.environmentId, p.id), { project: p, lKey });
    if (lKey !== null) liveProjs.push({ p, k: lKey });
  }

  const activeItems: Array<DashboardCardItem> = [];
  const settledItems: Array<DashboardCardItem> = [];
  const countsBySKey = new Map<string, number>();

  for (const t of input.threads) {
    if (
      t.deletedAt !== null ||
      t.archivedAt !== null ||
      t.lineage.relationshipToParent === "subagent" ||
      t.lineage.sideChat
    )
      continue;
    const sKey = pKey(t.environmentId, t.projectId);
    const meta = metaBySKey.get(sKey);
    if (meta?.project.archivedAt != null) continue;
    const settled = t.settledOverride === "settled";
    if (!settled && effectiveSnoozed(t, { now: nowIso })) continue;

    countsBySKey.set(sKey, (countsBySKey.get(sKey) ?? 0) + 1);
    const ref = scopeThreadRef(t.environmentId, t.id);
    const tKey = `${ref.environmentId}:${ref.threadId}`;
    const lastVisitedAt =
      t.lastVisitedAt === undefined
        ? (input.localLastVisitedByThreadKey?.[tKey] ?? null)
        : t.lastVisitedAt;

    const c = classifyDashboardThreadCached(t, lastVisitedAt, input.nowMs);

    const instId = t.runtime?.providerInstanceId ?? t.modelSelection.instanceId;
    const prov =
      input.providersByEnvironment.get(t.environmentId)?.find((e) => e.instanceId === instId) ??
      null;
    const slug = t.modelSelection.model;
    const matched = prov?.models.find((e) => e.slug === slug) ?? null;
    const driver = (prov?.driver ?? instId) as ProviderDriverKind;
    const goal = t.goal ?? t.source?.goal ?? null;
    const pg = goal ? presentProviderGoal(goal, c.bucket === "working", m) : null;
    const proj = meta?.project;
    const projectTitle = proj?.isScratch
      ? m(msg("No project"))
      : (proj?.title ?? m(msg("Project")));

    (settled ? settledItems : activeItems).push({
      id: tKey,
      environmentId: t.environmentId,
      threadId: t.id,
      projectKey: meta?.lKey ?? sKey,
      projectTitle,
      projectMonogram: projectMonogram(projectTitle),
      projectFavicon: proj ? toFav(proj) : null,
      title: t.title || m(msg("Untitled thread")),
      bucket: c.bucket,
      statusLabel: c.statusLabel,
      canDismiss: c.canDismiss,
      pinned: c.pinned,
      settled: c.settled,
      latestVisibleMessageId: t.latestVisibleMessage?.id ?? null,
      providerDriverKind: driver,
      providerDisplayName: prov?.displayName ?? driver,
      providerAccentColor: normalizeProviderAccentColor(prov?.accentColor),
      ...(driver === "acpRegistry" && prov?.iconUrl ? { providerAcpIconUrl: prov.iconUrl } : {}),
      modelName: matched ? getTriggerDisplayModelName(matched, driver) : prettySlug(slug),
      typeBadge: deriveTypeBadge(t),
      goalProgress:
        goal && pg
          ? { status: goal.status, summary: pg.usage ? `${pg.title} · ${pg.usage}` : pg.title }
          : null,
      contextFill: deriveContextFill(
        (t.contextUsage ?? t.source?.contextUsage ?? null) as ContextUsage | null,
      ),
      branch: t.branch,
      preview: c.preview,
      workingStartedAt: c.workingStartedAt,
      lastActiveAt: c.lastActiveAt,
      lastVisitedAt,
      updatedAt: t.updatedAt,
    });
  }

  const activeThreads = sortDashboardThreads(activeItems);
  const settledThreads = sortDashboardThreads(settledItems);
  const activeByKey = groupByKey(activeThreads, (c) => c.projectKey);
  const settledByKey = groupByKey(settledThreads, (c) => c.projectKey);
  const cnt = (p: EnvironmentProject) => countsBySKey.get(pKey(p.environmentId, p.id)) ?? 0;

  const lastUpdatedByKey = new Map<string, number>();
  const projects: Array<DashboardProjectSummary> = [...groupByKey(liveProjs, (e) => e.k)]
    .map(([key, entries]) => {
      const sorted = entries
        .map((e) => e.p)
        .sort((a, b) => cnt(b) - cnt(a) || a.title.localeCompare(b.title));
      const rep = selectGroupDefaultProject(sorted) ?? sorted[0]!;
      const donor = sorted.find((p) => p.projectIcon != null || p.faviconPath != null) ?? rep;
      const isScratch = sorted.every((p) => p.isScratch === true);
      const title = isScratch
        ? m(msg("No project"))
        : deriveProjectGroupLabel({ groupKey: key, representative: rep, members: sorted });
      const list = activeByKey.get(key) ?? [];
      const settledList = settledByKey.get(key) ?? [];
      let lastUpdated = 0;
      if (list.length > 0 || settledList.length > 0) {
        for (const c of list) lastUpdated = Math.max(lastUpdated, threadActivityMs(c));
        for (const c of settledList) lastUpdated = Math.max(lastUpdated, threadActivityMs(c));
      } else {
        for (const p of sorted) {
          lastUpdated = Math.max(lastUpdated, parseMs(p.updatedAt) || parseMs(p.createdAt) || 0);
        }
      }
      lastUpdatedByKey.set(key, lastUpdated);
      return {
        key,
        environmentId: rep.environmentId,
        id: rep.id,
        title,
        monogram: projectMonogram(title),
        faviconProject: toFav(donor),
        isScratch,
        pinned: sorted.some((p) => p.pinnedAt != null),
        counts: list.length > 0 ? countDashboardThreadBuckets(list) : emptyDashboardStatusCounts(),
      };
    })
    .sort(
      (a, b) =>
        Number(a.isScratch) - Number(b.isScratch) ||
        Number(b.pinned) - Number(a.pinned) ||
        (lastUpdatedByKey.get(b.key) ?? 0) - (lastUpdatedByKey.get(a.key) ?? 0) ||
        a.title.localeCompare(b.title),
    );

  return {
    projects,
    railProjects: projects.filter((p) => p.pinned || p.counts.total > 0 || settledByKey.has(p.key)),
    allCounts: countDashboardThreadBuckets(activeThreads),
    activeThreads,
    settledThreads,
    activeThreadsByProjectKey: activeByKey,
    settledThreadsByProjectKey: settledByKey,
  };
}

function isPlainEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  const ra = a as Record<string, unknown>;
  const rb = b as Record<string, unknown>;
  const ka = Object.keys(ra);
  return (
    ka.length === Object.keys(rb).length &&
    ka.every((k) => Object.hasOwn(rb, k) && isPlainEqual(ra[k], rb[k]))
  );
}

const sameRefs = <T>(a: ReadonlyArray<T>, b: ReadonlyArray<T>) =>
  a.length === b.length && a.every((v, i) => v === b[i]);

function reuseList<T>(
  prev: ReadonlyArray<T>,
  next: ReadonlyArray<T>,
  byKey: ReadonlyMap<string, T>,
  key: (v: T) => string,
) {
  const out = next.map((v) => {
    const p = byKey.get(key(v));
    return p && isPlainEqual(p, v) ? p : v;
  });
  return sameRefs(prev, out) ? prev : out;
}

// Reuse unchanged card and project object identities across rebuilds to skip untouched re-renders.
export function stabilizeDashboardModel(
  prev: DashboardModelResult,
  next: DashboardModelResult,
): DashboardModelResult {
  const cards = new Map([...prev.activeThreads, ...prev.settledThreads].map((c) => [c.id, c]));
  const projs = new Map(prev.projects.map((p) => [p.key, p]));
  const activeThreads = reuseList(prev.activeThreads, next.activeThreads, cards, (c) => c.id);
  const settledThreads = reuseList(prev.settledThreads, next.settledThreads, cards, (c) => c.id);
  const projects = reuseList(prev.projects, next.projects, projs, (p) => p.key);
  const railProjects = reuseList(prev.railProjects, next.railProjects, projs, (p) => p.key);
  const countsEq = isPlainEqual(prev.allCounts, next.allCounts);
  if (
    activeThreads === prev.activeThreads &&
    settledThreads === prev.settledThreads &&
    projects === prev.projects &&
    railProjects === prev.railProjects &&
    countsEq
  )
    return prev;
  const byProj = (
    pMap: ReadonlyMap<string, ReadonlyArray<DashboardCardItem>>,
    list: ReadonlyArray<DashboardCardItem>,
    same: boolean,
  ) =>
    same
      ? pMap
      : new Map(
          [...groupByKey(list, (c) => c.projectKey)].map(([k, xs]) => {
            const p = pMap.get(k);
            return [k, p && sameRefs(p, xs) ? p : xs] as const;
          }),
        );
  return {
    projects,
    railProjects,
    allCounts: countsEq ? prev.allCounts : next.allCounts,
    activeThreads,
    settledThreads,
    activeThreadsByProjectKey: byProj(
      prev.activeThreadsByProjectKey,
      activeThreads,
      activeThreads === prev.activeThreads,
    ),
    settledThreadsByProjectKey: byProj(
      prev.settledThreadsByProjectKey,
      settledThreads,
      settledThreads === prev.settledThreads,
    ),
  };
}

export function pickLastOpenedCardForProject(input: {
  readonly projectKey: string;
  readonly allProjectsKey: string;
  readonly activeThreads: ReadonlyArray<DashboardCardItem>;
  readonly settledThreads: ReadonlyArray<DashboardCardItem>;
  readonly recordedCardId: string | null;
}): DashboardCardItem | null {
  const match = (c: DashboardCardItem) =>
    input.projectKey === input.allProjectsKey || c.projectKey === input.projectKey;
  const active = input.activeThreads.filter(match);
  const pool = active.length > 0 ? active : input.settledThreads.filter(match);
  if (pool.length === 0) return null;
  const rec = input.recordedCardId ? pool.find((c) => c.id === input.recordedCardId) : null;
  if (rec) return rec;
  const ts = (c: DashboardCardItem) => (c.lastVisitedAt ? Date.parse(c.lastVisitedAt) : NaN);
  return pool.reduce((best, c) => {
    const ms = ts(c);
    const bms = ts(best);
    return !Number.isNaN(ms) && (Number.isNaN(bms) || ms > bms) ? c : best;
  });
}
