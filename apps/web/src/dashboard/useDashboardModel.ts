import { selectProjectGroupingSettings } from "@t3tools/client-runtime/state/project-grouping";
import { useNowMinute } from "../hooks/useNowMinute";
import { useClientSettings } from "../hooks/useSettings";
import { useProjects, useVisibleThreadShells } from "../state/entities";
import { useEnvironmentProviders } from "../state/environments";
import { useUiStateStore } from "../uiStateStore";
import {
  buildDashboardModel,
  stabilizeDashboardModel,
  type DashboardModelResult,
} from "./dashboardModel";

type ModelArgs = Parameters<typeof buildDashboardModel>[0];
let cached: {
  readonly deps: ReadonlyArray<unknown>;
  readonly result: DashboardModelResult;
} | null = null;

function getOrBuildModel(args: Omit<ModelArgs, "nowMs">, nowMinute: string): DashboardModelResult {
  const deps = [
    args.projects,
    args.threads,
    args.providersByEnvironment,
    args.localLastVisitedByThreadKey,
    args.projectGroupingSettings,
    nowMinute,
  ];
  if (cached && cached.deps.every((value, i) => value === deps[i])) return cached.result;
  const built = buildDashboardModel({ ...args, nowMs: Date.parse(`${nowMinute}:00.000Z`) });
  const result = cached ? stabilizeDashboardModel(cached.result, built) : built;
  cached = { deps, result };
  return result;
}

// Shared snapshot so DashboardSidebar and DashboardPage skip redundant thread classification.
export function useDashboardModel(): DashboardModelResult {
  return getOrBuildModel(
    {
      projectGroupingSettings: useClientSettings(selectProjectGroupingSettings),
      projects: useProjects(),
      threads: useVisibleThreadShells(),
      providersByEnvironment: useEnvironmentProviders(),
      localLastVisitedByThreadKey: useUiStateStore((state) => state.threadLastVisitedAtById),
    },
    useNowMinute(),
  );
}
