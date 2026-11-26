#!/bin/bash
set -euo pipefail
test "$(id -u)" -eq 0
systemctl disable --now exim4 2>/dev/null || true
systemctl disable --now avahi-daemon.socket avahi-daemon.service 2>/dev/null || true
chmod 0755 /opt/classroom/app/ops/cloud/*.sh
install -d -m 0755 /etc/systemd/resolved.conf.d
cat >/etc/systemd/resolved.conf.d/classroom.conf <<'EOF'
[Resolve]
LLMNR=no
MulticastDNS=no
EOF
systemctl restart systemd-resolved
cat >/etc/audit/rules.d/classroom.rules <<'EOF'
-w /etc/classroom/ -p wa -k classroom_config
-w /etc/nftables.conf -p wa -k classroom_firewall
-w /etc/nftables.d/ -p wa -k classroom_firewall
-w /etc/ssh/sshd_config.d/ -p wa -k classroom_ssh
-w /opt/classroom/app/ -p wa -k classroom_code
EOF
augenrules --load
install -m 0644 /opt/classroom/app/ops/cloud/classroom@.service /etc/systemd/system/classroom@.service
systemctl daemon-reload
