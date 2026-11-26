#!/bin/bash
set -euo pipefail
test "$(id -u)" -eq 0
tenant=${1:?Usage: provision-tenant.sh TENANT SLOT}
slot=${2:?Usage: provision-tenant.sh TENANT SLOT}
[[ "$tenant" =~ ^[a-z][a-z0-9]{0,19}$ ]] || exit 2
[[ "$slot" =~ ^[1-3]$ ]] || exit 2
user=classroom-$tenant
home=/var/lib/classroom/tenants/$tenant
install -d -m 0700 /etc/classroom
test ! -e "/etc/classroom/$tenant.env"
! getent passwd "$user" >/dev/null
! grep -q "^CLASSROOM_PORT=$((47230 + slot))$" /etc/classroom/*.env 2>/dev/null
useradd --system --user-group --home-dir "$home" --shell /usr/sbin/nologin "$user"
install -d -m 0700 -o "$user" -g "$user" "$home" "$home/state" "$home/uploads" "$home/downloads"
# Unix uid quotas bound profiles, uploads, caches and journals together.
setquota -u "$user" 3670016 4194304 350000 400000 /var/lib/classroom
cat >"/etc/classroom/$tenant.env" <<EOF
HOME=$home
DISPLAY=:$((100 + slot))
CLASSROOM_STATE_DIR=$home/state
CLASSROOM_UPLOAD_ROOT=$home/uploads
CLASSROOM_DOWNLOAD_DIR=$home/downloads
CLASSROOM_PORT=$((47230 + slot))
VNC_PORT=$((5900 + slot))
NOVNC_PORT=$((6080 + slot))
EOF
chmod 0600 "/etc/classroom/$tenant.env"
"$(dirname "$0")/worker-firewall.sh" "$user"
# VNC truncates passwords to eight characters; the additional access boundary is IAP.
python3 - "$home" "$user" <<'PY'
import os, pwd, secrets, string, subprocess, sys
home, user = sys.argv[1:]
password = ''.join(secrets.choice(string.ascii_letters + string.digits) for _ in range(8))
path = home + '/vnc-password.txt'
fd = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
with os.fdopen(fd, 'w') as out:
    out.write(password)
# x11vnc's storepasswd accepts stdin when only an output path is provided.
subprocess.run(['x11vnc', '-storepasswd', home + '/vnc-password'],
               input=(password + '\n' + password + '\ny\n').encode(),
               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True)
account = pwd.getpwnam(user)
for name in ['vnc-password', 'vnc-password.txt']:
    os.chown(home + '/' + name, account.pw_uid, account.pw_gid)
    os.chmod(home + '/' + name, 0o600)
PY
systemctl enable --now "classroom@$tenant"
echo "Created isolated worker $tenant; local-only ports $((47230 + slot)), $((6080 + slot))."
