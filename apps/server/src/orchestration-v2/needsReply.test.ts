import { describe, expect, it } from "vite-plus/test";
import { it as effectIt } from "@effect/vitest";
import {
  EventId,
  MessageId,
  NodeId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  ThreadId,
  type ModelSelection,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ThreadProjection,
} from "@t3tools/contracts";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import {
  latestVisibleMessageFromProjection,
  parseLatestVisibleMessageJson,
  summarizeLatestVisibleMessageText,
} from "./latestVisibleMessageSummary.ts";

describe("latestVisibleMessageSummary", () => {
  it("preserves both opening decision prompts and trailing questions for long messages", () => {
    const s = summarizeLatestVisibleMessageText(
      `Decision needed: choose which storage path to keep.\n\n${" middle details ".repeat(80)}\n\nShould I proceed with option A?`,
    );
    expect(s.length).toBeLessThanOrEqual(480);
    expect(s).toContain("Decision needed:");
    expect(s).toContain("Should I proceed with option A?");
  });

  it("excludes rolled-back runs and idle compaction messages when building shell previews", () => {
    const rolled = RunId.make("run-rolled-back");
    const summary = latestVisibleMessageFromProjection({
      runs: [
        { id: rolled, status: "rolled_back" } as OrchestrationV2ThreadProjection["runs"][number],
      ],
      messages: [
        {
          id: MessageId.make("m-keep"),
          role: "assistant",
          text: "Which branch should I target?",
          runId: null,
          updatedAt: DateTime.makeUnsafe("2026-11-25T10:00:00.000Z"),
        } as OrchestrationV2ThreadProjection["messages"][number],
        {
          id: MessageId.make("m-rolled-back"),
          role: "assistant",
          text: "Rolled back output",
          runId: rolled,
          updatedAt: DateTime.makeUnsafe("2026-11-25T10:05:00.000Z"),
        } as OrchestrationV2ThreadProjection["messages"][number],
      ],
    });
    expect(summary?.id).toBe("m-keep");
    expect(summary?.text).toBe("Which branch should I target?");
  });

  it("parses compact SQL head/tail JSON payloads accurately", () => {
    const parse = (id: string, head: string, tail: string, len: number) =>
      parseLatestVisibleMessageJson(
        JSON.stringify({
          id,
          role: "assistant",
          updatedAt: "2026-11-25T10:00:00.000Z",
          head,
          tail,
          len,
        }),
      );
    expect(parse("msg-1", "Ready to deploy?", "Ready to deploy?", 16)?.text).toBe(
      "Ready to deploy?",
    );
    const long = parse(
      "msg-2",
      `Decision needed: pick one. ${"a".repeat(213)}`,
      `${"b".repeat(210)} Should I continue?`,
      2000,
    );
    expect(long?.text).toContain("Decision needed:");
    expect(long?.text).toContain("Should I continue?");
    expect(long!.text.length).toBeLessThanOrEqual(480);
  });

  const testLayer = ProjectionStore.layer.pipe(
    Layer.provide(NodeCrypto.layerDigest),
    Layer.provide(SqlitePersistence.layerMemory),
  );

  effectIt.layer(testLayer)("SQLite shell queries", (itSql) => {
    itSql.effect("reads latestVisibleMessage and needsReply through SQLite shell queries", () =>
      Effect.gen(function* () {
        const provider = ProviderInstanceId.make("codex");
        const modelSelection: ModelSelection = { instanceId: provider, model: "gpt-5.4" };
        const threadId = ThreadId.make("thread:needs-reply-sql");
        const rolledRun = RunId.make("run:needs-reply-sql:rolled-back");
        const rootNode = NodeId.make("node:needs-reply-sql:rolled-back");
        const [t0, t1, t2, t3] = [0, 1, 2, 3].map((m) =>
          DateTime.makeUnsafe(`2026-11-25T10:0${m}:00.000Z`),
        ) as [DateTime.Utc, DateTime.Utc, DateTime.Utc, DateTime.Utc];
        const store = yield* ProjectionStore.ProjectionStoreV2;

        const baseThread = {
          createdBy: "user" as const,
          creationSource: "web" as const,
          id: threadId,
          projectId: ProjectId.make("project:needs-reply-sql"),
          title: "SQLite shell regression",
          providerInstanceId: provider,
          modelSelection,
          runtimeMode: "full-access" as const,
          interactionMode: "default" as const,
          branch: null,
          worktreePath: null,
          activeProviderThreadId: null,
          lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: threadId },
          forkedFrom: null,
          createdAt: t0,
          updatedAt: t0,
          archivedAt: null,
          settledOverride: null,
          settledAt: null,
          lastVisitedAt: null,
          deletedAt: null,
        };
        const msg = (
          id: string,
          text: string,
          at: DateTime.Utc,
          runId: RunId | null = null,
          nodeId: NodeId | null = null,
        ) => ({
          id: MessageId.make(id),
          threadId,
          runId,
          nodeId,
          role: "assistant" as const,
          text,
          attachments: [],
          streaming: false,
          createdBy: "agent" as const,
          creationSource: "web" as const,
          createdAt: at,
          updatedAt: at,
        });
        const ev = (
          id: string,
          type: OrchestrationV2DomainEvent["type"],
          occurredAt: DateTime.Utc,
          payload: unknown,
          extra = {},
        ) =>
          ({
            id: EventId.make(id),
            type,
            threadId,
            occurredAt,
            payload,
            ...extra,
          }) as OrchestrationV2DomainEvent;

        for (const event of [
          ev("event:needs-reply-sql:thread", "thread.created", t0, baseThread),
          ev(
            "event:needs-reply-sql:msg-visible",
            "message.updated",
            t1,
            msg("msg:visible", "Should I ship the build?", t1),
          ),
          ev(
            "event:needs-reply-sql:run-rolled-back",
            "run.created",
            t2,
            {
              id: rolledRun,
              threadId,
              ordinal: 1,
              providerInstanceId: provider,
              modelSelection,
              providerThreadId: null,
              userMessageId: MessageId.make("msg:user-trigger"),
              rootNodeId: rootNode,
              activeAttemptId: null,
              status: "rolled_back",
              requestedAt: t2,
              startedAt: t2,
              completedAt: t2,
              checkpointId: null,
              contextHandoffId: null,
            },
            {
              runId: rolledRun,
              nodeId: rootNode,
              driver: ProviderDriverKind.make("codex"),
              providerInstanceId: provider,
            },
          ),
          ev(
            "event:needs-reply-sql:msg-rolled-back",
            "message.updated",
            t2,
            msg("msg:rolled-back", "Rolled back draft", t2, rolledRun, rootNode),
            { runId: rolledRun },
          ),
          ev("event:needs-reply-sql:flagged", "thread.needs-reply-flagged", t3, {
            ...baseThread,
            updatedAt: t3,
            needsReply: {
              flaggedAt: t3,
              flagSource: "user",
              flagNote: "Check release notes",
              dismissedAt: null,
              dismissedMessageId: null,
            },
          }),
        ]) {
          yield* store.apply(event);
        }

        const snapshot = yield* store.getShellSnapshot();
        for (const shell of [
          snapshot.threads.find((r) => r.id === threadId),
          yield* store.getThreadShell(threadId),
        ]) {
          expect(shell?.latestVisibleMessage?.id).toBe("msg:visible");
          expect(shell?.latestVisibleMessage?.text).toBe("Should I ship the build?");
          expect(shell?.needsReply?.flaggedAt).toEqual(t3);
          expect(shell?.needsReply?.flagNote).toBe("Check release notes");
        }

        yield* store.apply(
          ev("event:needs-reply-sql:dismissed", "thread.needs-reply-dismissed", t3, {
            ...baseThread,
            updatedAt: t3,
            needsReply: {
              flaggedAt: null,
              flagSource: null,
              flagNote: null,
              dismissedAt: t3,
              dismissedMessageId: MessageId.make("msg:visible"),
            },
          }),
        );
        const after = yield* store.getThreadShell(threadId);
        expect(after?.needsReply?.flaggedAt).toBeNull();
        expect(after?.needsReply?.dismissedMessageId).toBe("msg:visible");
      }),
    );
  });
});
