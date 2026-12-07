import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";
import {
  classifyDashboardThread,
  countDashboardThreadBuckets,
  detectOpenQuestion,
  extractPreviewLine,
  hasActiveManualNeedsReplyFlag,
  resolveThreadNeedsReply,
  sortDashboardThreads,
  type DashboardClassificationInput,
  type DashboardThreadBucket,
} from "./needsReply.ts";

const NOW = Date.parse("2026-11-25T12:00:00.000Z");
const T = (hm: string) => `2026-11-25T${hm}:00.000Z`;
const msg = (id: string, text: string, updatedAt = T("11:05")) => ({
  id,
  role: "assistant" as const,
  text,
  updatedAt,
});
const makeThread = (
  overrides: Partial<DashboardClassificationInput> = {},
): DashboardClassificationInput => ({
  id: "thread-1",
  settledOverride: null,
  interactionMode: "default",
  hasActionableProposedPlan: false,
  status: "completed",
  runtimeStatus: "completed",
  latestUserAuthoredMessageAt: T("11:00"),
  latestVisibleMessage: msg("msg-1", "Completed the refactor and verified the tests."),
  pinnedAt: null,
  updatedAt: T("11:05"),
  lastVisitedAt: T("11:10"),
  latestRunStatus: "completed",
  latestRunCompletedAt: T("11:05"),
  ...overrides,
});
const sortable = (id: string, bucket: DashboardThreadBucket, time: string, pinned = false) => ({
  id,
  pinned,
  bucket,
  lastActiveAt: time,
  updatedAt: time,
});

describe("detectOpenQuestion", () => {
  it("detects trailing questions and top-of-message decision prompts", () => {
    expect(detectOpenQuestion("Both options pass. Which approach should I use?")).toBe(true);
    expect(detectOpenQuestion("Decision needed: choose modal or inline drawer.")).toBe(true);
    expect(detectOpenQuestion("Action for you: review the migration plan before I push.")).toBe(
      true,
    );
  });

  it("ignores question marks inside code blocks and URLs", () => {
    expect(
      detectOpenQuestion(
        "Updated the endpoint.\n```ts\nconst ok = ready ? true : false;\n```\nSee https://example.com/docs?tab=api for details.",
      ),
    ).toBe(false);
    expect(detectOpenQuestion("All unit tests pass cleanly.")).toBe(false);
  });
});

describe("extractPreviewLine", () => {
  it("surfaces the decision line or question when preferQuestion is true", () => {
    const text = "I checked both files.\n\nWhich layout do you want to keep?";
    expect(extractPreviewLine(text, true)).toBe("Which layout do you want to keep?");
    expect(extractPreviewLine(text, false)).toBe("I checked both files.");
  });
});

