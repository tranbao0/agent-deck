import { assert, it } from "@effect/vitest";
import {
  CommandId,
  EventId,
  MessageId,
  NodeId,
  type OrchestrationV2AppThread,
  type OrchestrationV2Run,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderThreadId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";
import * as Tracer from "effect/Tracer";
import * as SqlClient from "effect/sql/SqlClient";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import { CodexProviderCapabilitiesV2 } from "./Adapters/CodexAdapterV2.ts";
import * as EventSink from "./EventSink.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as ProviderReplayHarness from "./testkit/ProviderReplayHarness.ts";
import { isAutoSettlementCandidate, resolveAutoSettlementAt } from "./ThreadSettlementService.ts";

const layerSql = ProjectionStore.layer.pipe(
  Layer.provide(NodeCrypto.layerDigest),
  Layer.provideMerge(SqlitePersistence.layerMemory),
);
const layerOrchestrator = (() => {
  const databaseLayer = SqlitePersistence.layerMemory;
  const adapter = {
    instanceId: ProviderInstanceId.make("codex"),
    driver: ProviderDriverKind.make("codex"),
    getCapabilities: () => Effect.succeed(CodexProviderCapabilitiesV2),
    planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
    openSession: () => Effect.die("No provider process needed for settlement controls"),
  } as ProviderAdapter.ProviderAdapterV2["Service"];
  return Layer.mergeAll(
    databaseLayer,
    ProjectionStore.layer.pipe(Layer.provide(NodeCrypto.layerDigest), Layer.provide(databaseLayer)),
    ProviderReplayHarness.layerWithRegistry(
      { name: "projection-settlement" },
      ProviderAdapterRegistry.layerFromAdapters([adapter]),
      { databaseLayer, runEffectWorker: false },
    ),
  );
})();
const now = DateTime.makeUnsafe("2026-09-04T12:00:00Z");
const old = DateTime.subtract(now, { days: 10 });
const providerInstanceId = ProviderInstanceId.make("codex");
const modelSelection = { instanceId: providerInstanceId, model: "test-model" };

const createThread = Effect.fn(function* (
  name: string,
  overrides: Partial<OrchestrationV2AppThread> = {},
) {
  const store = yield* ProjectionStore.ProjectionStoreV2;
  const threadId = ThreadId.make(`thread:settlement:${name}`);
  const thread: OrchestrationV2AppThread = {
    createdBy: "user",
    creationSource: "web",
    id: threadId,
    projectId: ProjectId.make("project:settlement"),
    title: name,
    providerInstanceId,
    modelSelection,
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: "feature",
    worktreePath: null,
    activeProviderThreadId: null,
    lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: threadId },
    forkedFrom: null,
    createdAt: old,
    updatedAt: old,
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    lastVisitedAt: null,
    deletedAt: null,
    ...overrides,
  };
  yield* store.apply({
    id: EventId.make(`event:${threadId}`),
    type: "thread.created",
    threadId,
    occurredAt: old,
    payload: thread,
  });
  return threadId;
});

const createRun = Effect.fn(function* (
  threadId: ThreadId,
  status: OrchestrationV2Run["status"] = "completed",
  ordinal = 1,
) {
  const store = yield* ProjectionStore.ProjectionStoreV2;
  const runId = RunId.make(`run:${threadId}:${ordinal}`);
  yield* store.apply({
    id: EventId.make(`event:${runId}`),
    type: "run.created",
    threadId,
    occurredAt: old,
    payload: {
      id: runId,
      threadId,
      ordinal,
      providerInstanceId,
      modelSelection,
      providerThreadId: null,
      userMessageId: MessageId.make(`message:${runId}`),
      rootNodeId: null,
      activeAttemptId: null,
      status,
      requestedAt: old,
      startedAt: status === "queued" ? null : old,
      completedAt: ["completed", "rolled_back", "failed"].includes(status) ? old : null,
      checkpointId: null,
      contextHandoffId: null,
    },
  });
  return runId;
});

