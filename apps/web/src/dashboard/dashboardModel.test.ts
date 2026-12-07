import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import { describe, expect, it } from "vite-plus/test";
import {
  buildDashboardModel,
  pickLastOpenedCardForProject,
  stabilizeDashboardModel,
  type DashboardCardItem,
} from "./dashboardModel";
import { ALL_PROJECTS_KEY } from "./ProjectRail";

const ENV = EnvironmentId.make("env-local");
const NOW = Date.parse("2026-11-28T10:10:00.000Z");

const makeProject = (
  id: string,
  title: string,
  workspaceRoot: string,
  extra?: Record<string, unknown>,
) =>
  ({
    environmentId: ENV,
    id: ProjectId.make(id),
    title,
    workspaceRoot,
    archivedAt: null,
    pinnedAt: null,
    faviconPath: "/favicon.ico",
    projectIcon: { kind: "monogram", text: title.slice(0, 2).toUpperCase(), color: "blue" },
    ...extra,
  }) as unknown as EnvironmentProject;

const makeThread = (
  id: string,
  projectId: string,
  title: string,
  updatedAt: string,
  extra?: Record<string, unknown>,
) =>
  ({
    environmentId: ENV,
    id: ThreadId.make(id),
    projectId: ProjectId.make(projectId),
    title,
    branch: "main",
    deletedAt: null,
    archivedAt: null,
    pinnedAt: null,
    settledOverride: null,
    interactionMode: "default",
    hasActionableProposedPlan: false,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    lineage: { relationshipToParent: null, sideChat: false },
    updatedAt,
    modelSelection: { instanceId: "claudeAgent", model: "claude-sonnet-4-6" },
    pendingBackgroundTasks: [],
    latestUserMessageAt: updatedAt,
    runtime: null,
    latestVisibleMessage: {
      id: `msg-${id}`,
      role: "assistant",
      text: `Latest response for ${title}`,
      createdAt: updatedAt,
    },
    latestRun: {
      status: "completed",
      requestedAt: updatedAt,
      startedAt: updatedAt,
      completedAt: updatedAt,
    },
    source: {
      status: "idle",
      activityRunStatus: null,
      pendingRuntimeRequest: null,
      latestRunBackgroundWake: false,
    },
    ...extra,
  }) as unknown as EnvironmentThreadShell;

const makeWorkingThread = (
  id: string,
  projectId: string,
  title: string,
  startedAt: string,
  messageUpdatedAt = startedAt,
  updatedAt = messageUpdatedAt,
) =>
  makeThread(id, projectId, title, updatedAt, {
    runtime: { status: "running", activeRunId: `run-${id}`, activityStartedAt: startedAt },
    latestVisibleMessage: {
      id: `msg-${id}`,
      role: "assistant",
      text: `Streaming response for ${title}`,
      updatedAt: messageUpdatedAt,
    },
    latestRun: {
      status: "running",
      requestedAt: startedAt,
      startedAt,
      completedAt: null,
    },
    source: {
      status: "running",
      activityRunStatus: "running",
      pendingRuntimeRequest: null,
      latestRunBackgroundWake: false,
    },
  });

const build = (
  projects: EnvironmentProject[],
  threads: EnvironmentThreadShell[],
  nowMs = NOW,
  providers = new Map(),
) => buildDashboardModel({ projects, threads, providersByEnvironment: providers, nowMs });

