#!/bin/bash
set -euo pipefail
test "$(id -u)" -eq 0
uid=$(id -u classroom-auth)
cat >/etc/nftables.d/classroom-auth.nft <<EOF
add rule inet filter output meta skuid $uid ct state established,related accept
add rule inet filter output meta skuid $uid ip daddr 127.0.0.1 tcp dport 5433 accept
add rule inet filter output meta skuid $uid ip daddr { 127.0.0.53, 127.0.0.54, 169.254.169.254 } udp dport 53 accept
add rule inet filter output meta skuid $uid ip daddr { 127.0.0.53, 127.0.0.54, 169.254.169.254 } tcp dport 53 accept
add rule inet filter output meta skuid $uid ip daddr { 127.0.0.0/8, 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, 169.254.0.0/16 } reject
add rule inet filter output meta skuid $uid ip6 daddr { ::1, fc00::/7, fe80::/10 } reject
EOF
nft -c -f /etc/nftables.conf
systemctl reload nftables
setquota -u postgres 5242880 6291456 350000 400000 /var/lib/classroom
setquota -u classroom-auth 196608 262144 30000 40000 /var/lib/classroom
install -d -m 0755 /etc/systemd/system/postgresql@15-classroom.service.d
cat >/etc/systemd/system/postgresql@15-classroom.service.d/limits.conf <<'EOF'
[Service]
MemoryMax=768M
EOF
systemctl daemon-reload
