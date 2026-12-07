#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
DROPIN_DIR="${HOME}/.config/systemd/user/t3code.service.d"
DROPIN_FILE="${DROPIN_DIR}/fork.conf"
DIST_ENTRY="${REPO_ROOT}/apps/server/dist/bin.mjs"
MODE="mount"; DO_BUILD=0; DO_RESTART=1

while [[ $# -gt 0 ]]; do
  case "$1" in
    --restore) MODE="restore"; shift ;;
    --status) MODE="status"; shift ;;
    --build) DO_BUILD=1; shift ;;
    --no-restart) DO_RESTART=0; shift ;;
    -h|--help)
      printf 'Mount or restore the T3 Code fork on local WSL t3code.service.\nUsage: ./scripts/fork/mount-wsl.sh [--build] [--no-restart] [--restore] [--status]\n'
      exit 0 ;;
    *) echo "Unknown option: $1" >&2; exit 1 ;;
  esac
done

reload_service() {
  systemctl --user daemon-reload
  if [[ "${DO_RESTART}" -eq 1 ]]; then
    systemctl --user restart t3code.service
    echo "[mount-wsl] $1"
  else
    echo "[mount-wsl] $2 Run 'systemctl --user restart t3code.service' when ready."
  fi
}

if [[ "${MODE}" == "status" ]]; then
  if [[ -f "${DROPIN_FILE}" ]]; then
    echo "Fork override is INSTALLED (${DROPIN_FILE}):"; cat "${DROPIN_FILE}"
  else
    echo "Fork override is NOT installed (running stock t3code.service)."
  fi
  echo ""; systemctl --user status t3code.service --no-pager || true; exit 0
fi

if [[ "${MODE}" == "restore" ]]; then
  rm -f "${DROPIN_FILE}"
  reload_service "Restored stock t3code.service and restarted it." "Removed fork override."
  exit 0
fi

if [[ "${DO_BUILD}" -eq 1 || ! -f "${DIST_ENTRY}" ]]; then
  echo "[mount-wsl] Building fork server and web client..."
  (cd "${REPO_ROOT}" && vp run --filter t3 build)
fi
[[ -f "${DIST_ENTRY}" ]] || { echo "[mount-wsl] Error: ${DIST_ENTRY} not found." >&2; exit 1; }

NODE_BIN="$(command -v node || find "${HOME}/.local/share/vite-plus/js_runtime/node" -maxdepth 3 -type f -path '*/bin/node' 2>/dev/null | sort -V | tail -n 1 || true)"
[[ -n "${NODE_BIN}" ]] || { echo "[mount-wsl] Error: Could not find a node binary." >&2; exit 1; }

mkdir -p "${DROPIN_DIR}"
printf '[Service]\nEnvironmentFile=-%%h/.t3/service.env\nExecStart=\nExecStart=%s %s serve\n' "${NODE_BIN}" "${DIST_ENTRY}" > "${DROPIN_FILE}"
echo "[mount-wsl] Wrote systemd drop-in ${DROPIN_FILE} using ${NODE_BIN}."
reload_service "Restarted t3code.service with the fork." "Restart deferred."