const createItem = Effect.fn(function* (
  threadId: ThreadId,
  runId: RunId,
  status: "idle" | "running" | "completed",
  persistent = false,
) {
  const store = yield* ProjectionStore.ProjectionStoreV2;
  yield* store.apply({
    id: EventId.make(`event:item:${runId}`),
    type: "turn-item.updated",
    threadId,
    occurredAt: old,
    payload: {
      id: TurnItemId.make(`item:${runId}`),
      threadId,
      runId,
      nodeId: null,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: 1,
      type: "dynamic_tool",
      status,
      title: null,
      startedAt: old,
      completedAt: status === "completed" ? old : null,
      updatedAt: old,
      toolName: "background",
      input: persistent ? { persistent: true } : null,
      output: null,
    },
  });
});

it.effect(
  "sql: discovers settlement work with the same activity and background semantics as the shell",
  () =>
    Effect.gen(function* () {
      const store = yield* ProjectionStore.ProjectionStoreV2;
      const idle = yield* createThread("idle");
      const completed = yield* createThread("completed");
      yield* createRun(completed);
      for (const [name, overrides] of [
        ["archived", { archivedAt: old }],
        ["deleted", { deletedAt: old }],
        ["settled", { settledOverride: "settled" }],
        ["unsettled", { settledOverride: "active" }],
        ["pinned", { pinnedAt: old }],
        ["auto-settle-disabled", { autoSettleDisabledAt: old }],
      ] satisfies ReadonlyArray<readonly [string, Partial<OrchestrationV2AppThread>]>) {
        yield* createRun(yield* createThread(name, overrides));
      }
      for (const status of ["preparing", "starting", "running", "waiting"] as const) {
        yield* createRun(yield* createThread(status), status);
      }
      const queued = yield* createThread("queued");
      yield* createRun(queued, "queued");
      const blocked = yield* createThread("blocked");
      yield* store.apply({
        id: EventId.make("event:settlement:request"),
        type: "runtime-request.updated",
        threadId: blocked,
        occurredAt: old,
        payload: {
          id: RuntimeRequestId.make("request:settlement"),
          nodeId: NodeId.make("node:settlement"),
          providerTurnId: null,
          nativeRequestRef: null,
          kind: "user_input",
          status: "pending",
          responseCapability: { type: "not_resumable", reason: "Process stopped" },
          createdAt: old,
          resolvedAt: null,
        },
      });
      const recent = yield* createThread("recent-message");
      yield* createRun(recent);
      yield* store.apply({
        id: EventId.make("event:settlement:message"),
        type: "message.updated",
        threadId: recent,
        occurredAt: now,
        payload: {
          createdBy: "user",
          creationSource: "web",
          id: MessageId.make("message:settlement:recent"),
          threadId: recent,
          runId: null,
          nodeId: null,
          role: "user",
          text: "Next turn",
          attachments: [],
          streaming: false,
          createdAt: now,
          updatedAt: now,
        },
      });
      const snoozed = yield* createThread("snoozed", {
        snoozedUntil: DateTime.add(now, { days: 1 }),
        snoozedAt: now,
      });
      yield* createRun(snoozed);
      const woke = yield* createThread("woke", {
        snoozedUntil: DateTime.add(now, { days: 1 }),
        snoozedAt: DateTime.subtract(old, { days: 1 }),
      });
      yield* createRun(woke, "failed");
      const background = yield* createThread("idle-background");
      yield* createItem(background, yield* createRun(background), "idle");
      const persistent = yield* createThread("persistent-monitor");
      yield* createItem(persistent, yield* createRun(persistent), "running", true);
      const rolledBack = yield* createThread("rolled-back-background");
      yield* createItem(rolledBack, yield* createRun(rolledBack, "rolled_back"), "running");
      yield* createRun(rolledBack, "completed", 2);
      const roster = yield* createThread("provider-roster");
      yield* createRun(roster);
      yield* store.apply({
        id: EventId.make("event:settlement:roster"),
        type: "provider-thread.updated",
        threadId: roster,
        occurredAt: old,
        payload: {
          id: ProviderThreadId.make("provider-thread:settlement"),
          appThreadId: roster,
          ownerNodeId: null,
          driver: ProviderDriverKind.make("codex"),
          providerInstanceId,
          providerSessionId: null,
          nativeThreadRef: null,
          nativeConversationHeadRef: null,
          status: "idle",
          firstRunOrdinal: null,
          lastRunOrdinal: null,
          handoffIds: [],
          forkedFrom: null,
          createdAt: old,
          updatedAt: old,
          pendingBackgroundTasks: [{ taskId: "running-task", kind: "subagent" }],
        },
      });
      const candidates = yield* store.getSettlementCandidates();
      const shell = yield* store.getShellSnapshot({ location: "active" });
      const eligible = candidates.filter((thread) =>
        isAutoSettlementCandidate(thread, DateTime.toEpochMillis(now)),
      );
      assert.deepEqual(
        new Set(eligible.map((thread) => thread.id)),
        new Set([idle, completed, queued, snoozed, woke, background, persistent, rolledBack]),
      );
      assert.deepEqual(
        new Set(eligible.map((thread) => thread.id)),
        new Set(
          shell.threads
            .filter((thread) => isAutoSettlementCandidate(thread, DateTime.toEpochMillis(now)))
            .map((thread) => thread.id),
        ),
      );
      for (const candidate of candidates) {
        const expected = shell.threads.find((thread) => thread.id === candidate.id)!;
        assert.deepEqual(candidate.pendingBackgroundTasks, expected.pendingBackgroundTasks);
        const settings = {
          pullRequest: null,
          nowMs: DateTime.toEpochMillis(now),
          autoSettleAfterDays: 7,
          autoSettleOnMerge: false,
        };
        assert.deepEqual(
          resolveAutoSettlementAt({ ...settings, thread: candidate }),
          resolveAutoSettlementAt({
            ...settings,
            thread: {
              ...expected,
              latestResumingMessageAt: candidate.latestResumingMessageAt,
            },
          }),
        );
      }
      assert.equal(
        DateTime.formatIso((yield* store.getThread(completed)).createdAt),
        DateTime.formatIso(old),
      );
      assert.equal(
        (yield* store.getThread(ThreadId.make("missing")).pipe(Effect.flip))._tag,
        "ProjectionStoreThreadNotFoundError",
      );
    }).pipe(Effect.provide(layerSql)),
);

