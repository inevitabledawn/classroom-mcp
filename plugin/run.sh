#!/bin/sh
set -eu
plugin_root=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
if [ "${1:-}" = mcp ]; then
  shift
  exec "$plugin_root/node_modules/node/bin/node" "$plugin_root/dist/mcp.js" "$@"
fi
exec "$plugin_root/node_modules/node/bin/node" "$plugin_root/dist/cli.js" "$@"
