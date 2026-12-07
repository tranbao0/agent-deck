import {
  CheckpointId,
  CheckpointRef,
  CheckpointScopeId,
  MessageId,
  ContextHandoffId,
  ProviderThreadId,
  ProviderTurnId,
  NodeId,
  EventId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderSessionId,
  RunAttemptId,
  ThreadId,
  TurnItemId,
  type ModelSelection,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2ThreadStreamItem,
  OrchestrationV2TurnItem,
  OrchestrationV2TurnItemJson,
} from "@t3tools/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import { coalesceLiveUpdatedEvents } from "./ThreadLiveEventCoalescer.ts";
import {
  makeLiveBodyDeduper,
  projectTurnItemForWire,
  projectTurnItemForDetail,
  projectDomainEventForWire,
} from "./WireProjection.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import { threadShellFromProjection } from "./ProjectionStore.ts";

const decodeTurnItem = Schema.decodeUnknownSync(OrchestrationV2TurnItem);
const encodeTurnItemJson = Schema.encodeSync(OrchestrationV2TurnItemJson);
const decodeTurnItemJson = Schema.decodeUnknownSync(OrchestrationV2TurnItemJson);

const base = {
  id: TurnItemId.make("tool-1"),
  type: "dynamic_tool" as const,
  threadId: ThreadId.make("thread-1"),
  runId: null,
  nodeId: null,
  providerThreadId: null,
  providerTurnId: null,
  nativeItemRef: null,
  parentItemId: null,
  ordinal: 1,
  status: "completed" as const,
  title: "MCP tool",
  toolName: "mcp__github__fetch_pr",
  input: { pr: 42 },
  startedAt: DateTime.makeUnsafe("2026-08-13T00:00:00.000Z"),
  completedAt: DateTime.makeUnsafe("2026-08-13T00:00:01.000Z"),
  updatedAt: DateTime.makeUnsafe("2026-08-13T00:00:01.000Z"),
};

