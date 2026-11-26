#!/bin/bash
set -euo pipefail
test "$(id -u)" -eq 0
user=${1:?Usage: worker-firewall.sh classroom-TENANT}
[[ "$user" =~ ^classroom-[a-z][a-z0-9]{0,19}$ ]] || exit 2
uid=$(id -u "$user")
tenant=${user#classroom-}
port=$(sed -n 's/^CLASSROOM_PORT=//p' "/etc/classroom/$tenant.env")
vnc=$(sed -n 's/^VNC_PORT=//p' "/etc/classroom/$tenant.env")
web=$(sed -n 's/^NOVNC_PORT=//p' "/etc/classroom/$tenant.env")
[[ "$port" =~ ^[0-9]+$ && "$vnc" =~ ^[0-9]+$ && "$web" =~ ^[0-9]+$ ]] || exit 2
install -d -m 0755 /etc/nftables.d
touch /etc/nftables.d/classroom-workers.nft
grep -q 'include "/etc/nftables.d/\*.nft"' /etc/nftables.conf || echo 'include "/etc/nftables.d/*.nft"' >>/etc/nftables.conf
if ! grep -q "meta skuid $uid " /etc/nftables.d/classroom-workers.nft; then
  cat >>/etc/nftables.d/classroom-workers.nft <<EOF
add rule inet filter output meta skuid $uid ip daddr 169.254.169.254 udp dport 53 accept
add rule inet filter output meta skuid $uid ip daddr 169.254.169.254 tcp dport 53 accept
add rule inet filter output meta skuid $uid ip daddr { 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, 169.254.0.0/16 } reject
add rule inet filter output meta skuid $uid ip6 daddr { fc00::/7, fe80::/10 } reject
EOF
fi
if ! grep -q "meta skuid $uid ip daddr 127.0.0.0/8" /etc/nftables.d/classroom-workers.nft; then
  cat >>/etc/nftables.d/classroom-workers.nft <<EOF
add rule inet filter output meta skuid $uid ct state established,related accept
add rule inet filter output meta skuid $uid ip daddr 127.0.0.0/8 udp dport 53 accept
add rule inet filter output meta skuid $uid ip daddr 127.0.0.0/8 tcp dport { 53, $port, $vnc, $web } accept
add rule inet filter output meta skuid $uid ip daddr 127.0.0.0/8 reject
add rule inet filter output meta skuid $uid ip6 daddr ::1 reject
EOF
fi
nft -c -f /etc/nftables.conf
systemctl reload nftables
