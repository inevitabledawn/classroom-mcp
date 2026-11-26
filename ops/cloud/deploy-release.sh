#!/bin/bash
# Invoked as root by the restricted main-branch GitHub deployment identity.
set -euo pipefail
[[ "${CLASSROOM_ENABLE_CLOUD:-}" == 1 ]] || { echo "Cloud deployment paused; use the local pilot." >&2; exit 1; }
test "$(id -u)" -eq 0
release=${1:?Usage: deploy-release.sh COMMIT ARCHIVE SHA256}
archive=${2:?}
checksum=${3:?}
[[ "$release" =~ ^[a-f0-9]{40}$ && "$checksum" =~ ^[a-f0-9]{64}$ ]] || exit 2
[[ "$archive" == /tmp/classroom-"$release".tar.gz ]] || exit 2
exec 9>/run/classroom-deploy.lock
flock -n 9
export PATH=/opt/classroom/node/bin:$PATH
root=/opt/classroom
install -d -m 0755 "$root/releases"
printf '%s  %s\n' "$checksum" "$archive" | sha256sum --check --status
candidate=$(mktemp -d "$root/releases/$release.XXXXXX")
chmod 0755 "$candidate"
python3 /tmp/classroom-extract-release.py "$archive" "$candidate"
cd "$candidate"
npm ci --omit=dev --ignore-scripts --no-audit --no-fund
chmod -R go+rX "$candidate"
node --check dist/remote-mcp.js
caddy validate --config ops/cloud/Caddyfile
# Build initial routing from existing bindings, never invent or change a subject.
if ! test -f /etc/classroom/routes.json; then
  python3 - <<'PY'
import json, os
from pathlib import Path
routes = {}
for path in Path('/etc/classroom').glob('*-oauth.env'):
    config = dict(line.split('=', 1) for line in path.read_text().splitlines() if '=' in line)
    subject, port = config['CLASSROOM_SUBJECT'], int(config['CLASSROOM_REMOTE_PORT'])
    if not subject or subject == 'pending-owner-binding' or subject in routes or port in routes.values() or not 47331 <= port <= 47333:
        raise ValueError('invalid_existing_binding')
    routes[subject] = port
if not routes:
    raise ValueError('no_bound_workers')
fd = os.open('/etc/classroom/routes.json', os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
with os.fdopen(fd, 'w') as out:
    json.dump(routes, out)
PY
fi
previous=$(readlink -f "$root/app")
backup=$root/releases/pre-$release
cp /etc/caddy/Caddyfile "$candidate/previous-Caddyfile"
mapfile -t workers < <(systemctl list-units 'classroom@*.service' --state=active --no-legend | awk '{print $1}')
mapfile -t gateways < <(systemctl list-units 'classroom-mcp@*.service' --state=active --no-legend | awk '{print $1}')
router_was_active=false
systemctl is-active --quiet classroom-router && router_was_active=true
memory_was_active=false
systemctl is-active --quiet classroom-memory.timer && memory_was_active=true
switched=false
rollback() {
  status=$?
  trap - EXIT
  if test "$status" -ne 0; then
    systemctl stop classroom-memory.timer classroom-memory.service || true
    systemctl stop classroom-router || true
    systemctl stop 'classroom-mcp@*.service' || true
    if $switched; then
      if ((${#workers[@]})); then systemctl stop "${workers[@]}" || true; fi
      ln -s "$previous" "$root/rollback-$release"
      mv -Tf "$root/rollback-$release" "$root/app"
    fi
    cp "$candidate/previous-Caddyfile" /etc/caddy/Caddyfile
    if ((${#workers[@]})); then systemctl start "${workers[@]}" || true; fi
    if ((${#gateways[@]})); then systemctl start "${gateways[@]}" || true; fi
    if $router_was_active; then systemctl start classroom-router || true; else systemctl disable classroom-router || true; fi
    if $memory_was_active; then systemctl start classroom-memory.timer || true; else systemctl disable classroom-memory.timer || true; fi
    systemctl reload caddy || true
    echo 'Deployment failed; previous application and ingress restored. Verify service state.' >&2
  fi
  exit "$status"
}
trap rollback EXIT
systemctl stop classroom-router 2>/dev/null || true
if ((${#gateways[@]})); then systemctl stop "${gateways[@]}"; fi
python3 ops/cloud/check-workers.py --idle "${workers[@]}"
if ((${#workers[@]})); then systemctl stop "${workers[@]}"; fi
if ! test -L "$root/app"; then
  test ! -e "$backup"
  mv "$root/app" "$backup"
  previous=$backup
  switched=true
fi
ln -s "$candidate" "$root/next-$release"
mv -Tf "$root/next-$release" "$root/app"
switched=true
install -m 0644 ops/cloud/classroom-router.service /etc/systemd/system/classroom-router.service
install -m 0644 ops/cloud/classroom-memory.service ops/cloud/classroom-memory.timer /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now classroom-memory.timer
systemctl start classroom-memory.service
if ((${#workers[@]})); then systemctl start "${workers[@]}"; fi
# Start gateways only for running workers; disabled capacity fixtures stay disabled.
for worker in "${workers[@]}"; do
  tenant=${worker#classroom@}; tenant=${tenant%.service}
  if test -f "/etc/classroom/$tenant-oauth.env"; then systemctl start "classroom-mcp@$tenant"; fi
done
systemctl enable --now classroom-router
for attempt in $(seq 1 30); do
  if curl -fsS --max-time 5 -H 'Host: classroom.example.com' http://127.0.0.1:47330/.well-known/oauth-protected-resource/mcp >/dev/null; then break; fi
  sleep 1
done
curl -fsS --max-time 5 -H 'Host: classroom.example.com' http://127.0.0.1:47330/.well-known/oauth-protected-resource/mcp >/dev/null
install -m 0644 ops/cloud/Caddyfile /etc/caddy/Caddyfile
systemctl reload caddy
code=$(curl -sS --max-time 15 -o /dev/null -w '%{http_code}' https://classroom.example.com/mcp)
test "$code" = 401
python3 ops/cloud/check-workers.py "${workers[@]}"
python3 ops/cloud/check-oauth.py
printf '%s\n' "$release" > "$candidate/REVISION"
trap - EXIT
echo "Deployed $release; previous release retained at $previous"