describe("dashboardModel structural sharing and project indexing", () => {
  it("reuses identical model, card, project, and per-project array references across unchanged rebuilds", () => {
    const projects = [
      makeProject("proj-a", "Alpha", "/code/alpha"),
      makeProject("proj-b", "Beta", "/code/beta"),
    ];
    const tA = makeThread("t-a", "proj-a", "Alpha task", "2026-11-28T10:00:00.000Z");
    const tB = makeThread("t-b", "proj-b", "Beta task", "2026-11-28T10:05:00.000Z");
    const first = build(projects, [tA, tB]);
    const keyOf = (name: string) => first.projects.find((p) => p.title === name)!.key;
    const [alphaKey, betaKey] = [keyOf("Alpha"), keyOf("Beta")];

    expect(first.activeThreadsByProjectKey.get(alphaKey)?.map((c) => c.title)).toEqual([
      "Alpha task",
    ]);
    expect(first.activeThreadsByProjectKey.get(betaKey)?.map((c) => c.title)).toEqual([
      "Beta task",
    ]);
    expect(stabilizeDashboardModel(first, build(projects, [tA, tB], NOW + 60_000))).toBe(first);

    const tA2 = { ...tA, title: "Alpha task renamed", updatedAt: "2026-11-28T10:12:00.000Z" };
    const after = stabilizeDashboardModel(first, build(projects, [tA2, tB], NOW + 120_000));
    const cardOf = (m: typeof first, id: string) =>
      m.activeThreads.find((c) => c.threadId === ThreadId.make(id));
    expect(after).not.toBe(first);
    expect(after.activeThreadsByProjectKey.get(betaKey)).toBe(
      first.activeThreadsByProjectKey.get(betaKey),
    );
    expect(cardOf(after, "t-b")).toBe(cardOf(first, "t-b"));
    expect(cardOf(after, "t-a")?.title).toBe("Alpha task renamed");
    expect([after.projects, after.railProjects]).toEqual([first.projects, first.railProjects]);
    expect(after.projects).toBe(first.projects);
    expect(after.railProjects).toBe(first.railProjects);
  });

  it("derives type badge priority, goal progress summary, context fill thresholds, and provider accent", () => {
    const ts = "2026-11-28T10:05:00.000Z";
    const wf = { workflowId: "wf-1", workflowRunId: "wfr-1", stepId: "s-1" };
    const mk = (id: string, title: string, extra?: Record<string, unknown>) =>
      makeThread(id, "proj-a", title, ts, extra);
    const prov = {
      instanceId: "claudeAgent",
      driver: "claudeAgent",
      displayName: "Claude",
      accentColor: "#d97757",
      models: [],
    } as never;
    const model = build(
      [makeProject("proj-a", "Alpha", "/code/alpha")],
      [
        mk("t-goal", "Goal thread", {
          interactionMode: "plan",
          workflowRun: wf,
          tags: ["ops"],
          goal: {
            objective: "Ship v2",
            status: "active",
            tokensUsed: 45_000,
            tokenBudget: 200_000,
            timeUsedSeconds: 180,
            checks: 2,
          },
          runtime: { status: "running", activityStartedAt: ts },
          source: {
            status: "running",
            activityRunStatus: "running",
            pendingRuntimeRequest: null,
            latestRunBackgroundWake: false,
          },
          contextUsage: { usedTokens: 205_000, maxTokens: 1_000_000 },
        }),
        mk("t-workflow", "Workflow thread", {
          interactionMode: "plan",
          workflowRun: wf,
          tags: ["ops"],
          contextUsage: { usedTokens: 160_000, maxTokens: 200_000 },
        }),
        mk("t-plan", "Plan thread", {
          interactionMode: "plan",
          tags: ["ops"],
          contextUsage: { usedTokens: 142_000, maxTokens: 200_000 },
        }),
        mk("t-tag", "Tagged thread", {
          tags: ["  ", "  release-cut  ", "second"],
          contextUsage: { usedTokens: 92_000 },
        }),
        mk("t-plain", "Plain thread"),
      ],
      NOW,
      new Map([[ENV, [prov]]]),
    );

    const byId = (id: string) => model.activeThreads.find((c) => c.threadId === ThreadId.make(id))!;
    const goalCard = byId("t-goal");
    expect(goalCard).toMatchObject({
      typeBadge: { kind: "goal", label: "Goal" },
      providerAccentColor: "#d97757",
      contextFill: { label: "205k/1m", warning: true },
    });
    expect(goalCard.goalProgress?.status).toBe("active");
    expect(goalCard.goalProgress?.summary).toContain("Pursuing goal");
    expect(goalCard.goalProgress?.summary).toContain("45k / 200k tokens");
    expect(byId("t-workflow")).toMatchObject({
      typeBadge: { kind: "workflow", label: "Workflow" },
      contextFill: { label: "160k/200k", warning: true },
    });
    expect(byId("t-plan")).toMatchObject({
      typeBadge: { kind: "plan", label: "Plan" },
      contextFill: { label: "142k/200k", warning: false },
    });
    expect(byId("t-tag")).toMatchObject({
      typeBadge: { kind: "tag", label: "release-cut" },
      contextFill: { label: "92k", warning: false },
    });
    expect(byId("t-plain")).toMatchObject({
      typeBadge: null,
      goalProgress: null,
      contextFill: null,
    });
  });

  it("invalidates memoized card identity when type badge, goal progress, or context fill changes", () => {
    const project = makeProject("proj-a", "Alpha", "/code/alpha");
    const base = makeThread("t-1", "proj-a", "Tracked thread", "2026-11-28T10:05:00.000Z", {
      contextUsage: { usedTokens: 100_000, maxTokens: 200_000 },
      tags: ["alpha"],
    });
    const first = build([project], [base]);
    const updated = {
      ...base,
      contextUsage: { usedTokens: 185_000, maxTokens: 200_000 },
    } as unknown as EnvironmentThreadShell;
    const next = stabilizeDashboardModel(first, build([project], [updated]));
    expect(next).not.toBe(first);
    expect(next.activeThreads[0]).not.toBe(first.activeThreads[0]);
    expect(next.activeThreads[0]?.contextFill?.warning).toBe(true);
  });

  it("merges duplicate scratch projects across environments and omits empty projects from railProjects", () => {
    const model = build(
      [
        makeProject("scratch-win", "No project", "C:\\Users\\test\\.t3\\scratch", {
          environmentId: EnvironmentId.make("env-win"),
          isScratch: true,
        }),
        makeProject("scratch-wsl", "No project", "/home/test/.t3/scratch", {
          environmentId: EnvironmentId.make("env-wsl"),
          isScratch: true,
        }),
        makeProject("proj-empty", "Unused repo", "/home/test/code/unused", {
          environmentId: EnvironmentId.make("env-wsl"),
        }),
      ],
      [],
      Date.parse("2026-11-27T08:00:00.000Z"),
    );
    expect(model.projects.filter((p) => p.isScratch)).toHaveLength(1);
    expect(model.railProjects).toHaveLength(0);
  });

  it("picks the last opened thread for a project, falling back to most recently visited", () => {
    const activeThreads = [
      { id: "env-local:a-1", projectKey: "proj-a", lastVisitedAt: "2026-11-27T09:00:00.000Z" },
      { id: "env-local:a-2", projectKey: "proj-a", lastVisitedAt: "2026-11-27T10:30:00.000Z" },
      { id: "env-local:b-1", projectKey: "proj-b", lastVisitedAt: null },
    ] as unknown as ReadonlyArray<DashboardCardItem>;
    const pick = (projectKey: string, recordedCardId: string | null) =>
      pickLastOpenedCardForProject({
        projectKey,
        allProjectsKey: ALL_PROJECTS_KEY,
        activeThreads,
        settledThreads: [],
        recordedCardId,
      })?.id;
    expect([pick("proj-a", "env-local:a-1"), pick("proj-a", null), pick("proj-b", null)]).toEqual([
      "env-local:a-1",
      "env-local:a-2",
      "env-local:b-1",
    ]);
  });
});