it.effect(
  "sql: settlement candidates carry needs-reply flags and user-authored reply timestamps",
  () =>
    Effect.gen(function* () {
      const store = yield* ProjectionStore.ProjectionStoreV2;
      const flaggedAt = DateTime.add(old, { days: 1 });
      const afterFlag = DateTime.add(old, { days: 2 });
      const baseFlag = {
        flaggedAt,
        flagSource: "user" as const,
        flagNote: "Needs user answer",
        dismissedAt: null,
        dismissedMessageId: null,
      };
      const addUserMessage = (
        threadId: ThreadId,
        id: string,
        createdBy: "user" | "agent",
        at: DateTime.Utc,
      ) =>
        store.apply({
          id: EventId.make(`event:settlement:nr:${id}`),
          type: "message.updated",
          threadId,
          occurredAt: at,
          payload: {
            createdBy,
            creationSource: createdBy === "user" ? "web" : "mcp",
            id: MessageId.make(`message:settlement:nr:${id}`),
            threadId,
            runId: null,
            nodeId: null,
            role: "user",
            text: id,
            attachments: [],
            streaming: false,
            createdAt: at,
            updatedAt: at,
          },
        });

      const activeFlagged = yield* createThread("nr-active", { needsReply: baseFlag });
      const agentReplied = yield* createThread("nr-agent-msg", { needsReply: baseFlag });
      yield* addUserMessage(agentReplied, "agent-msg", "agent", afterFlag);
      const userReplied = yield* createThread("nr-user-reply", { needsReply: baseFlag });
      yield* addUserMessage(userReplied, "user-reply", "user", afterFlag);
      const dismissed = yield* createThread("nr-dismissed", {
        needsReply: { ...baseFlag, dismissedAt: afterFlag },
      });

      const candidates = yield* store.getSettlementCandidates();
      const shell = yield* store.getShellSnapshot({ location: "active" });
      const byId = new Map(candidates.map((candidate) => [candidate.id, candidate]));

      assert.equal(byId.get(activeFlagged)?.needsReply?.flagNote, "Needs user answer");
      assert.strictEqual(byId.get(agentReplied)?.latestUserAuthoredMessageAt, null);
      assert.equal(
        DateTime.formatIso(byId.get(userReplied)!.latestUserAuthoredMessageAt!),
        DateTime.formatIso(afterFlag),
      );

      const nowMs = DateTime.toEpochMillis(now);
      assert.deepEqual(
        new Set(
          candidates
            .filter((candidate) => isAutoSettlementCandidate(candidate, nowMs))
            .map((candidate) => candidate.id),
        ),
        new Set([userReplied, dismissed]),
      );
      assert.deepEqual(
        new Set(
          shell.threads
            .filter((thread) => isAutoSettlementCandidate(thread, nowMs))
            .map((thread) => thread.id),
        ),
        new Set([userReplied, dismissed]),
      );

      const sql = yield* SqlClient.SqlClient;
      const statements: Array<string> = [];
      const tracer = Tracer.make({
        span(options) {
          const span = new Tracer.NativeSpan(options);
          const end = span.end.bind(span);
          span.end = (endTime, exit) => {
            end(endTime, exit);
            const query = span.attributes.get("db.query.text");
            if (typeof query === "string") statements.push(query);
          };
          return span;
        },
      });
      yield* store.getSettlementCandidates().pipe(Effect.withTracer(tracer));
      const candidateQuery = statements.find((statement) =>
        statement.includes("AS latest_user_authored_message_at"),
      );
      assert.isDefined(candidateQuery);
      const planRows = yield* sql.unsafe<{
        readonly id: number;
        readonly parent: number;
        readonly detail: string;
      }>(`EXPLAIN QUERY PLAN ${candidateQuery}`);
      const messageSubqueries = planRows
        .filter((row) => row.parent === 0 && row.detail.includes("CORRELATED SCALAR SUBQUERY"))
        .map((subquery) =>
          planRows.filter((row) => row.parent === subquery.id).map((row) => row.detail),
        )
        .filter((details) =>
          details.some((detail) =>
            detail.includes("orchestration_v2_projection_messages_latest_user_idx"),
          ),
        );
      assert.equal(messageSubqueries.length, 3);
      for (const details of messageSubqueries) {
        assert.isFalse(details.some((detail) => detail.includes("USE TEMP B-TREE")));
      }
    }).pipe(Effect.provide(layerSql)),
);