describe("resolveThreadNeedsReply & classifyDashboardThread", () => {
  it("persists needs_reply after visiting, clears on dismiss for that message, and re-triggers on a newer question", () => {
    const asked = makeThread({
      lastVisitedAt: T("11:30"),
      latestVisibleMessage: msg("msg-q1", "Should I merge this branch now?"),
    });
    expect(classifyDashboardThread(asked, NOW)).toMatchObject({
      bucket: "needs_reply",
      needsReplyReason: "question",
      canDismiss: true,
    });
    const dismissed = { dismissedAt: T("11:31"), dismissedMessageId: "msg-q1" };
    expect(classifyDashboardThread({ ...asked, needsReply: dismissed }, NOW).bucket).toBe(
      "inactive",
    );
    expect(
      classifyDashboardThread(
        {
          ...asked,
          needsReply: dismissed,
          latestVisibleMessage: msg("msg-q2", "Do you want me to tag a release too?", T("11:40")),
        },
        NOW,
      ),
    ).toMatchObject({ bucket: "needs_reply", needsReplyReason: "question" });
  });

  it("clears needs_reply when user sends a reply or thread is settled", () => {
    const flagged = makeThread({
      needsReply: {
        flaggedAt: T("11:06"),
        flagSource: "agent",
        flagNote: "Pick a deployment target",
      },
    });
    expect(classifyDashboardThread(flagged, NOW)).toMatchObject({
      bucket: "needs_reply",
      needsReplyReason: "agent",
      preview: "Pick a deployment target",
      canDismiss: true,
    });
    expect(
      classifyDashboardThread({ ...flagged, latestUserAuthoredMessageAt: T("11:07") }, NOW).bucket,
    ).toBe("inactive");
    expect(classifyDashboardThread({ ...flagged, settledOverride: "settled" }, NOW)).toMatchObject({
      bucket: "inactive",
      settled: true,
    });
  });

  it("treats background work and thread-wait as Waiting instead of Done", () => {
    expect(
      classifyDashboardThread(
        makeThread({
          runtimeStatus: "idle",
          lastVisitedAt: null,
          pendingBackgroundTasks: [{ kind: "subagent", taskId: "sub-1", awaited: true }],
        }),
        NOW,
      ),
    ).toMatchObject({ bucket: "working", statusLabel: "Waiting" });
    expect(
      resolveThreadNeedsReply(
        makeThread({ status: "running", activityRunStatus: "running", blockedOnThreadWait: true }),
      ),
    ).toMatchObject({ isWorking: true, isWaiting: true, statusLabel: "Waiting" });
  });

  it("sorts Pinned -> Needs reply -> Done -> Working -> Inactive with newest first", () => {
    const sorted = sortDashboardThreads([
      sortable("inactive", "inactive", T("11:59")),
      sortable("working", "working", T("11:50")),
      sortable("done", "done", T("11:40")),
      sortable("reply-older", "needs_reply", T("11:10")),
      sortable("reply-newer", "needs_reply", T("11:20")),
      sortable("pinned", "inactive", T("10:00"), true),
    ]);
    expect(sorted.map((x) => x.id)).toEqual([
      "pinned",
      "reply-newer",
      "reply-older",
      "done",
      "working",
      "inactive",
    ]);
    expect(countDashboardThreadBuckets(sorted)).toEqual({
      needsReply: 2,
      done: 1,
      working: 1,
      inactive: 2,
      total: 6,
    });
  });

  it("anchors working-bucket sort order on workingStartedAt so streaming updates do not swap cards", () => {
    const sorted = sortDashboardThreads([
      {
        ...sortable("working-older", "working", T("11:59")),
        workingStartedAt: T("11:40"),
      },
      {
        ...sortable("working-newer", "working", T("11:45")),
        workingStartedAt: T("11:50"),
      },
    ]);
    expect(sorted.map((x) => x.id)).toEqual(["working-newer", "working-older"]);
  });

  it("keeps a manual needs-reply flag active after an agent message when no user has replied yet", () => {
    const resolved = resolveThreadNeedsReply(
      makeThread({
        settledOverride: null,
        status: "idle",
        runtimeStatus: "idle",
        latestUserAuthoredMessageAt: null,
        latestUserMessageAt: "2026-12-01T06:16:12.315Z",
        needsReply: {
          flaggedAt: "2026-12-01T06:06:21.989Z",
          flagSource: "agent",
          flagNote: "Approve the layout choice",
          dismissedAt: null,
          dismissedMessageId: null,
        },
      }),
    );

    expect(resolved.hasActiveManualFlag).toBe(true);
    expect(resolved.isNeedsReply).toBe(true);
    expect(resolved.reason).toBe("agent");
  });

  it("handles manual needs-reply flags across authored message states", () => {
    const manualFlag = {
      flaggedAt: T("11:06"),
      flagSource: "user" as const,
      flagNote: "Check deployment output",
      dismissedAt: null,
      dismissedMessageId: null,
    };

    expect(
      resolveThreadNeedsReply(
        makeThread({
          latestUserAuthoredMessageAt: null,
          latestUserMessageAt: null,
          needsReply: manualFlag,
        }),
      ),
    ).toMatchObject({ hasActiveManualFlag: true, isNeedsReply: true, reason: "manual" });

    expect(
      resolveThreadNeedsReply(
        makeThread({
          latestUserAuthoredMessageAt: T("11:07"),
          latestUserMessageAt: T("11:07"),
          needsReply: manualFlag,
        }),
      ),
    ).toMatchObject({ hasActiveManualFlag: false, isNeedsReply: false });

    expect(
      resolveThreadNeedsReply(
        makeThread({
          latestUserAuthoredMessageAt: T("11:05"),
          latestUserMessageAt: T("11:08"),
          needsReply: manualFlag,
        }),
      ),
    ).toMatchObject({ hasActiveManualFlag: true, isNeedsReply: true, reason: "manual" });

    expect(
      resolveThreadNeedsReply(
        makeThread({
          latestUserAuthoredMessageAt: undefined,
          latestUserMessageAt: T("11:07"),
          needsReply: manualFlag,
        }),
      ),
    ).toMatchObject({ hasActiveManualFlag: false, isNeedsReply: false });
  });

  it("keeps an open-question prompt active after an agent message when no user has replied yet", () => {
    const questionThread = makeThread({
      latestVisibleMessage: msg("msg-q", "Should I merge this branch now?", T("11:05")),
    });

    expect(
      resolveThreadNeedsReply({
        ...questionThread,
        latestUserAuthoredMessageAt: null,
        latestUserMessageAt: T("11:08"),
      }),
    ).toMatchObject({ isNeedsReply: true, reason: "question", canDismiss: true });

    expect(
      resolveThreadNeedsReply({
        ...questionThread,
        latestUserAuthoredMessageAt: undefined,
        latestUserMessageAt: T("11:08"),
      }),
    ).toMatchObject({ isNeedsReply: false, reason: null });
  });
});

