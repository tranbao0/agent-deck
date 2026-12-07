import {
  CircleCheckIcon,
  GitBranchIcon,
  MessageCircleQuestionIcon,
  PinIcon,
  TargetIcon,
  Trash2Icon,
} from "lucide-react";
import {
  memo,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import { toServerClock } from "@t3tools/client-runtime/clock";
import { formatWorkingDurationLabel } from "@t3tools/client-runtime/state/models";
import { T, useGT, useMessages } from "gt-react";
import {
  ProviderInstanceIcon,
  providerLogoColor,
  providerTextColor,
} from "../components/chat/ProviderInstanceIcon";
import { ProjectFavicon } from "../components/ProjectFavicon";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { useNowMinute } from "../hooks/useNowMinute";
import { useNowSecond } from "../hooks/useNowSecond";
import { formatRelativeTime } from "../timestampFormat";
import type { DashboardCardItem, DashboardCardTypeBadgeKind } from "./dashboardModel";
import styles from "./dashboard.module.css";

const TYPE_TONE: Readonly<Record<DashboardCardTypeBadgeKind, string | undefined>> = {
  goal: styles.typeBadgeGoal,
  workflow: styles.typeBadgeWorkflow,
  plan: styles.typeBadgePlan,
  tag: styles.typeBadgeTag,
};
const GOAL_TONE: Readonly<Record<string, string | undefined>> = {
  complete: styles.goalCueComplete,
  active: styles.goalCueActive,
};
const ICON_BOX = "inline-grid size-5 shrink-0 place-items-center";
const ST_CLS = `${styles.status} inline-flex items-center gap-1.25 font-semibold whitespace-nowrap`;
const cx = (...xs: ReadonlyArray<string | false | null | undefined>) =>
  xs.filter(Boolean).join(" ");
const stop = (e: { stopPropagation: () => void }) => e.stopPropagation();

interface ThreadCardProps {
  readonly thread: DashboardCardItem;
  readonly index: number;
  readonly showProjectBadge: boolean;
  readonly paused?: boolean | undefined;
  readonly selected: boolean;
  readonly multiSelected: boolean;
  readonly tabIndex: number;
  readonly registerCardNode: (id: string, node: HTMLDivElement | null) => void;
  readonly onFocusCard: (id: string) => void;
  readonly onCardKeyDown: (index: number, event: KeyboardEvent<HTMLDivElement>) => void;
  readonly onSelect: (thread: DashboardCardItem) => void;
  readonly onToggleMultiSelect?: ((thread: DashboardCardItem) => void) | undefined;
  readonly onOpenFull: (thread: DashboardCardItem) => void;
  readonly onTogglePin: (thread: DashboardCardItem) => void;
  readonly onToggleSettle: (thread: DashboardCardItem) => void;
  readonly onDismiss: (thread: DashboardCardItem) => void;
  readonly onFlag: (thread: DashboardCardItem) => void;
  readonly onDelete?: ((thread: DashboardCardItem) => void) | undefined;
  readonly busy: boolean;
}

function LiveWorkingTimer({
  environmentId,
  startedAt,
  paused,
}: {
  readonly environmentId: DashboardCardItem["environmentId"];
  readonly startedAt: string | null;
  readonly paused: boolean;
}) {
  const [nowMs, messages] = [useNowSecond(!paused), useMessages()];
  const ms = startedAt ? Date.parse(startedAt) : Number.NaN;
  const elapsed = Math.max(0, toServerClock(environmentId, nowMs) - ms);
  return Number.isNaN(ms) ? null : (
    <span className="font-mono text-2xs font-medium tabular-nums">
      {formatWorkingDurationLabel(elapsed, messages)}
    </span>
  );
}

function RelativeInactiveTime({
  timestamp,
  paused,
}: {
  readonly timestamp: string;
  readonly paused: boolean;
}) {
  const nowMinute = useNowMinute(!paused);
  const messages = useMessages();
  const gt = useGT();
  const parts = formatRelativeTime(timestamp, Date.parse(`${nowMinute}:00.000Z`), messages);
  return parts ? <span>{parts.suffix === null ? gt`now` : parts.value}</span> : null;
}

export const ThreadCard = memo(function ThreadCard(p: ThreadCardProps) {
  const gt = useGT();
  const { thread: t, selected, multiSelected, busy } = p;
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) {
      if (e.key === "Escape") {
        e.preventDefault();
        e.currentTarget.focus();
      }
      return;
    }
    if (e.key === "Enter") return (e.preventDefault(), (selected ? p.onOpenFull : p.onSelect)(t));
    p.onCardKeyDown(p.index, e);
  };
  const onClick = (e: MouseEvent<HTMLDivElement>) => {
    if ((e.ctrlKey || e.metaKey) && p.onToggleMultiSelect)
      return (e.preventDefault(), p.onToggleMultiSelect(t));
    p.onSelect(t);
  };

  const statusContent =
    t.bucket === "needs_reply" ? (
      <span className={cx(ST_CLS, styles.statusNeedsReply)}>
        <MessageCircleQuestionIcon className="size-3.5 shrink-0" aria-hidden="true" />
        <span>{t.statusLabel}</span>
      </span>
    ) : t.bucket === "done" ? (
      <span className={cx(ST_CLS, styles.statusDone)}>
        <CircleCheckIcon className="size-3.5 shrink-0" aria-hidden="true" />
        <span>
          <T>Done</T>
        </span>
      </span>
    ) : t.bucket === "working" ? (
      <span className={cx(ST_CLS, styles.statusWorking)}>
        <span className={styles.workingDot} aria-hidden="true" />
        <span>{t.statusLabel}</span>
        <LiveWorkingTimer
          environmentId={t.environmentId}
          startedAt={t.workingStartedAt}
          paused={p.paused === true}
        />
      </span>
    ) : (
      <span className="inline-flex items-center whitespace-nowrap font-mono text-2xs font-medium tabular-nums text-(--dash-text-muted)">
        <RelativeInactiveTime timestamp={t.lastActiveAt} paused={p.paused === true} />
      </span>
    );

  const pinBadge = t.pinned ? (
    <span
      className="inline-flex shrink-0 items-center text-(--dash-text-muted)"
      aria-label={gt`Pinned`}
    >
      <PinIcon className="size-3" aria-hidden="true" />
    </span>
  ) : null;
  const color = t.providerAccentColor ?? providerLogoColor(t.providerDriverKind);
  const logoTextColor = color ? null : providerTextColor(t.providerDriverKind);
  const fill = t.contextFill;
  const fillAria = fill
    ? fill.percentage !== null
      ? gt`Context window: ${{ usage: fill.label }} (${{ percent: Math.round(fill.percentage) }}%)`
      : gt`Context window: ${{ usage: fill.label }}`
    : undefined;
  const btn = (label: ReactNode, onPress: () => void, extra?: string) => (
    <button type="button" className={cx(styles.actionBtn, extra)} disabled={busy} onClick={onPress}>
      {label}
    </button>
  );

  const cardCls = cx(
    styles.card,
    "relative flex cursor-pointer flex-col",
    t.bucket === "needs_reply" && styles.cardNeedsReply,
    t.bucket === "inactive" && styles.cardInactive,
    selected && styles.cardSelected,
    multiSelected && styles.cardMultiSelected,
  );
  const badgeCls = t.typeBadge
    ? cx(
        styles.typeBadge,
        TYPE_TONE[t.typeBadge.kind],
        "mt-0.5 max-w-22 shrink-0 truncate rounded-full font-semibold",
      )
    : "";
  const previewCls = cx(
    styles.cardPreview,
    !t.preview && styles.cardPreviewEmpty,
    t.goalProgress && styles.cardPreviewCompact,
  );
  const goalCls = t.goalProgress
    ? cx(
        styles.goalCue,
        GOAL_TONE[t.goalProgress.status] ?? styles.goalCueAttention,
        "flex min-w-0 items-center gap-1.25 font-medium tabular-nums",
      )
    : "";
  const fillCls = fill
    ? cx(
        styles.contextFill,
        fill.warning && styles.contextFillWarning,
        "shrink-0 whitespace-nowrap font-mono font-medium tabular-nums",
      )
    : "";
  const metaCls = cx(
    styles.cardBottomMeta,
    "flex w-full min-w-0 items-center justify-between gap-1.5",
  );
  const actionsCls = cx(styles.actions, "inline-flex max-w-full items-center justify-end gap-1");
  const colorStyle = color
    ? ({ "--dash-provider-color": color } as CSSProperties)
    : logoTextColor?.style;
  const canDismiss = t.bucket === "needs_reply" && t.canDismiss;
  const canFlag = t.bucket !== "needs_reply" && t.bucket !== "working" && !t.settled;
  const delBtn = p.onDelete ? (
    <button
      type="button"
      className={cx(styles.actionBtn, styles.actionDelete)}
      aria-label={gt`Delete thread`}
      disabled={busy}
      onClick={() => p.onDelete?.(t)}
    >
      <Trash2Icon className="size-3" aria-hidden="true" />
    </button>
  ) : null;

  return (
    <div
      ref={(node) => p.registerCardNode(t.id, node)}
      role="article"
      tabIndex={p.tabIndex}
      aria-current={selected ? "true" : undefined}
      data-thread-id={t.threadId}
      data-dashboard-card-id={t.id}
      data-multi-selected={multiSelected ? "true" : undefined}
      className={cardCls}
      onFocus={() => p.onFocusCard(t.id)}
      onKeyDown={onKeyDown}
      onClick={onClick}
      onDoubleClick={() => p.onOpenFull(t)}
    >
      <div className="flex min-h-5 items-center justify-between gap-2.5">
        {p.showProjectBadge ? (
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="inline-flex min-w-0 items-center gap-1.5">
              {t.projectFavicon ? (
                <span className={ICON_BOX} aria-hidden="true">
                  <ProjectFavicon project={t.projectFavicon} className="size-3.5 shrink-0" />
                </span>
              ) : (
                <span
                  className={cx(styles.projectChip, ICON_BOX, "font-semibold")}
                  aria-hidden="true"
                >
                  {t.projectMonogram}
                </span>
              )}
              <span className={cx(styles.cardProjectName, "truncate")}>{t.projectTitle}</span>
            </span>
            {pinBadge}
          </div>
        ) : null}
        <div className="shrink-0">{statusContent}</div>
        {!p.showProjectBadge ? pinBadge : null}
      </div>

      <div className="flex min-w-0 items-start justify-between gap-1.5">
        <h3 className={cx(styles.cardTitle, "min-w-0 flex-1 font-semibold")}>{t.title}</h3>
        {t.typeBadge ? (
          <span className={badgeCls} data-card-type-badge={t.typeBadge.kind}>
            {t.typeBadge.label}
          </span>
        ) : null}
      </div>

      <p className={previewCls}>{t.preview || gt`No recent message`}</p>

      {t.goalProgress ? (
        <div className={goalCls} data-card-goal-progress={t.goalProgress.status}>
          <TargetIcon className="size-3 shrink-0" aria-hidden="true" />
          <span className="min-w-0 truncate">{t.goalProgress.summary}</span>
        </div>
      ) : null}

      <div className="relative mt-auto grid min-h-6.5 items-center pt-1.5 text-2xs text-(--dash-text-muted)">
        <div className={metaCls} data-card-footer-meta="true">
          <div className="flex min-w-0 flex-1 items-center overflow-hidden">
            {t.branch ? (
              <span className="inline-flex max-w-full items-center gap-1 overflow-hidden font-mono text-2xs">
                <GitBranchIcon className="size-3 shrink-0" aria-hidden="true" />
                <span className="truncate">{t.branch}</span>
              </span>
            ) : null}
          </div>
          <div className="inline-flex min-w-0 max-w-full shrink-0 items-center justify-end gap-1">
            {fill ? (
              <span
                className={fillCls}
                data-card-context-fill="true"
                data-context-warning={fill.warning ? "true" : "false"}
                aria-label={fillAria}
              >
                {fill.label}
              </span>
            ) : null}
            <div
              className="inline-flex min-w-0 max-w-28 shrink items-center gap-1.25 text-2xs text-(--dash-text-muted)"
              data-card-model="true"
            >
              <span
                className={cx(
                  "inline-flex shrink-0 items-center",
                  color
                    ? "text-(--dash-provider-color)"
                    : (logoTextColor?.className ?? "text-(--dash-text-secondary)"),
                )}
                style={colorStyle}
                data-provider-color={color ?? undefined}
              >
                <ProviderInstanceIcon
                  driverKind={t.providerDriverKind}
                  displayName={t.providerDisplayName}
                  accentColor={t.providerAccentColor}
                  acpRegistryIconUrl={t.providerAcpIconUrl}
                  size="compact"
                  className="z-auto"
                  iconClassName="size-3"
                />
              </span>
              <span className="truncate">{t.modelName}</span>
            </div>
          </div>
        </div>

        <div
          className={actionsCls}
          data-card-footer-actions="true"
          onClick={stop}
          onDoubleClick={stop}
          onKeyDown={stop}
        >
          {btn(t.pinned ? <T>Unpin</T> : <T>Pin</T>, () => p.onTogglePin(t))}
          {btn(t.settled ? <T>Unsettle</T> : <T>Settle</T>, () => p.onToggleSettle(t))}
          {canDismiss ? btn(<T>Dismiss</T>, () => p.onDismiss(t), styles.actionDismiss) : null}
          {canFlag ? btn(<T>Flag</T>, () => p.onFlag(t)) : null}
          {delBtn ? (
            <SharedTooltipTrigger render={delBtn} label={gt`Delete thread`} side="top" />
          ) : null}
        </div>
      </div>
    </div>
  );
});