const pullRequestLink = (number: number) => ({
  host: "github.com",
  repository: "owner/repository",
  number,
  url: `https://github.com/owner/repository/pull/${number}`,
  source: "manual" as const,
  linkedAt: DateTime.formatIso(old),
  snapshot: null,
  stack: null,
});

it.effect("sql: lists only active threads with pull request links, oldest first", () =>
  Effect.gen(function* () {
    const store = yield* ProjectionStore.ProjectionStoreV2;
    yield* createThread("no-links");
    yield* createThread("empty-links", { pullRequests: [] });
    const archived = yield* createThread("archived-link", {
      archivedAt: old,
      pullRequests: [pullRequestLink(1)],
    });
    const settled = yield* createThread("settled-link", {
      settledOverride: "settled",
      settledAt: old,
      updatedAt: DateTime.subtract(now, { days: 12 }),
      pullRequests: [pullRequestLink(2)],
    });
    const open = yield* createThread("open-link", {
      pullRequests: [pullRequestLink(3), pullRequestLink(4)],
    });

    const statements: Array<string> = [];
    const tracer = Tracer.make({
      span(options) {
        const span = new Tracer.NativeSpan(options);
        const end = span.end.bind(span);
        span.end = (endTime, exit) => {
          end(endTime, exit);
          const query = span.attributes.get("db.query.text");
          if (typeof query === "string") statements.push(query);
        };
        return span;
      },
    });
    const threads = yield* store.getThreadsWithPullRequests().pipe(Effect.withTracer(tracer));
    const withArchived = yield* store
      .getThreadsWithPullRequests(undefined, { includeArchived: true })
      .pipe(Effect.withTracer(tracer));
    const sweepQueries = statements.filter((statement) =>
      statement.includes("FROM orchestration_v2_projection_threads"),
    );
    assert.lengthOf(sweepQueries, 2);
    const sql = yield* SqlClient.SqlClient;
    // Both sweeps walk the pull request index in order instead of scanning and sorting every thread.
    for (const sweepQuery of sweepQueries) {
      const plan = (yield* sql.unsafe<{ readonly detail: string }>(
        `EXPLAIN QUERY PLAN ${sweepQuery}`,
      ))
        .map((row) => row.detail)
        .join("\n");
      assert.include(plan, "orchestration_v2_projection_threads_pull_requests_idx");
      assert.notInclude(plan, "TEMP B-TREE");
    }
    assert.deepEqual(
      threads.map((thread) => [thread.id, thread.settledOverride, thread.pullRequests?.length]),
      [
        [settled, "settled", 1],
        [open, null, 2],
      ],
    );
    assert.deepEqual(
      (yield* store.getThreadsWithPullRequests(open)).map((thread) => thread.id),
      [open],
    );
    assert.deepEqual(
      withArchived.map((thread) => thread.id),
      [settled, archived, open],
    );
  }).pipe(Effect.provide(layerSql)),
);

