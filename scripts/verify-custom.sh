#!/usr/bin/env bash
set -euo pipefail

vp test run \
  packages/shared/src/needsReply.test.ts \
  apps/server/src/orchestration-v2/needsReply.test.ts \
  apps/server/src/orchestration-v2/WireProjection.test.ts \
  apps/web/src/dashboard/DashboardPage.browser.test.tsx

vp run --filter @t3tools/contracts --filter @t3tools/shared --filter @t3tools/client-runtime --filter @t3tools/web --filter t3 typecheck
