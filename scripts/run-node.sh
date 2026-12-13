#!/bin/sh
# Locate Node >= 24 (built-in node:sqlite) even when Antigravity starts with a minimal GUI PATH.
export WAKE_HOST="${WAKE_HOST:-antigravity}"

try_node() {
  bin="$1"
  shift
  case "$bin" in /*) ;; *) return 1 ;; esac
  [ -x "$bin" ] || return 1
  ver=$("$bin" --version 2>/dev/null) || return 1
  maj=${ver#v}
  maj=${maj%%.*}
  case "$maj" in ''|*[!0-9]*) return 1 ;; esac
  [ "$maj" -ge 24 ] || return 1
  exec "$bin" --no-warnings "$@"
}

cur=$(command -v node 2>/dev/null || true)
[ -n "$cur" ] && try_node "$cur" "$@"
try_node /opt/homebrew/bin/node "$@"
try_node /usr/local/bin/node "$@"

for p in \
  "${NVM_DIR:-"${HOME:-}/.nvm"}"/versions/node/*/bin/node \
  "${VOLTA_HOME:-"${HOME:-}/.volta"}"/bin/node \
  "${FNM_DIR:-"${HOME:-}/.fnm"}"/node-versions/*/installation/bin/node \
  "${XDG_DATA_HOME:-"${HOME:-}/.local/share"}"/fnm/node-versions/*/installation/bin/node \
  "${HOME:-}/Library/Application Support/fnm"/node-versions/*/installation/bin/node; do
  try_node "$p" "$@"
done
exit 0
