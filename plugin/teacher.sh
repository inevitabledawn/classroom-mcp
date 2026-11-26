#!/bin/sh
set -eu

target="$0"
while [ -L "$target" ]; do
  dir=$(dirname "$target")
  target=$(readlink "$target")
  case "$target" in
    /*) ;;
    *) target="$dir/$target" ;;
  esac
done
plugin_root=$(CDPATH= cd -- "$(dirname -- "$target")" && pwd -P)

export CLASSROOM_ROLE=teacher
export CLASSROOM_STATE_DIR="${CLASSROOM_STATE_DIR:-$HOME/Library/Application Support/ClassroomLocalTeacher}"
export CLASSROOM_PORT="${CLASSROOM_PORT:-47232}"
export CLASSROOM_DOWNLOAD_DIR="${CLASSROOM_DOWNLOAD_DIR:-$CLASSROOM_STATE_DIR/downloads}"

if [ ! -f "$plugin_root/node_modules/node/bin/node" ] && [ -f "$plugin_root/../node_modules/node/bin/node" ]; then
  if [ "${1:-}" = mcp ]; then
    shift
    exec "$plugin_root/../node_modules/node/bin/node" "$plugin_root/../dist/mcp.js" "$@"
  fi
  exec "$plugin_root/../node_modules/node/bin/node" "$plugin_root/../dist/cli.js" "$@"
fi

exec /bin/sh "$plugin_root/run.sh" "$@"
