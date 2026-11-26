#!/bin/bash
set -euo pipefail
umask 077
test "$(id -u)" -eq 0
tenant=${1:?Usage: receive-session.sh TENANT [--check]}
[[ "$tenant" =~ ^[a-z][a-z0-9]{0,19}$ ]] || exit 2
[[ $# -eq 1 || ( $# -eq 2 && "$2" == --check ) ]] || exit 2
app=/opt/classroom/app
node=/opt/classroom/node/bin/node
user=classroom-$tenant
unit=classroom@$tenant.service
set -a
source "/etc/classroom/$tenant.env"
set +a
test -x "$node"
test -f "$app/ops/cloud/receive-session.mjs"
test -f "$app/ops/cloud/session-state.mjs"
test -f "$app/dist/browser.js"
test ! -e "$CLASSROOM_STATE_DIR/session-transfer-pending"
systemctl is-active --quiet "$unit"
if [[ ${2:-} == --check ]]; then
  echo 'Cloud session receiver is ready.'
  exit 0
fi
exec 9>"/run/lock/classroom-session-$tenant.lock"
flock -n 9
test ! -e "$CLASSROOM_STATE_DIR/session-transfer-pending"
run() { runuser -u "$user" -- "$node" "$app/ops/cloud/receive-session.mjs" "$1"; }
recover() {
  trap - EXIT HUP INT TERM
  systemctl stop "$unit"
  if ! run rollback; then
    echo 'Rollback failed; worker remains stopped. Operator recovery required.' >&2
    exit 1
  fi
  systemctl start "$unit"
  echo 'Transfer failed; previous profile restored. Google may require cloud sign-in.' >&2
  exit 1
}
systemctl stop "$unit"
trap recover EXIT HUP INT TERM
run receive
systemctl start "$unit"
for attempt in $(seq 1 30); do
  if curl --silent --max-time 1 "http://127.0.0.1:$CLASSROOM_PORT/health" >/dev/null; then break; fi
  sleep 1
done
run verify
run finish
trap - EXIT HUP INT TERM
echo 'Session transfer complete. Previous profile retained in the private state directory.'
