import { createFileRoute } from "@tanstack/react-router";
import { lazy, Suspense } from "react";

const DashboardPage = lazy(() =>
  import("../dashboard/DashboardPage").then((m) => ({ default: m.DashboardPage })),
);

function DashboardRouteView() {
  return (
    <Suspense fallback={null}>
      <DashboardPage />
    </Suspense>
  );
}

export const Route = createFileRoute("/_chat/dashboard")({
  component: DashboardRouteView,
});
