#!/bin/bash
# classroom.example.com is a reserved placeholder; replace it in this script and the Caddyfile before enabling cloud.
set -euo pipefail
test "$(id -u)" -eq 0
umask 077
test ! -e /etc/classroom/keycloak.env
base=$(podman image inspect quay.io/keycloak/keycloak:26.8.1 --format '{{.Digest}}')
[[ "$base" =~ ^sha256:[a-f0-9]{64}$ ]] || exit 2
test "$base" = sha256:a78d6b79572168cb25886b80a8b5b8d4ed4390743e3eecb810538683e209dd6b
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
printf 'FROM quay.io/keycloak/keycloak@%s\nRUN /opt/keycloak/bin/kc.sh build --db=postgres --health-enabled=true --http-relative-path=/auth --features=cimd,resource-indicators\n' "$base" >"$work/Containerfile"
podman build --network=host --pull=never -t localhost/classroom-keycloak:26.8.1 -f "$work/Containerfile" "$work"
podman image inspect localhost/classroom-keycloak:26.8.1 --format 'sha256:{{.Id}}' >/etc/classroom/keycloak-image
useradd --system --user-group --home-dir /var/lib/classroom/keycloak --shell /usr/sbin/nologin classroom-auth
install -d -m 0700 -o classroom-auth -g classroom-auth /var/lib/classroom/keycloak
install -d -m 0755 -o classroom-auth -g classroom-auth /var/lib/classroom/keycloak/import
pg_createcluster 15 classroom --port=5433 --datadir=/var/lib/classroom/authdb --start
python3 - <<'PY'
import os, secrets, subprocess
password = secrets.token_hex(32)
admin = secrets.token_urlsafe(32)
# Generated hex is SQL-safe; credentials go through stdin, never process arguments.
subprocess.run(['runuser', '-u', 'postgres', '--', 'psql', '-p', '5433', '-v', 'ON_ERROR_STOP=1'],
  input=f"CREATE ROLE classroom_auth LOGIN PASSWORD '{password}';\nCREATE DATABASE classroom_auth OWNER classroom_auth;\n".encode(),
  check=True, stdout=subprocess.DEVNULL)
values = {
  'KC_DB': 'postgres', 'KC_DB_URL': 'jdbc:postgresql://127.0.0.1:5433/classroom_auth',
  'KC_DB_USERNAME': 'classroom_auth', 'KC_DB_PASSWORD': password,
  'KC_HOSTNAME': 'https://classroom.example.com/auth', 'KC_HTTP_RELATIVE_PATH': '/auth',
  'KC_HTTP_ENABLED': 'true', 'KC_HTTP_HOST': '127.0.0.1', 'KC_HTTP_PORT': '8180',
  'KC_HTTP_MANAGEMENT_HOST': '127.0.0.1', 'KC_PROXY_HEADERS': 'xforwarded',
  'KC_PROXY_TRUSTED_ADDRESSES': '127.0.0.1', 'KC_CACHE': 'local',
  'KC_HEALTH_ENABLED': 'true', 'KC_BOOTSTRAP_ADMIN_USERNAME': 'bootstrap-admin',
  'KC_BOOTSTRAP_ADMIN_PASSWORD': admin,
}
with open('/etc/classroom/keycloak.env', 'x') as f:
  f.write(''.join(f'{k}={v}\n' for k,v in values.items()))
os.chmod('/etc/classroom/keycloak.env', 0o600)
PY
chmod 0755 /opt/classroom/app/ops/cloud/*.sh
install -m 0644 /opt/classroom/app/ops/cloud/keycloak.service /etc/systemd/system/classroom-keycloak.service
systemctl daemon-reload
"$(dirname "$0")/harden-auth.sh"
systemctl enable --now classroom-keycloak
