import type {
  OrchestrationV2PendingBackgroundTask,
  OrchestrationV2ShellThreadStatus,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { backgroundWorkHoldsCompletion } from "./orchestrationV2PendingBackgroundWork.ts";

type MaybeStr = string | null | undefined;
type MaybeTimestamp = string | DateTime.Utc | null | undefined;
export type NeedsReplyReason =
  | "approval"
  | "input"
  | "plan"
  | "guest"
  | "agent"
  | "manual"
  | "question";
export type DashboardThreadBucket = "needs_reply" | "done" | "working" | "inactive";

export interface ThreadNeedsReplyMetadataLike {
  readonly flaggedAt?: MaybeStr;
  readonly flagSource?: "user" | "agent" | null | undefined;
  readonly flagNote?: MaybeStr;
  readonly dismissedAt?: MaybeStr;
  readonly dismissedMessageId?: MaybeStr;
}
export interface LatestVisibleMessageLike {
  readonly id: string;
  readonly role: "user" | "assistant" | "system";
  readonly text: string;
  readonly updatedAt: string;
}
export interface NeedsReplyThreadLike {
  readonly id: string;
  readonly settledOverride: "settled" | "active" | null;
  readonly interactionMode: string;
  readonly hasActionableProposedPlan: boolean;
  readonly hasPendingApprovals?: boolean | undefined;
  readonly hasPendingUserInput?: boolean | undefined;
  readonly pendingSubagentRequest?: "approval" | "user_input" | null | undefined;
  readonly pendingGuestMessageCount?: number | undefined;
  readonly pendingRuntimeRequest?:
    | {
        readonly kind: string;
        readonly blocking?: boolean | undefined;
        readonly createdAt?: string | undefined;
      }
    | null
    | undefined;
  readonly status?: OrchestrationV2ShellThreadStatus | MaybeStr;
  readonly activityRunStatus?: MaybeStr;
  readonly runtimeStatus?: MaybeStr;
  readonly blockedOnThreadWait?: boolean | undefined;
  readonly latestRunBackgroundWake?: boolean | undefined;
  readonly pendingBackgroundTasks?: ReadonlyArray<OrchestrationV2PendingBackgroundTask> | undefined;
  readonly latestUserMessageAt?: MaybeStr;
  readonly latestUserAuthoredMessageAt?: MaybeStr;
  readonly latestVisibleMessage?: LatestVisibleMessageLike | null | undefined;
  readonly needsReply?: ThreadNeedsReplyMetadataLike | null | undefined;
}
export interface ResolvedNeedsReplyState {
  readonly isNeedsReply: boolean;
  readonly reason: NeedsReplyReason | null;
  readonly statusLabel: string;
  readonly canDismiss: boolean;
  readonly hasActiveManualFlag: boolean;
  readonly flagNote: string | null;
  readonly isWorking: boolean;
  readonly isWaiting: boolean;
}
export interface DashboardClassificationInput extends NeedsReplyThreadLike {
  readonly title?: string | undefined;
  readonly projectId?: string | undefined;
  readonly branch?: MaybeStr;
  readonly pinnedAt: string | null;
  readonly updatedAt: string;
  readonly lastVisitedAt?: MaybeStr;
  readonly latestRunStatus?: MaybeStr;
  readonly latestRunRequestedAt?: MaybeStr;
  readonly latestRunStartedAt?: MaybeStr;
  readonly latestRunCompletedAt?: MaybeStr;
  readonly activityRunStartedAt?: MaybeStr;
}
export interface DashboardThreadClassification {
  readonly bucket: DashboardThreadBucket;
  readonly statusLabel: string;
  readonly needsReplyReason: NeedsReplyReason | null;
  readonly canDismiss: boolean;
  readonly hasManualFlag: boolean;
  readonly pinned: boolean;
  readonly settled: boolean;
  readonly preview: string;
  readonly workingStartedAt: string | null;
  readonly lastActiveAt: string;
}
export interface SortableDashboardThread {
  readonly id: string;
  readonly pinned: boolean;
  readonly bucket: DashboardThreadBucket;
  readonly workingStartedAt?: string | null | undefined;
  readonly lastActiveAt: string;
  readonly updatedAt: string;
}
export interface DashboardStatusCounts {
  readonly needsReply: number;
  readonly done: number;
  readonly working: number;
  readonly inactive: number;
  readonly total: number;
}

const WORKING = new Set(["queued", "preparing", "starting", "running", "waiting"]);
const UNREAD_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const BUCKET_PRIORITY = { needs_reply: 0, done: 1, working: 2, inactive: 3 } as const;
const BUCKET_KEY = {
  needs_reply: "needsReply",
  done: "done",
  working: "working",
  inactive: "inactive",
} as const;
const QUESTION_END = /\?\s*["')\]]*$/;
const DECISION_PROMPT =
  /\b(which\s+(option|approach|direction|one|path|version|variant|style|layout|folder|model)|should\s+i|shall\s+i|can\s+i|do\s+you\s+want(\s+me\s+to)?|would\s+you\s+(like|prefer)|want\s+me\s+to|let\s+me\s+know\s+(which|if|what|how|whether)|please\s+(confirm|choose|pick|clarify|advise)|ready\s+for\s+me\s+to|confirm\s+if\s+you|waiting\s+(for|on)\s+your\s+(reply|input|confirmation|decision|approval)|decision\s+(needed|for\s+you)|action\s+for\s+you|before\s+i\s+(proceed|start|run|open|merge|push|write|edit))\b/i;
const TOP_PROMPT_PREFIX =
  /^(decision\s+(needed|for\s+you)|action\s+(needed|for\s+you)|question\s+for\s+you|need\s+your\s+(decision|input|reply|approval))\b/i;
const BASE_STATE: ResolvedNeedsReplyState = {
  isNeedsReply: false,
  reason: null,
  statusLabel: "",
  canDismiss: false,
  hasActiveManualFlag: false,
  flagNote: null,
  isWorking: false,
  isWaiting: false,
};

export const parseMs = (value: MaybeTimestamp): number =>
  value == null
    ? Number.NaN
    : typeof value === "string"
      ? Date.parse(value)
      : DateTime.toEpochMillis(value);
const state = (statusLabel: string, patch?: Partial<ResolvedNeedsReplyState>) => ({
  ...BASE_STATE,
  statusLabel,
  ...patch,
});

interface ManualNeedsReplyFlagInput {
  readonly settledOverride: "settled" | "active" | null;
  readonly latestUserMessageAt?: MaybeTimestamp;
  readonly latestUserAuthoredMessageAt?: MaybeTimestamp;
  readonly needsReply?:
    | {
        readonly flaggedAt?: MaybeTimestamp;
        readonly dismissedAt?: MaybeTimestamp;
      }
    | null
    | undefined;
}

export function hasActiveManualNeedsReplyFlag(t: ManualNeedsReplyFlagInput): boolean {
  if (t.settledOverride === "settled") return false;
  const flagMs = parseMs(t.needsReply?.flaggedAt);
  if (Number.isNaN(flagMs)) return false;
  // Only omitted fields fall back to latestUserMessageAt; null means no person has replied yet.
  const userReplyMs = parseMs(
    t.latestUserAuthoredMessageAt === undefined
      ? t.latestUserMessageAt
      : t.latestUserAuthoredMessageAt,
  );
  const dismissedMs = parseMs(t.needsReply?.dismissedAt);
  return !(userReplyMs > flagMs) && !(dismissedMs >= flagMs);
}

function stripMarkdown(raw: string, analysis: boolean): string {
  const base = raw
    .replace(/```[\s\S]*?```/g, analysis ? " " : " [code] ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, analysis ? " " : "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s+|^\s*>\s?/gm, "");
  return (
    analysis
      ? base.replace(/`[^`]*`|https?:\/\/\S+/g, " ").replace(/[*_~]+/g, "")
      : base
          .replace(/`([^`]+)`/g, "$1")
          .replace(/^\s*[-*+]\s+/gm, "")
          .replace(/\*\*([^*]+)\*\*|__([^_]+)__|\*([^*]+)\*/g, (_, a, b, c) => a ?? b ?? c)
  ).trim();
}

export function detectOpenQuestion(rawText: MaybeStr): boolean {
  if (!rawText?.trim()) return false;
  const paragraphs = stripMarkdown(rawText, true)
    .split(/\n{2,}/)
    .map((p) => p.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  if (paragraphs.length === 0) return false;
  const first = paragraphs[0]!;
  if (TOP_PROMPT_PREFIX.test(first)) return true;
  if (first.length <= 240 && QUESTION_END.test(first) && DECISION_PROMPT.test(first)) return true;
  const recent = paragraphs
    .slice(-2)
    .join(" ")
    .slice(-420)
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(-3);
  return recent.some((s) => QUESTION_END.test(s)) || DECISION_PROMPT.test(paragraphs.at(-1)!);
}

export function extractPreviewLine(rawText: MaybeStr, preferQuestion: boolean): string {
  if (!rawText?.trim()) return "";
  const lines = stripMarkdown(rawText, false)
    .split(/\n+/)
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter((l) => l.length > 0 && l !== "[code]");
  if (lines.length === 0) return "";
  if (!preferQuestion || TOP_PROMPT_PREFIX.test(lines[0]!)) return lines[0]!.slice(0, 180);
  const hit = lines.findLast((l) => l.includes("?") || DECISION_PROMPT.test(l));
  return (hit ?? lines.at(-1)!).slice(0, 180);
}

function runActivity(t: NeedsReplyThreadLike) {
  const raw = t.status ?? "idle";
  const tasks = t.pendingBackgroundTasks ?? [];
  const wakeMonitor =
    t.latestRunBackgroundWake === true &&
    tasks.some((x) => x.kind === "monitor" && !x.taskId.startsWith("pull-request-watch:"));
  return {
    effective: t.activityRunStatus ?? t.runtimeStatus ?? raw,
    bgWaiting: raw !== "failed" && (backgroundWorkHoldsCompletion(tasks) || wakeMonitor),
  };
}

export function resolveThreadNeedsReply(t: NeedsReplyThreadLike): ResolvedNeedsReplyState {
  const settled = t.settledOverride === "settled";
  const req = t.pendingRuntimeRequest ?? null;
  const native: readonly [NeedsReplyReason, string] | null =
    t.hasPendingApprovals ||
    t.pendingSubagentRequest === "approval" ||
    (req !== null &&
      req.kind !== "user_input" &&
      req.kind !== "auth_refresh" &&
      req.blocking !== false)
      ? ["approval", "Needs approval"]
      : t.hasPendingUserInput ||
          t.pendingSubagentRequest === "user_input" ||
          req?.kind === "user_input"
        ? ["input", "Needs reply"]
        : t.interactionMode === "plan" && t.hasActionableProposedPlan
          ? ["plan", "Review plan"]
          : (t.pendingGuestMessageCount ?? 0) > 0
            ? ["guest", "Needs reply"]
            : null;

  const { effective, bgWaiting } = runActivity(t);
  const isWorking = native === null && (WORKING.has(effective) || bgWaiting);
  const isWaiting =
    isWorking &&
    (effective === "waiting" ||
      (effective === "running" && t.blockedOnThreadWait === true) ||
      bgWaiting);

  // Only omitted fields fall back to latestUserMessageAt; null means no person has replied yet.
  const userReplyMs = parseMs(
    t.latestUserAuthoredMessageAt === undefined
      ? t.latestUserMessageAt
      : t.latestUserAuthoredMessageAt,
  );
  const meta = t.needsReply ?? null;
  const flagNote = meta?.flagNote ?? null;
  const dismissedMs = parseMs(meta?.dismissedAt);
  const hasActiveManualFlag = hasActiveManualNeedsReplyFlag(t);

  if (native)
    return state(native[1], {
      isNeedsReply: true,
      reason: native[0],
      hasActiveManualFlag,
      flagNote,
    });
  if (isWorking)
    return state(isWaiting ? "Waiting" : "Working", {
      hasActiveManualFlag,
      flagNote,
      isWorking: true,
      isWaiting,
    });
  if (hasActiveManualFlag) {
    return state("Needs reply", {
      isNeedsReply: true,
      reason: meta?.flagSource === "agent" ? "agent" : "manual",
      canDismiss: true,
      hasActiveManualFlag: true,
      flagNote,
    });
  }
  const msg = t.latestVisibleMessage ?? null;
  if (!settled && msg?.role === "assistant") {
    const msgMs = parseMs(msg.updatedAt);
    const dismissed =
      (meta?.dismissedMessageId != null && meta.dismissedMessageId === msg.id) ||
      dismissedMs >= msgMs;
    if (!(userReplyMs > msgMs) && !dismissed && detectOpenQuestion(msg.text)) {
      return state("Needs reply", { isNeedsReply: true, reason: "question", canDismiss: true });
    }
  }
  return state(settled ? "Settled" : "Inactive");
}

export function classifyDashboardThread(
  t: DashboardClassificationInput,
  nowMs: number,
): DashboardThreadClassification {
  const settled = t.settledOverride === "settled";
  const nr = resolveThreadNeedsReply(t);
  let bucket: DashboardThreadBucket;
  let statusLabel = nr.statusLabel;

  if (nr.isNeedsReply) bucket = "needs_reply";
  else if (nr.isWorking) bucket = "working";
  else {
    const doneMs = parseMs(t.latestRunCompletedAt);
    const visitMs = parseMs(t.lastVisitedAt);
    const runStatus = t.latestRunStatus ?? t.status ?? "idle";
    const unreadDone =
      !settled &&
      !Number.isNaN(doneMs) &&
      runStatus !== "interrupted" &&
      runStatus !== "cancelled" &&
      (Number.isNaN(visitMs)
        ? t.settledOverride === "active" || nowMs - doneMs <= UNREAD_WINDOW_MS
        : doneMs > visitMs);
    bucket = unreadDone ? "done" : "inactive";
    statusLabel = unreadDone ? "Done" : settled ? "Settled" : "Inactive";
  }

  const { effective, bgWaiting } = runActivity(t);
  const workingStartedAt =
    bucket !== "working"
      ? null
      : bgWaiting && !WORKING.has(effective)
        ? (t.latestRunCompletedAt ?? t.activityRunStartedAt ?? t.latestRunStartedAt ?? t.updatedAt)
        : (t.activityRunStartedAt ?? t.latestRunStartedAt ?? t.latestRunRequestedAt ?? t.updatedAt);

  const previewSource =
    nr.flagNote && bucket === "needs_reply" && nr.hasActiveManualFlag
      ? nr.flagNote
      : (t.latestVisibleMessage?.text ?? "");

  return {
    bucket,
    statusLabel,
    needsReplyReason: nr.reason,
    canDismiss: nr.canDismiss,
    hasManualFlag: nr.hasActiveManualFlag,
    pinned: t.pinnedAt != null,
    settled,
    preview: extractPreviewLine(previewSource, bucket === "needs_reply"),
    workingStartedAt,
    lastActiveAt: t.latestRunCompletedAt ?? t.latestVisibleMessage?.updatedAt ?? t.updatedAt,
  };
}

export function sortDashboardThreads<T extends SortableDashboardThread>(
  threads: ReadonlyArray<T>,
): Array<T> {
  const rankMs = (t: SortableDashboardThread) =>
    (t.bucket === "working" ? parseMs(t.workingStartedAt) : 0) ||
    parseMs(t.lastActiveAt) ||
    parseMs(t.updatedAt) ||
    0;
  return [...threads].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    const diff = BUCKET_PRIORITY[a.bucket] - BUCKET_PRIORITY[b.bucket];
    if (diff !== 0) return diff;
    const ta = rankMs(a);
    const tb = rankMs(b);
    return tb !== ta ? tb - ta : a.id.localeCompare(b.id);
  });
}

export const emptyDashboardStatusCounts = (): DashboardStatusCounts => ({
  needsReply: 0,
  done: 0,
  working: 0,
  inactive: 0,
  total: 0,
});

export function countDashboardThreadBuckets(
  threads: ReadonlyArray<{ readonly bucket: DashboardThreadBucket }>,
): DashboardStatusCounts {
  const counts = { ...emptyDashboardStatusCounts(), total: threads.length };
  for (const { bucket } of threads) counts[BUCKET_KEY[bucket]] += 1;
  return counts;
}