describe("dashboardModel project ordering", () => {
  it("orders projects by newest thread activity even when an older project needs reply", () => {
    const projects = [
      makeProject("proj-needs", "Alpha", "/code/alpha"),
      makeProject("proj-mid", "Mid", "/code/mid"),
      makeProject("proj-newer", "Zeta", "/code/zeta"),
    ];
    const threads = [
      makeThread("t-needs", "proj-needs", "Needs approval", "2026-11-28T09:00:00.000Z", {
        hasPendingApprovals: true,
        updatedAt: "2026-11-28T10:09:00.000Z",
      }),
      makeThread("t-mid", "proj-mid", "Mid task", "2026-11-28T09:30:00.000Z"),
      makeThread("t-newer", "proj-newer", "Newest task", "2026-11-28T10:05:00.000Z", {
        lastVisitedAt: "2026-11-28T10:06:00.000Z",
      }),
    ];
    const model = build(projects, threads);
    expect(model.projects.map((p) => p.title)).toEqual(["Zeta", "Mid", "Alpha"]);
    expect(model.railProjects.map((p) => p.title)).toEqual(["Zeta", "Mid", "Alpha"]);
  });

  it("keeps pinned projects above newer unpinned projects", () => {
    const projects = [
      makeProject("proj-pinned", "Zeta", "/code/zeta", { pinnedAt: "2026-11-28T08:00:00.000Z" }),
      makeProject("proj-unpinned", "Alpha", "/code/alpha"),
    ];
    const threads = [
      makeThread("t-pinned", "proj-pinned", "Pinned task", "2026-11-28T09:00:00.000Z"),
      makeThread("t-unpinned", "proj-unpinned", "Newer task", "2026-11-28T10:05:00.000Z"),
    ];
    const model = build(projects, threads);
    expect(model.projects.map((p) => p.title)).toEqual(["Zeta", "Alpha"]);
    expect(model.railProjects.map((p) => p.title)).toEqual(["Zeta", "Alpha"]);
  });

  it("keeps the scratch project last even with the newest activity", () => {
    const projects = [
      makeProject("proj-scratch", "No project", "/home/test/.t3/scratch", { isScratch: true }),
      makeProject("proj-regular", "Zeta", "/code/zeta"),
    ];
    const threads = [
      makeThread("t-scratch", "proj-scratch", "Scratch task", "2026-11-28T10:09:00.000Z"),
      makeThread("t-regular", "proj-regular", "Older task", "2026-11-28T09:00:00.000Z"),
    ];
    const model = build(projects, threads);
    expect(model.projects.map((p) => p.title)).toEqual(["Zeta", "No project"]);
    expect(model.railProjects.map((p) => p.title)).toEqual(["Zeta", "No project"]);
  });

  it("orders a project with only settled threads by its settled thread activity", () => {
    const projects = [
      makeProject("proj-active", "Alpha", "/code/alpha"),
      makeProject("proj-settled", "Zeta", "/code/zeta"),
    ];
    const threads = [
      makeThread("t-active", "proj-active", "Older active", "2026-11-28T09:00:00.000Z"),
      makeThread("t-settled", "proj-settled", "Newer settled", "2026-11-28T10:05:00.000Z", {
        settledOverride: "settled",
      }),
    ];
    const model = build(projects, threads);
    expect(model.projects.map((p) => p.title)).toEqual(["Zeta", "Alpha"]);
    expect(model.railProjects.map((p) => p.title)).toEqual(["Zeta", "Alpha"]);
  });

  it("orders threadless projects by their own updatedAt with createdAt and title fallbacks", () => {
    const projects = [
      makeProject("proj-old", "Alpha", "/code/alpha", {
        updatedAt: "2026-11-28T08:00:00.000Z",
        createdAt: "2026-11-27T08:00:00.000Z",
      }),
      makeProject("proj-created", "Mid", "/code/mid", {
        createdAt: "2026-11-28T09:00:00.000Z",
      }),
      makeProject("proj-tie-b", "Delta", "/code/delta", {
        updatedAt: "2026-11-28T10:00:00.000Z",
      }),
      makeProject("proj-tie-a", "Beta", "/code/beta", {
        updatedAt: "2026-11-28T10:00:00.000Z",
      }),
    ];
    const model = build(projects, []);
    expect(model.projects.map((p) => p.title)).toEqual(["Beta", "Delta", "Mid", "Alpha"]);
  });

  it("orders working projects by run start time, newest first", () => {
    const projects = [
      makeProject("proj-early", "Alpha", "/code/alpha"),
      makeProject("proj-late", "Zeta", "/code/zeta"),
    ];
    const threads = [
      makeWorkingThread("t-early", "proj-early", "Earlier run", "2026-11-28T09:50:00.000Z"),
      makeWorkingThread("t-late", "proj-late", "Later run", "2026-11-28T10:05:00.000Z"),
    ];
    const model = build(projects, threads);
    expect(model.projects.map((p) => p.title)).toEqual(["Zeta", "Alpha"]);
    expect(model.railProjects.map((p) => p.title)).toEqual(["Zeta", "Alpha"]);
  });

  it("keeps working project order stable while an in-flight run emits newer messages", () => {
    const projects = [
      makeProject("proj-a", "Alpha", "/code/alpha"),
      makeProject("proj-b", "Beta", "/code/beta"),
    ];
    const tB = makeWorkingThread("t-b", "proj-b", "Beta run", "2026-11-28T10:05:00.000Z");
    const before = build(projects, [
      makeWorkingThread("t-a", "proj-a", "Alpha run", "2026-11-28T10:00:00.000Z"),
      tB,
    ]);
    const after = build(projects, [
      makeWorkingThread(
        "t-a",
        "proj-a",
        "Alpha run",
        "2026-11-28T10:00:00.000Z",
        "2026-11-28T10:08:00.000Z",
        "2026-11-28T10:09:00.000Z",
      ),
      tB,
    ]);
    expect(before.projects.map((p) => p.title)).toEqual(["Beta", "Alpha"]);
    expect(after.projects.map((p) => p.title)).toEqual(["Beta", "Alpha"]);
    expect(after.railProjects.map((p) => p.title)).toEqual(["Beta", "Alpha"]);
  });
});
