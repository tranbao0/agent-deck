import { LayoutGridIcon } from "lucide-react";
import { T, useGT } from "gt-react";
import { Fragment, memo, useRef, type KeyboardEvent, type ReactNode } from "react";
import type { DashboardStatusCounts } from "@t3tools/shared/needsReply";
import { ProjectFavicon } from "../components/ProjectFavicon";
import { SidebarChromeFooter, SidebarChromeHeader } from "../components/sidebar/SidebarChrome";
import { isElectron } from "../env";
import type { DashboardProjectSummary } from "./dashboardModel";
import { ALL_PROJECTS_KEY } from "./dashboardPreferences";
import styles from "./dashboard.module.css";

export { ALL_PROJECTS_KEY };
const ICON_BOX = "inline-grid size-5 shrink-0 place-items-center";
const ITEM_BASE = "flex w-full cursor-pointer items-center justify-between gap-2 text-left";
const DOT_CLS = "inline-flex items-center gap-0.75 text-2xs font-semibold tabular-nums";

interface ProjectRailProps {
  readonly projects: ReadonlyArray<DashboardProjectSummary>;
  readonly allCounts: DashboardStatusCounts;
  readonly selectedProjectKey: string;
  readonly onSelectProject: (projectKey: string) => void;
  readonly renderChrome?: boolean;
}

function StatusDots({ counts: c }: { readonly counts: DashboardStatusCounts }) {
  const gt = useGT();
  const visible = (
    [
      [c.needsReply, styles.dotNeedsReply, gt`${{ count: c.needsReply }} needs reply`],
      [c.done, styles.dotDone, gt`${{ count: c.done }} done`],
      [c.working, styles.dotWorking, gt`${{ count: c.working }} working`],
    ] as const
  ).filter(([n]) => n > 0);
  if (visible.length === 0) return null;
  const label = visible.map((d) => d[2]).join(", ");
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5" aria-label={label}>
      {visible.map(([n, cls]) => (
        <span key={cls} className={`${DOT_CLS} ${cls}`}>
          <span className={`${styles.dot} inline-block size-1.5 shrink-0 rounded-full`} />
          <span>{n}</span>
        </span>
      ))}
    </span>
  );
}

export const ProjectRail = memo(function ProjectRail({
  projects,
  allCounts,
  selectedProjectKey,
  onSelectProject,
  renderChrome = true,
}: ProjectRailProps) {
  const gt = useGT();
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const active = projects.filter((p) => p.pinned || p.counts.total > 0);
  const quiet = projects.filter((p) => !p.pinned && p.counts.total === 0);
  const keys = [ALL_PROJECTS_KEY, ...active.map((p) => p.key), ...quiet.map((p) => p.key)];

  const onKeyDown = (i: number, e: KeyboardEvent<HTMLButtonElement>) => {
    const map: Record<string, number> = {
      ArrowDown: Math.min(keys.length - 1, i + 1),
      ArrowUp: Math.max(0, i - 1),
      Home: 0,
      End: keys.length - 1,
    };
    const next = map[e.key];
    if (next === undefined || next === i) return;
    e.preventDefault();
    onSelectProject(keys[next]!);
    refs.current[next]?.focus();
  };

  const item = (
    key: string,
    idx: number,
    icon: ReactNode,
    title: ReactNode,
    counts: DashboardStatusCounts,
    isQuiet = false,
  ) => {
    const sel = selectedProjectKey === key;
    const cls = [
      styles.railItem,
      sel && styles.railItemSelected,
      isQuiet && styles.railItemQuiet,
      ITEM_BASE,
    ]
      .filter(Boolean)
      .join(" ");
    return (
      <button
        key={key}
        ref={(n) => void (refs.current[idx] = n)}
        type="button"
        role="option"
        aria-selected={sel}
        tabIndex={sel ? 0 : -1}
        className={cls}
        onClick={() => onSelectProject(key)}
        onKeyDown={(e) => onKeyDown(idx, e)}
      >
        <span className="flex min-w-0 items-center gap-2">
          {icon}
          <span className={`${styles.railItemTitle} truncate font-medium`}>{title}</span>
        </span>
        <StatusDots counts={counts} />
      </button>
    );
  };

  const allIcon = (
    <span className={`${styles.allIcon} ${ICON_BOX}`} aria-hidden="true">
      <LayoutGridIcon className="size-3" />
    </span>
  );
  const iconOf = (p: DashboardProjectSummary) =>
    p.faviconProject ? (
      <span className={ICON_BOX} aria-hidden="true">
        <ProjectFavicon project={p.faviconProject} className="size-4 shrink-0" />
      </span>
    ) : (
      <span className={`${styles.projectChip} ${ICON_BOX} font-semibold`} aria-hidden="true">
        {p.monogram}
      </span>
    );
  const groups = [
    [active, false, 1],
    [quiet, true, 1 + active.length],
  ] as const;

  return (
    <div
      className={`${styles.vars} flex h-full min-h-0 flex-col bg-transparent`}
      aria-label={gt`Projects`}
    >
      {renderChrome ? (
        <div className="h-(--workspace-topbar-height) shrink-0 box-border border-b border-(--dash-rail-border) [&>div]:h-full">
          <SidebarChromeHeader isElectron={isElectron} />
        </div>
      ) : null}
      <nav
        className="flex flex-1 flex-col gap-px overflow-y-auto p-2"
        role="listbox"
        aria-label={gt`Project filter`}
      >
        {item(ALL_PROJECTS_KEY, 0, allIcon, <T>All projects</T>, allCounts)}
        {groups.map(([list, isQuiet, startIdx]) =>
          list.length === 0 ? null : (
            <Fragment key={isQuiet ? "q" : "a"}>
              <div className="mx-1.5 my-1.75 h-px bg-(--dash-rail-border)" role="separator" />
              {list.map((p, offset) =>
                item(p.key, startIdx + offset, iconOf(p), p.title, p.counts, isQuiet),
              )}
            </Fragment>
          ),
        )}
      </nav>
      {renderChrome ? (
        <div className="shrink-0 border-t border-(--dash-rail-border)">
          <SidebarChromeFooter />
        </div>
      ) : null}
    </div>
  );
});
