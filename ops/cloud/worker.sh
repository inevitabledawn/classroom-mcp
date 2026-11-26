#!/bin/bash
set -euo pipefail
umask 077
: "${DISPLAY:?A unique display is required for each worker}"
export XAUTHORITY="$RUNTIME_DIRECTORY/Xauthority"
export XDG_RUNTIME_DIR="$RUNTIME_DIRECTORY"
touch "$XAUTHORITY"
xauth -f "$XAUTHORITY" add "$DISPLAY" . "$(mcookie)"
Xvfb "$DISPLAY" -screen 0 1280x900x24 -nolisten tcp -auth "$XAUTHORITY" &
xvfb_pid=$!
trap 'kill "$xvfb_pid" 2>/dev/null || true' EXIT
for attempt in $(seq 1 50); do
  if xdpyinfo -display "$DISPLAY" >/dev/null 2>&1; then break; fi
  sleep .1
done
xdpyinfo -display "$DISPLAY" >/dev/null
# Private pilot only: VNC/websocket access is loopback-bound and requires IAP SSH.
x11vnc -display "$DISPLAY" -auth "$XAUTHORITY" -localhost -no6 -rfbport "$VNC_PORT" -rfbauth "$HOME/vnc-password" -forever -shared -quiet >/dev/null 2>&1 &
websockify --web=/usr/share/novnc "127.0.0.1:$NOVNC_PORT" "127.0.0.1:$VNC_PORT" >/dev/null 2>&1 &
/opt/classroom/node/bin/node dist/daemon.js &
daemon_pid=$!
trap 'kill -TERM "$daemon_pid" 2>/dev/null || true; wait "$daemon_pid" || true' TERM INT
wait "$daemon_pid"