describe("hasActiveManualNeedsReplyFlag", () => {
  it("evaluates active, answered, dismissed, and settled flags for ISO strings and DateTime values", () => {
    const flaggedAt = DateTime.makeUnsafe(T("11:06"));
    const afterFlag = DateTime.makeUnsafe(T("11:08"));
    const beforeFlag = DateTime.makeUnsafe(T("11:05"));

    expect(
      hasActiveManualNeedsReplyFlag({
        settledOverride: null,
        latestUserAuthoredMessageAt: null,
        latestUserMessageAt: afterFlag,
        needsReply: { flaggedAt, dismissedAt: null },
      }),
    ).toBe(true);
    expect(
      hasActiveManualNeedsReplyFlag({
        settledOverride: null,
        latestUserAuthoredMessageAt: beforeFlag,
        latestUserMessageAt: afterFlag,
        needsReply: { flaggedAt, dismissedAt: null },
      }),
    ).toBe(true);
    expect(
      hasActiveManualNeedsReplyFlag({
        settledOverride: null,
        latestUserAuthoredMessageAt: afterFlag,
        latestUserMessageAt: afterFlag,
        needsReply: { flaggedAt, dismissedAt: null },
      }),
    ).toBe(false);
    expect(
      hasActiveManualNeedsReplyFlag({
        settledOverride: null,
        latestUserAuthoredMessageAt: null,
        needsReply: { flaggedAt, dismissedAt: flaggedAt },
      }),
    ).toBe(false);
    expect(
      hasActiveManualNeedsReplyFlag({
        settledOverride: "settled",
        latestUserAuthoredMessageAt: null,
        needsReply: { flaggedAt, dismissedAt: null },
      }),
    ).toBe(false);
    expect(
      hasActiveManualNeedsReplyFlag({
        settledOverride: null,
        latestUserMessageAt: T("11:08"),
        needsReply: { flaggedAt: T("11:06"), dismissedAt: null },
      }),
    ).toBe(false);
  });
});
