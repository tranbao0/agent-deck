import { T, useGT } from "gt-react";
import { memo, useRef, useState, type KeyboardEvent } from "react";
import { useStableCallback } from "../hooks/useStableCallback";
import type { DashboardCardItem } from "./dashboardModel";
import { ThreadCard } from "./ThreadCard";
import styles from "./dashboard.module.css";

interface ThreadGridProps {
  readonly threads: ReadonlyArray<DashboardCardItem>;
  readonly showProjectBadge: boolean;
  readonly paused?: boolean | undefined;
  readonly selectedThreadId: string | null;
  readonly multiSelectedIds?: ReadonlySet<string>;
  readonly busyById: Readonly<Record<string, boolean>>;
  readonly onSelect: (thread: DashboardCardItem) => void;
  readonly onToggleMultiSelect?: ((thread: DashboardCardItem) => void) | undefined;
  readonly onOpenFull: (thread: DashboardCardItem) => void;
  readonly onTogglePin: (thread: DashboardCardItem) => void;
  readonly onToggleSettle: (thread: DashboardCardItem) => void;
  readonly onDismiss: (thread: DashboardCardItem) => void;
  readonly onFlag: (thread: DashboardCardItem) => void;
  readonly onDelete?: ((thread: DashboardCardItem) => void) | undefined;
}

export const ThreadGrid = memo(function ThreadGrid({
  threads,
  selectedThreadId,
  multiSelectedIds,
  busyById,
  ...rest
}: ThreadGridProps) {
  const gt = useGT();
  const [activeId, setActiveId] = useState<string | null>(null);
  const refs = useRef<Map<string, HTMLDivElement>>(new Map());
  const effectiveId =
    activeId && threads.some((t) => t.id === activeId) ? activeId : (threads[0]?.id ?? null);
  const registerCardNode = (id: string, node: HTMLDivElement | null) =>
    void (node ? refs.current.set(id, node) : refs.current.delete(id));

  // Measure rendered card boxes so Up/Down matches any responsive column count.
  const findVertical = (idx: number, dir: -1 | 1): number | null => {
    const cur = threads[idx] ? refs.current.get(threads[idx].id)?.getBoundingClientRect() : null;
    if (!cur) return null;
    const cx = cur.left + cur.width / 2;
    const tol = Math.max(12, cur.height * 0.25);
    let best: number | null = null;
    let bestDy = Infinity;
    let bestDx = Infinity;
    for (let i = 0; i < threads.length; i += 1) {
      if (i === idx) continue;
      const r = refs.current.get(threads[i]!.id)?.getBoundingClientRect();
      const dy = r ? dir * (r.top - cur.top) : 0;
      if (!r || dy <= tol) continue;
      const dx = Math.abs(r.left + r.width / 2 - cx);
      if (dy < bestDy - tol) [bestDy, bestDx, best] = [dy, dx, i];
      else if (Math.abs(dy - bestDy) <= tol && dx < bestDx) [bestDx, best] = [dx, i];
    }
    return best;
  };

  const onCardKeyDown = useStableCallback((i: number, e: KeyboardEvent<HTMLDivElement>) => {
    const k = e.key;
    const idx =
      k === "ArrowRight"
        ? Math.min(threads.length - 1, i + 1)
        : k === "ArrowLeft"
          ? Math.max(0, i - 1)
          : k === "ArrowDown"
            ? findVertical(i, 1)
            : k === "ArrowUp"
              ? findVertical(i, -1)
              : k === "Home"
                ? 0
                : k === "End"
                  ? threads.length - 1
                  : undefined;
    if (idx === undefined) return;
    e.preventDefault();
    const target = idx !== null ? threads[idx] : undefined;
    if (!target) return;
    setActiveId(target.id);
    refs.current.get(target.id)?.focus();
  });

  if (threads.length === 0) {
    return (
      <div className="grid min-h-55 place-items-center text-xs text-(--dash-text-muted)">
        <p>
          <T>No active threads in this view.</T>
        </p>
      </div>
    );
  }

  return (
    <div className={styles.grid} data-dashboard-grid="true" role="region" aria-label={gt`Threads`}>
      {threads.map((thread, index) => (
        <ThreadCard
          key={thread.id}
          thread={thread}
          index={index}
          selected={selectedThreadId === thread.id}
          multiSelected={multiSelectedIds?.has(thread.id) === true}
          tabIndex={effectiveId === thread.id ? 0 : -1}
          registerCardNode={registerCardNode}
          onFocusCard={setActiveId}
          onCardKeyDown={onCardKeyDown}
          busy={busyById[thread.id] === true}
          {...rest}
        />
      ))}
    </div>
  );
});