describe("orchestration V2 wire projection", () => {
  it("keeps copied handoff transcripts out of activity items and live events", () => {
    const item = {
      ...base,
      type: "handoff" as const,
      contextHandoffId: ContextHandoffId.make("handoff:wire"),
      fromProviderThreadIds: [],
      toProviderThreadId: ProviderThreadId.make("target"),
      fromProviderInstanceIds: [],
      toProviderInstanceId: ProviderInstanceId.make("codex"),
      strategy: "full_thread_summary" as const,
      summary: "PRIVATE_HANDOFF_TRANSCRIPT",
    };
    const projected = projectTurnItemForWire(item);
    expect(projected).not.toHaveProperty("summary");
    expect(decodeTurnItem(projected)).toMatchObject({ contextHandoffId: item.contextHandoffId });
    const event = {
      id: EventId.make("handoff:wire"),
      type: "turn-item.updated" as const,
      threadId: base.threadId,
      occurredAt: base.updatedAt,
      payload: item,
    };
    expect(JSON.stringify(projectDomainEventForWire(event))).not.toContain(item.summary);
    expect(item.summary).toBe("PRIVATE_HANDOFF_TRANSCRIPT");
  });

  it("keeps transcript bodies out of shell rows", () => {
    const now = DateTime.makeUnsafe("2026-08-13T00:00:00.000Z");
    const threadId = ThreadId.make("thread-shell-budget");
    const projection = {
      thread: {
        createdBy: "user",
        creationSource: "web",
        id: threadId,
        projectId: ProjectId.make("project-shell-budget"),
        title: "Shell payload budget",
        providerInstanceId: ProviderInstanceId.make("codex"),
        modelSelection: null,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: null,
        lineage: {
          parentThreadId: null,
          relationshipToParent: null,
          rootThreadId: threadId,
        },
        forkedFrom: null,
        activeProviderThreadId: null,
        createdAt: now,
        updatedAt: now,
        archivedAt: null,
        settledOverride: null,
        settledAt: null,
        deletedAt: null,
      },
      runs: [],
      attempts: [],
      runtimeRequests: [],
      messages: [
        {
          id: MessageId.make("message-shell-budget"),
          role: "assistant",
          text: "x".repeat(1_000_000),
          updatedAt: now,
        },
      ],
      providerSessions: [],
      providerThreads: [],
      turnItems: [],
      visibleTurnItems: [],
      plans: [],
      updatedAt: now,
    } as unknown as OrchestrationV2ThreadProjection;

    const shell = threadShellFromProjection(projection);

    expect(shell.latestVisibleMessage).not.toBeNull();
    expect(shell.latestVisibleMessage!.text.length).toBeLessThanOrEqual(360);
    expect(JSON.stringify(shell).length).toBeLessThan(2_000);
  });

  it("omits even small dynamic tool results while retaining input", () => {
    const item = { ...base, output: { ok: true } } satisfies OrchestrationV2TurnItem;
    expect(projectTurnItemForWire(item)).toEqual({ ...base, outputOmitted: true });
    expect(item.output).toEqual({ ok: true });
  });

  it("uses encoded JSON bytes for strings near the dynamic-value limit", () => {
    const small = '"'.repeat(8_191);
    const large = '"'.repeat(8_192);
    const smallItem = { ...base, input: small };
    expect(projectTurnItemForWire(smallItem)).toEqual(smallItem);
    const projected = projectTurnItemForWire({ ...base, input: large });
    expect(projected.type === "dynamic_tool" ? projected.input : null).toEqual({
      summary: '"'.repeat(159) + "…",
      truncated: true,
    });

    const boundary = projectTurnItemForWire({
      ...base,
      input: { text: "a".repeat(149) + "😀" + "b".repeat(17_000) },
    });
    expect(boundary.type === "dynamic_tool" ? boundary.input : null).toEqual({
      summary: '{"text":"' + "a".repeat(149) + "…",
      truncated: true,
    });
  });

  it("marks truncated command notices while preserving their detail on demand", () => {
    const detail = `printf '${"é".repeat(20_000)}'`;
    const item = {
      ...base,
      type: "notification",
      source: { kind: "command" },
      outcome: "completed",
      summary: "Command finished",
      detail,
    } satisfies OrchestrationV2TurnItem;
    const projected = decodeTurnItem(
      decodeTurnItemJson(encodeTurnItemJson(projectTurnItemForWire(item))),
    );

    expect(projected).toMatchObject({
      detailTruncated: true,
      detail: expect.stringContaining("… output truncated for transport"),
    });
    expect(projectTurnItemForWire(projected)).toEqual(projected);
    expect(projectTurnItemForDetail(item)).toEqual(item);
    const short = { ...item, detail: "printf ok" };
    expect(projectTurnItemForWire(short)).toBe(short);
  });

  it("leaves a screenshot's bytes out of the fetched tool output", () => {
    const data = "A".repeat(600_000);
    const item = {
      ...base,
      type: "dynamic_tool" as const,
      toolName: "mcp__t3-code__device_screenshot",
      input: { deviceId: "phone" },
      output: {
        content: [{ type: "image", source: { type: "base64", media_type: "image/png", data } }],
      },
    };
    expect(projectTurnItemForDetail(item)).toMatchObject({
      output: { content: [{ type: "image", mimeType: "image/png" }] },
    });
    expect(item.output.content[0]?.source.data).toBe(data);

    const t3McpApp = {
      attachmentId: "app-html",
      server: "repro",
      tool: "chart",
      resourceUri: "ui://repro/chart",
    };
    const text = { type: "text", text: "Rendered chart" };
    const appItem = {
      ...item,
      toolName: "repro.chart",
      output: {
        t3McpApp,
        result: { content: [text, { type: "image", mimeType: "image/png", data }] },
      },
    };
    expect(projectTurnItemForDetail(appItem)).toMatchObject({
      output: { t3McpApp, result: { content: [text, { type: "image", mimeType: "image/png" }] } },
    });
    const largeOutput = projectTurnItemForDetail(appItem);
    expect(
      JSON.stringify(largeOutput.type === "dynamic_tool" ? largeOutput.output : null),
    ).not.toContain(data);

    const smallApp = {
      t3McpApp,
      result: { content: [text, { type: "image", mimeType: "image/png", data: "iVBORw0KGgo=" }] },
    };
    expect(projectTurnItemForDetail({ ...appItem, output: smallApp })).toMatchObject({
      output: smallApp,
    });

    const forged = projectTurnItemForDetail({
      ...appItem,
      output: { t3McpApp: { ...t3McpApp, resourceUri: data }, result: { content: [text] } },
    });
    expect(
      JSON.stringify(forged.type === "dynamic_tool" ? forged.output : null).length,
    ).toBeLessThan(270_000);
  });

  it("keeps failure evidence without retaining command output", () => {
    const item = {
      ...base,
      type: "command_execution" as const,
      input: "cat missing-file",
      output: "cat: missing-file: No such file or directory",
    };
    const projected = projectTurnItemForWire(item);
    expect(projected).not.toHaveProperty("output");
    expect(projected).toMatchObject({ outputIndicatesFailure: true });
    expect(projectTurnItemForWire(projected)).toEqual(projected);
    expect(projectTurnItemForWire({ ...item, output: "", exitCode: 2 })).toMatchObject({
      outputIndicatesFailure: true,
      exitCode: 2,
    });
  });

  it.each(["logs/app.log:12: Error: ENOENT: no such file or directory"])(
    "trusts a zero exit code over failure text in the output: %s",
    (output) => {
      const projected = projectTurnItemForWire({
        ...base,
        type: "command_execution" as const,
        input: "rg -n error logs fixtures",
        output,
        exitCode: 0,
      });
      expect(projected).not.toHaveProperty("outputIndicatesFailure");
      expect(projected).toMatchObject({ exitCode: 0, outputOmitted: true });
    },
  );

  it("omits inline file bodies but preserves file identity and change counts", () => {
    const item = {
      ...base,
      type: "file_change" as const,
      fileName: "src/main.ts",
      additions: 3,
      deletions: 1,
      diffStr: "+new code",
      oldStr: "old code",
      newStr: "new code",
    };
    const projected = projectTurnItemForWire(item);
    expect(projected).not.toHaveProperty("diffStr");
    expect(projected).not.toHaveProperty("oldStr");
    expect(projected).not.toHaveProperty("newStr");
    expect(projected).toMatchObject({ fileName: "src/main.ts", additions: 3, deletions: 1 });
    expect(item.diffStr).toBe("+new code");
    expect(projectTurnItemForDetail(item)).toMatchObject({ diffStr: "+new code" });
    expect(projectTurnItemForDetail(item)).not.toHaveProperty("oldStr");
    expect(projectTurnItemForDetail(item)).not.toHaveProperty("newStr");
    const { diffStr: _diff, ...contentOnly } = item;
    expect(projectTurnItemForDetail(contentOnly)).toMatchObject({
      oldStr: "old code",
      newStr: "new code",
    });
    expect(projectTurnItemForWire(contentOnly)).not.toHaveProperty("newStr");
    const failed = projectTurnItemForWire({
      ...item,
      status: "failed",
      diffStr: "String to replace not found",
    });
    expect(failed).toMatchObject({ diffStr: "String to replace not found" });
    expect(failed).not.toHaveProperty("newStr");
  });

  it("retains only result identities and failure metadata in live tool events", () => {
    const output = {
      isError: true,
      structuredContent: { threadId: "child-thread", messageId: "message", text: "PRIVATE_BODY" },
      content: [{ type: "text", text: "PRIVATE_BODY" }],
    };
    const event = {
      id: EventId.make("result-event"),
      type: "turn-item.updated" as const,
      threadId: base.threadId,
      occurredAt: base.updatedAt,
      payload: { ...base, output },
    };
    const projected = projectDomainEventForWire(event);
    expect(projected.payload).toMatchObject({
      output: { isError: true, threadId: "child-thread", messageId: "message" },
    });
    expect(JSON.stringify(projected)).not.toContain("PRIVATE_BODY");
    expect(event.payload.output).toBe(output);
    expect(projectDomainEventForWire(projected)).toEqual(projected);
  });
});