it.effect("sql: pull request sweeps decode only threads written since the last read", () =>
  Effect.gen(function* () {
    const store = yield* ProjectionStore.ProjectionStoreV2;
    const unchanged = yield* createThread("sweep-unchanged", {
      pullRequests: [pullRequestLink(1)],
    });
    const changed = yield* createThread("sweep-changed", { pullRequests: [pullRequestLink(2)] });
    const archived = yield* createThread("sweep-archived", {
      archivedAt: old,
      pullRequests: [pullRequestLink(3)],
    });
    const byId = (threads: ReadonlyArray<ProjectionStore.ProjectionThreadPullRequests>) =>
      new Map(threads.map((thread) => [thread.id, thread]));

    const first = byId(yield* store.getThreadsWithPullRequests());
    const withArchived = byId(
      yield* store.getThreadsWithPullRequests(undefined, { includeArchived: true }),
    );
    // The other variant reuses rows it shares with the active read.
    assert.strictEqual(withArchived.get(unchanged), first.get(unchanged));
    assert.isDefined(withArchived.get(archived));

    yield* createThread("sweep-changed", {
      pullRequests: [pullRequestLink(2), pullRequestLink(4)],
    });
    const sweepSpans: Array<Tracer.NativeSpan> = [];
    const tracer = Tracer.make({
      span(options) {
        const span = new Tracer.NativeSpan(options);
        if (span.name === "ProjectionStore.getThreadsWithPullRequests") sweepSpans.push(span);
        return span;
      },
    });
    const second = byId(yield* store.getThreadsWithPullRequests().pipe(Effect.withTracer(tracer)));
    assert.deepEqual(
      [
        "orchestration_v2.projection_row_count",
        "orchestration_v2.decode_cache_hit_count",
        "orchestration_v2.decode_cache_miss_count",
      ].map((key) => sweepSpans[0]?.attributes.get(key)),
      [2, 1, 1],
    );
    assert.strictEqual(second.get(unchanged), first.get(unchanged));
    assert.notStrictEqual(second.get(changed), first.get(changed));
    assert.deepEqual(
      second.get(changed)?.pullRequests?.map((link) => link.number),
      [2, 4],
    );
  }).pipe(Effect.provide(layerSql)),
);

