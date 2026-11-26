#!/bin/bash
set -euo pipefail
test "$(id -u)" -eq 0
export DEBIAN_FRONTEND=noninteractive
apt-get install -y quota xauth x11-utils
install -d -m 0711 /var/lib/classroom/tenants
if ! findmnt -no OPTIONS /var/lib/classroom | grep -qw usrquota; then
  sed -i '\| /var/lib/classroom |s/defaults,nodev,nosuid,noexec/defaults,nodev,nosuid,noexec,usrquota/' /etc/fstab
  mount -o remount,usrquota /var/lib/classroom
  quotacheck -cum /var/lib/classroom
fi
quotaon -p /var/lib/classroom | grep -q 'is on' || quotaon -u /var/lib/classroom

version=24.22.0
archive=node-v$version-linux-x64.tar.xz
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
cd "$work"
curl --fail --silent --show-error --location --proto '=https' --tlsv1.2 "https://nodejs.org/dist/v$version/$archive" -o "$archive"
curl --fail --silent --show-error --location --proto '=https' --tlsv1.2 "https://nodejs.org/dist/v$version/SHASUMS256.txt" -o SHASUMS256.txt
grep "  $archive\$" SHASUMS256.txt | sha256sum --check --strict
test ! -e /opt/classroom/node
tar -xJf "$archive" -C /opt/classroom
mv "/opt/classroom/node-v$version-linux-x64" /opt/classroom/node
export PATH=/opt/classroom/node/bin:$PATH
cd /opt/classroom/app
npm ci --omit=dev --ignore-scripts --no-audit --no-fund
chmod 0755 ops/cloud/*.sh
chown -R root:root /opt/classroom
chmod -R go-w /opt/classroom
install -m 0644 ops/cloud/classroom@.service /etc/systemd/system/classroom@.service
systemctl daemon-reload