describe("live body deduper", () => {
  const at = base.updatedAt;
  const messageId = MessageId.make("message-live");
  const event = (
    sequence: number,
    rest: Pick<OrchestrationV2DomainEvent, "type" | "payload">,
  ): Extract<OrchestrationV2ThreadStreamItem, { kind: "event" }> => ({
    kind: "event",
    sequence,
    event: {
      id: EventId.make(`event-${sequence}`),
      threadId: base.threadId,
      occurredAt: at,
      ...rest,
    } as OrchestrationV2DomainEvent,
  });
  const message = (sequence: number, text: string) =>
    event(sequence, {
      type: "message.updated",
      payload: {
        id: messageId,
        threadId: base.threadId,
        runId: null,
        nodeId: null,
        role: "assistant",
        text,
        attachments: [],
        streaming: true,
        createdBy: "agent",
        creationSource: "provider",
        createdAt: at,
        updatedAt: at,
      },
    });
  const reply = (sequence: number, text: string) =>
    event(sequence, {
      type: "turn-item.updated",
      payload: {
        ...base,
        status: "running",
        type: "assistant_message",
        messageId,
        text,
        streaming: true,
      },
    });
  const payloadOf = (item: OrchestrationV2ThreadStreamItem) =>
    item.kind === "event" ? item.event.payload : undefined;

  it("blanks a reply that repeats the message delivered before it, after coalescing", () => {
    const delivered = coalesceLiveUpdatedEvents([
      message(1, "a"),
      reply(2, "a"),
      message(3, "ab"),
      reply(4, "ab"),
    ]).map(makeLiveBodyDeduper());

    expect(
      delivered.map((item) => [item.kind === "event" && item.sequence, payloadOf(item)]),
    ).toEqual([
      [3, message(3, "ab").event.payload],
      [4, { ...reply(4, "ab").event.payload, text: "", textOmitted: true }],
    ]);
  });

  it("caps a large checkpoint's files for the wire and still dedupes its item", () => {
    const files = Array.from({ length: 250 }, (_, index) => ({
      path: `vendor/file-${index}.ts`,
      kind: "modified",
      additions: 2,
      deletions: 1,
    }));
    const checkpointId = CheckpointId.make("checkpoint-large");
    const scopeId = CheckpointScopeId.make("scope-large");
    const captured = event(1, {
      type: "checkpoint.captured",
      payload: {
        id: checkpointId,
        threadId: base.threadId,
        scopeId,
        runId: null,
        nodeId: NodeId.make("node-large"),
        parentCheckpointId: null,
        ordinalWithinScope: 1,
        appRunOrdinal: null,
        ref: CheckpointRef.make("refs/t3/checkpoints/large"),
        status: "ready",
        files,
        capturedAt: at,
      },
    });
    const item = event(2, {
      type: "turn-item.updated",
      payload: { ...base, type: "checkpoint", checkpointId, scopeId, files },
    });
    const dedupe = makeLiveBodyDeduper();
    const [record, card] = [captured, item].map((streamed) =>
      dedupe({ ...streamed, event: projectDomainEventForWire(streamed.event) }),
    );

    const filesTotal = { count: 250, additions: 500, deletions: 250 };
    expect(payloadOf(record!)).toMatchObject({ files: files.slice(0, 200), filesTotal });
    expect(payloadOf(card!)).toMatchObject({ files: [], filesOmitted: true, filesTotal });
  });

  it("ships a reply whole when its message arrives after it", () => {
    const first = reply(1, "a");
    expect([first, message(2, "a")].map(makeLiveBodyDeduper())[0]).toBe(first);
  });
});