it.effect("sql: a subagent thread becomes a candidate once its parent is done", () =>
  Effect.gen(function* () {
    const store = yield* ProjectionStore.ProjectionStoreV2;
    const parent = yield* createThread("subagent-parent");
    const child = yield* createThread("subagent-child", {
      lineage: { parentThreadId: parent, relationshipToParent: "subagent", rootThreadId: parent },
    });
    const ids = () =>
      store.getSettlementCandidates().pipe(Effect.map((rows) => rows.map((row) => row.id)));
    assert.deepEqual(yield* ids(), [parent]);

    const parentThread = yield* store.getThread(parent);
    for (const [type, overrides] of [
      ["thread.settled", { settledOverride: "settled", settledAt: now }],
      ["thread.archived", { archivedAt: now }],
      ["thread.deleted", { deletedAt: now }],
    ] satisfies ReadonlyArray<
      readonly [
        "thread.settled" | "thread.archived" | "thread.deleted",
        Partial<OrchestrationV2AppThread>,
      ]
    >) {
      yield* store.apply({
        id: EventId.make(`event:settlement:subagent-parent:${type}`),
        type,
        threadId: parent,
        occurredAt: now,
        payload: { ...parentThread, ...overrides, updatedAt: now },
      });
      assert.deepEqual(yield* ids(), [child]);
    }
    const orphan = yield* createThread("orphan", {
      lineage: {
        parentThreadId: ThreadId.make("missing-parent"),
        relationshipToParent: "subagent",
        rootThreadId: parent,
      },
    });
    assert.deepEqual(new Set(yield* ids()), new Set([child, orphan]));
  }).pipe(Effect.provide(layerSql)),
);

it.effect("sql: a finished subagent waits for its active parent to hold the result", () =>
  Effect.gen(function* () {
    const store = yield* ProjectionStore.ProjectionStoreV2;
    const parent = yield* createThread("result-parent");
    const child = yield* createThread("result-child", {
      lineage: { parentThreadId: parent, relationshipToParent: "subagent", rootThreadId: parent },
    });
    const ids = () =>
      store.getSettlementCandidates().pipe(Effect.map((rows) => rows.map((row) => row.id)));
    assert.deepEqual(yield* ids(), [parent]);

    const taskId = NodeId.make("node:result-task");
    for (const state of ["pending", "delivered"] as const) {
      yield* store.apply({
        id: EventId.make(`event:settlement:result-task:${state}`),
        type: "subagent.updated",
        threadId: parent,
        nodeId: taskId,
        driver: ProviderDriverKind.make("codex"),
        providerInstanceId,
        occurredAt: now,
        payload: {
          id: taskId,
          threadId: parent,
          runId: null,
          parentNodeId: NodeId.make("node:result-parent"),
          origin: "app_owned",
          createdBy: "agent",
          driver: ProviderDriverKind.make("codex"),
          providerInstanceId,
          providerThreadId: null,
          childThreadId: child,
          nativeTaskRef: null,
          prompt: "Reply PONG",
          title: null,
          model: null,
          completionDelivery: { state, observedByRunId: null },
          status: "completed",
          result: "PONG",
          startedAt: old,
          completedAt: old,
          updatedAt: now,
        },
      });
      if (state === "pending") {
        yield* createRun(child, "completed");
        assert.deepEqual(yield* ids(), [parent]);
      }
    }
    assert.deepEqual(new Set(yield* ids()), new Set([parent, child]));
  }).pipe(Effect.provide(layerSql)),
);

