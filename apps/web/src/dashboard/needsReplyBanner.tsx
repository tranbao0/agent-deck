import { MessageCircleQuestionIcon } from "lucide-react";
import { msg } from "gt-react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { resolveThreadNeedsReply } from "@t3tools/shared/needsReply";
import { Button } from "../components/ui/button";
import type { ComposerBannerStackItem } from "../components/chat/ComposerBannerStack";
import { m } from "../i18n/messages";

export function toNeedsReplyThreadInput(t: EnvironmentThreadShell) {
  const { source: s } = t;
  const req = s.pendingRuntimeRequest;
  return {
    id: t.id,
    settledOverride: t.settledOverride,
    interactionMode: t.interactionMode,
    hasActionableProposedPlan: t.hasActionableProposedPlan,
    hasPendingApprovals: t.hasPendingApprovals,
    hasPendingUserInput: t.hasPendingUserInput,
    pendingSubagentRequest: t.pendingSubagentRequest ?? null,
    pendingGuestMessageCount: t.pendingGuestMessageCount ?? 0,
    pendingRuntimeRequest: req ? { kind: req.kind, blocking: req.blocking } : null,
    status: s.status,
    activityRunStatus: s.activityRunStatus ?? null,
    runtimeStatus: t.runtime?.status ?? null,
    blockedOnThreadWait: t.blockedOnThreadWait ?? false,
    latestRunBackgroundWake: s.latestRunBackgroundWake ?? false,
    pendingBackgroundTasks: t.pendingBackgroundTasks,
    latestUserMessageAt: t.latestUserMessageAt,
    latestUserAuthoredMessageAt: t.latestUserAuthoredMessageAt ?? null,
    latestVisibleMessage: t.latestVisibleMessage ?? null,
    needsReply: t.needsReply ?? null,
  };
}

const dismissibleCache = new WeakMap<
  EnvironmentThreadShell,
  ReturnType<typeof resolveThreadNeedsReply> | null
>();

const resolveDismissible = (t: EnvironmentThreadShell | null) => {
  if (!t || t.settledOverride === "settled") return null;
  const cached = dismissibleCache.get(t);
  if (cached !== undefined) return cached;
  const st = resolveThreadNeedsReply(toNeedsReplyThreadInput(t));
  const result = st.isNeedsReply && st.canDismiss ? st : null;
  dismissibleCache.set(t, result);
  return result;
};

export const isDismissibleNeedsReplyThread = (t: EnvironmentThreadShell | null): boolean =>
  resolveDismissible(t) !== null;

export function buildNeedsReplyComposerBanner(input: {
  readonly thread: EnvironmentThreadShell | null;
  readonly onDismiss: (messageId: string | null) => void;
}): ComposerBannerStackItem | null {
  const { thread: t, onDismiss } = input;
  const st = resolveDismissible(t);
  // Native approvals, input prompts, proposed plans, and guest requests already have dedicated drawers.
  if (!t || !st) return null;
  const msgId = t.latestVisibleMessage?.id ?? null;
  return {
    id: `needs-reply:${t.environmentId}:${t.id}`,
    variant: "warning",
    group: "attention",
    icon: (
      <MessageCircleQuestionIcon className="size-4 text-warning-foreground" aria-hidden="true" />
    ),
    title: <span className="text-warning-foreground">{m(msg("Waiting for your reply"))}</span>,
    ...(st.flagNote ? { description: st.flagNote } : {}),
    actions: (
      <Button size="xs" variant="outline" onClick={() => onDismiss(msgId)}>
        {m(msg("Dismiss"))}
      </Button>
    ),
  };
}