describe("thread shell contextUsage projection", () => {
  const ts = (m: number) => DateTime.makeUnsafe(`2026-11-28T10:0${m}:00.000Z`);
  const [t0, t1, t2] = [ts(0), ts(1), ts(2)];
  const baseId = ThreadId.make("thread-context-usage");
  const projectId = ProjectId.make("project:context-sql");
  const u = (usedTokens: number, maxTokens: number) => ({ usedTokens, maxTokens });
  const tu = (usedTokens: number, m: number, extra = {}) => ({
    usedTokens,
    maxTokens: 272_000,
    updatedAt: `2026-11-28T10:0${m}:00.000Z`,
    ...extra,
  });
  const makeThread = (
    id: ThreadId,
    provider: string,
    model: string,
    active: ProviderThreadId | null = null,
  ) => {
    const providerInstanceId = ProviderInstanceId.make(provider);
    const modelSelection: ModelSelection = { instanceId: providerInstanceId, model };
    return {
      createdBy: "user" as const,
      creationSource: "web" as const,
      id,
      projectId,
      title: `Thread ${id}`,
      providerInstanceId,
      modelSelection,
      runtimeMode: "full-access" as const,
      interactionMode: "default" as const,
      branch: null,
      worktreePath: null,
      activeProviderThreadId: active,
      lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: id },
      forkedFrom: null,
      createdAt: t0,
      updatedAt: t0,
      archivedAt: null,
      settledOverride: null,
      settledAt: null,
      lastVisitedAt: null,
      deletedAt: null,
    };
  };
  const makePt = (
    id: ProviderThreadId,
    provider: string,
    contextUsage: { usedTokens: number; maxTokens: number } | null,
    extra: Record<string, unknown> = {},
  ) =>
    ({
      id,
      providerSessionId: ProviderSessionId.make(`ps:${id}`),
      providerInstanceId: ProviderInstanceId.make(provider),
      driver: ProviderDriverKind.make(provider),
      appThreadId: baseId,
      ownerNodeId: null,
      nativeThreadRef: null,
      nativeConversationHeadRef: null,
      status: "active",
      firstRunOrdinal: 1,
      lastRunOrdinal: 1,
      handoffIds: [],
      forkedFrom: null,
      contextUsage,
      createdAt: t0,
      updatedAt: t0,
      ...extra,
    }) as unknown as OrchestrationV2ThreadProjection["providerThreads"][number];
  const makeTurn = (
    id: string,
    providerThreadId: ProviderThreadId,
    ordinal: number,
    tokenUsage: Record<string, unknown>,
    at = t1,
  ) =>
    ({
      id: ProviderTurnId.make(id),
      providerThreadId,
      nodeId: NodeId.make(`node:${id}`),
      runAttemptId: RunAttemptId.make(`attempt:${id}`),
      nativeTurnRef: null,
      ordinal,
      status: "completed",
      startedAt: at,
      completedAt: at,
      tokenUsage,
    }) as unknown as OrchestrationV2ThreadProjection["providerTurns"][number];
  const makeProj = (
    active: ProviderThreadId | null,
    providerThreads: OrchestrationV2ThreadProjection["providerThreads"],
    providerTurns: OrchestrationV2ThreadProjection["providerTurns"] = [],
  ) =>
    ({
      thread: makeThread(baseId, "codex", "gpt-5.4", active),
      runs: [],
      attempts: [],
      runtimeRequests: [],
      messages: [],
      providerSessions: [],
      providerThreads,
      providerTurns,
      turnItems: [],
      visibleTurnItems: [],
      plans: [],
      updatedAt: t0,
    }) as unknown as OrchestrationV2ThreadProjection;

  it("projects active provider thread contextUsage and ignores retired provider threads", () => {
    const active = ProviderThreadId.make("pt-active");
    const pts = [
      makePt(ProviderThreadId.make("pt-retired"), "claudeAgent", u(240_000, 200_000)),
      makePt(active, "antigravity", u(48_000, 1_000_000)),
    ];
    expect(threadShellFromProjection(makeProj(active, pts)).contextUsage).toEqual(
      u(48_000, 1_000_000),
    );
  });

  it("falls back to the latest active-provider turn tokenUsage for Codex and isolates retired turns", () => {
    const retired = ProviderThreadId.make("pt-old-codex");
    const active = ProviderThreadId.make("pt-new-codex");
    const pts = [
      makePt(retired, "claudeAgent", u(195_000, 200_000)),
      makePt(active, "codex", null),
    ];
    const turns = [
      makeTurn("turn-retired", retired, 1, tu(250_000, 5)),
      makeTurn("turn-active-1", active, 1, tu(64_000, 1)),
      makeTurn(
        "turn-active-2",
        active,
        2,
        tu(142_000, 3, { inputTokens: 140_000, outputTokens: 2_000 }),
      ),
    ];
    expect(threadShellFromProjection(makeProj(active, pts, turns)).contextUsage).toEqual({
      usedTokens: 142_000,
      maxTokens: 272_000,
      inputTokens: 140_000,
      outputTokens: 2_000,
    });
  });

  it("returns null contextUsage when activeProviderThreadId is null even if retired threads have usage", () => {
    const retired = ProviderThreadId.make("pt-retired-only");
    const proj = makeProj(
      null,
      [makePt(retired, "claudeAgent", u(180_000, 200_000))],
      [
        makeTurn("turn-retired-only", retired, 1, {
          ...u(180_000, 200_000),
          updatedAt: "2026-11-28T10:02:00.000Z",
        }),
      ],
    );
    expect(threadShellFromProjection(proj).contextUsage).toBeNull();
  });

  const testLayer = ProjectionStore.layer.pipe(
    Layer.provide(NodeCrypto.layerDigest),
    Layer.provide(SqlitePersistence.layerMemory),
  );

  it.layer(testLayer)("SQLite shell snapshot contextUsage", (itSql) => {
    itSql.effect(
      "projects provider-thread contextUsage and Codex turn tokenUsage fallback without retired leaks",
      () =>
        Effect.gen(function* () {
          const store = yield* ProjectionStore.ProjectionStoreV2;
          const codexId = ThreadId.make("thread:codex-sql");
          const claudeId = ThreadId.make("thread:claude-sql");
          const codexPt = ProviderThreadId.make("pt:active-codex");
          let seq = 0;
          const send = (
            type: OrchestrationV2DomainEvent["type"],
            threadId: ThreadId,
            occurredAt: DateTime.Utc,
            payload: unknown,
          ) =>
            store.apply({
              id: EventId.make(`ev:${++seq}`),
              type,
              threadId,
              occurredAt,
              payload,
            } as OrchestrationV2DomainEvent);

          yield* send("thread.created", codexId, t0, makeThread(codexId, "codex", "gpt-5.4"));
          const retiredPt = makePt(
            ProviderThreadId.make("pt:retired-claude"),
            "claudeAgent",
            u(210_000, 200_000),
            { appThreadId: codexId, status: "closed" },
          );
          const activeCodex = makePt(codexPt, "codex", null, {
            appThreadId: codexId,
            firstRunOrdinal: 2,
            lastRunOrdinal: 2,
            createdAt: t1,
            updatedAt: t1,
          });
          yield* send("provider-thread.updated", codexId, t0, retiredPt);
          yield* send("provider-thread.updated", codexId, t1, activeCodex);
          yield* send(
            "provider-turn.updated",
            codexId,
            t1,
            makeTurn("codex-1", codexPt, 1, tu(55_000, 1), t1),
          );
          yield* send(
            "provider-turn.updated",
            codexId,
            t2,
            makeTurn("codex-2", codexPt, 2, tu(168_000, 2), t2),
          );
          yield* send(
            "thread.created",
            claudeId,
            t0,
            makeThread(claudeId, "claudeAgent", "claude-sonnet-4-6"),
          );
          const activeClaude = makePt(
            ProviderThreadId.make("pt:active-claude"),
            "claudeAgent",
            u(120_000, 200_000),
            { appThreadId: claudeId, createdAt: t1, updatedAt: t1 },
          );
          yield* send("provider-thread.updated", claudeId, t1, activeClaude);

          const snap = yield* store.getShellSnapshot();
          expect(snap.threads.find((t) => t.id === codexId)?.contextUsage).toEqual(
            u(168_000, 272_000),
          );
          expect((yield* store.getThreadShell(codexId))?.contextUsage).toEqual(u(168_000, 272_000));
          expect(snap.threads.find((t) => t.id === claudeId)?.contextUsage).toEqual(
            u(120_000, 200_000),
          );
        }),
    );
  });
});