it.effect(
  "sql: mark-unread holds a thread across new runs until a forward visit clears markedUnreadAt",
  () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const eventSink = yield* EventSink.EventSinkV2;
      const threadId = ThreadId.make("thread:settlement:mark-unread-round-trip");
      yield* orchestrator.dispatch({
        type: "thread.create",
        commandId: CommandId.make("create-mark-unread-round-trip"),
        threadId,
        projectId: ProjectId.make("project:settlement"),
        title: "Mark unread round trip",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: null,
        createdBy: "user",
        creationSource: "web",
      });

      const completeTurn = (label: string) =>
        Effect.gen(function* () {
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make(`dispatch-${label}`),
            threadId,
            messageId: MessageId.make(`message-${label}`),
            text: label,
            attachments: [],
            dispatchMode: { type: "defer_start" },
            createdBy: "user",
            creationSource: "web",
          });
          yield* TestClock.adjust("1 second");
          const completedAt = yield* DateTime.now;
          const run = (yield* projections.getThreadProjection(threadId)).runs.at(-1)!;
          yield* eventSink.write({
            events: [
              {
                id: EventId.make(`event:complete-${label}`),
                type: "run.updated",
                threadId,
                runId: run.id,
                occurredAt: completedAt,
                payload: {
                  ...run,
                  status: "completed",
                  startedAt: completedAt,
                  completedAt,
                },
              },
            ],
          });
        });

      const readCandidate = () =>
        projections.getSettlementCandidates(threadId).pipe(Effect.map((rows) => rows[0]));

      yield* completeTurn("turn-1");
      yield* TestClock.adjust("1 second");
      const markedAt = yield* DateTime.now;
      yield* orchestrator.dispatch({
        type: "thread.mark-unread",
        commandId: CommandId.make("mark-unread-1"),
        threadId,
      });

      yield* TestClock.adjust("8 days");
      const afterEightDays = DateTime.toEpochMillis(yield* DateTime.now);
      const markedCandidate = yield* readCandidate();
      assert.isDefined(markedCandidate);
      assert.deepEqual(markedCandidate.markedUnreadAt, markedAt);
      assert.isFalse(isAutoSettlementCandidate(markedCandidate, afterEightDays));
      assert.isNull(
        resolveAutoSettlementAt({
          thread: markedCandidate,
          pullRequest: null,
          nowMs: afterEightDays,
          autoSettleAfterDays: 7,
          autoSettleOnMerge: false,
        }),
      );

      yield* completeTurn("turn-2");
      yield* TestClock.adjust("8 days");
      const afterSecondRun = DateTime.toEpochMillis(yield* DateTime.now);
      const heldAfterNewRun = yield* readCandidate();
      assert.isDefined(heldAfterNewRun);
      assert.deepEqual(heldAfterNewRun.markedUnreadAt, markedAt);
      assert.isFalse(isAutoSettlementCandidate(heldAfterNewRun, afterSecondRun));
      assert.isNull(
        resolveAutoSettlementAt({
          thread: heldAfterNewRun,
          pullRequest: null,
          nowMs: afterSecondRun,
          autoSettleAfterDays: 7,
          autoSettleOnMerge: false,
        }),
      );

      const currentVisit = (yield* projections.getThread(threadId)).lastVisitedAt!;
      yield* orchestrator.dispatch({
        type: "thread.visit",
        commandId: CommandId.make("visit-opens-only"),
        threadId,
        visitedAt: DateTime.formatIso(currentVisit),
        opened: true,
      });
      const afterOpensOnly = yield* readCandidate();
      assert.isDefined(afterOpensOnly);
      assert.deepEqual(afterOpensOnly.markedUnreadAt, markedAt);
      assert.isFalse(isAutoSettlementCandidate(afterOpensOnly, afterSecondRun));

      yield* orchestrator.dispatch({
        type: "thread.visit",
        commandId: CommandId.make("visit-forward"),
        threadId,
        visitedAt: DateTime.formatIso(yield* DateTime.now),
      });
      const visitedCandidate = yield* readCandidate();
      assert.isDefined(visitedCandidate);
      assert.isNull(visitedCandidate.markedUnreadAt);
      assert.isTrue(isAutoSettlementCandidate(visitedCandidate, afterSecondRun));
      assert.isNotNull(
        resolveAutoSettlementAt({
          thread: visitedCandidate,
          pullRequest: null,
          nowMs: afterSecondRun,
          autoSettleAfterDays: 7,
          autoSettleOnMerge: false,
        }),
      );
    }).pipe(Effect.provide(layerOrchestrator)),
);

