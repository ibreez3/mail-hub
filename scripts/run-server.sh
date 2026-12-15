#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"

resolve_node_bin() {
  if [[ -n "${MAIL_HUB_NODE_BIN:-}" && -x "${MAIL_HUB_NODE_BIN}" ]]; then
    printf '%s\n' "${MAIL_HUB_NODE_BIN}"
    return 0
  fi

  local bundled_node="${PROJECT_DIR}/../runtime/bin/node"
  if [[ -x "${bundled_node}" ]]; then
    printf '%s\n' "${bundled_node}"
    return 0
  fi

  local extra_paths="/opt/homebrew/bin:/usr/local/bin:${HOME}/.volta/bin:${HOME}/.fnm/current/bin:${HOME}/.asdf/shims:${HOME}/.mise/shims"
  local found
  found="$(PATH="${extra_paths}:${PATH:-/usr/bin:/bin}" command -v node 2>/dev/null || true)"
  if [[ -n "${found}" && -x "${found}" ]]; then
    printf '%s\n' "${found}"
    return 0
  fi

  local nvm_node=""
  if [[ -d "${HOME}/.nvm/versions/node" ]]; then
    nvm_node="$(ls -d "${HOME}/.nvm/versions/node/"*/bin/node 2>/dev/null | sort -V | tail -n 1 || true)"
  fi
  if [[ -n "${nvm_node}" && -x "${nvm_node}" ]]; then
    printf '%s\n' "${nvm_node}"
    return 0
  fi

  return 1
}

NODE_BIN="$(resolve_node_bin || true)"
if [[ -z "${NODE_BIN}" ]]; then
  echo "Error: Node.js >= 20 not found. Install Node.js or use the self-contained Mail Hub DMG." >&2
  exit 1
fi

exec "${NODE_BIN}" --disable-warning=ExperimentalWarning "${PROJECT_DIR}/dist/src/server.js" "$@"