it.effect(
  "sql: mark-unread holds a thread even when the shell and candidate query pick different runs",
  () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const threadId = ThreadId.make("thread:settlement:held-queue-mark-unread");
      yield* orchestrator.dispatch({
        type: "thread.create",
        commandId: CommandId.make("create-held-queue-mark-unread"),
        threadId,
        projectId: ProjectId.make("project:settlement"),
        title: "Held queue mark unread",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: null,
        createdBy: "user",
        creationSource: "web",
      });
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make("dispatch-held-1"),
        threadId,
        messageId: MessageId.make("message-held-1"),
        text: "First turn",
        attachments: [],
        dispatchMode: { type: "defer_start" },
        createdBy: "user",
        creationSource: "web",
      });
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make("dispatch-held-2"),
        threadId,
        messageId: MessageId.make("message-held-2"),
        text: "Queued follow-up",
        attachments: [],
        dispatchMode: { type: "queue_after_active" },
        createdBy: "user",
        creationSource: "web",
      });
      yield* TestClock.adjust("1 second");
      yield* orchestrator.dispatch({
        type: "thread.stop",
        commandId: CommandId.make("stop-held-1"),
        threadId,
      });
      yield* TestClock.adjust("1 second");
      const markedAt = yield* DateTime.now;
      yield* orchestrator.dispatch({
        type: "thread.mark-unread",
        commandId: CommandId.make("mark-unread-held-queue"),
        threadId,
      });

      yield* TestClock.adjust("8 days");
      const afterEightDays = DateTime.toEpochMillis(yield* DateTime.now);
      const shell = yield* projections.getThreadShell(threadId);
      const [candidate] = yield* projections.getSettlementCandidates(threadId);
      assert.isNotNull(shell);
      assert.isDefined(candidate);
      assert.notEqual(shell.latestRunId, candidate.latestRunId);
      assert.isNotNull(shell.latestRunCompletedAt);
      assert.isNull(candidate.latestRunCompletedAt);
      assert.deepEqual(candidate.markedUnreadAt, markedAt);
      assert.isFalse(isAutoSettlementCandidate(candidate, afterEightDays));
      assert.isNull(
        resolveAutoSettlementAt({
          thread: candidate,
          pullRequest: null,
          nowMs: afterEightDays,
          autoSettleAfterDays: 7,
          autoSettleOnMerge: false,
        }),
      );

      yield* orchestrator.dispatch({
        type: "thread.visit",
        commandId: CommandId.make("visit-held-queue"),
        threadId,
        visitedAt: DateTime.formatIso(yield* DateTime.now),
      });
      const [revisited] = yield* projections.getSettlementCandidates(threadId);
      assert.isDefined(revisited);
      assert.isNull(revisited.markedUnreadAt);
      assert.isTrue(isAutoSettlementCandidate(revisited, afterEightDays));
    }).pipe(Effect.provide(layerOrchestrator)),
);
