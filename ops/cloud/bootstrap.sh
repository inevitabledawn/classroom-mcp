#!/bin/bash
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get -y full-upgrade
apt-get install -y unattended-upgrades apt-listchanges nftables auditd debsums lynis chromium xvfb xauth x11-utils x11vnc novnc websockify curl ca-certificates python3 poppler-utils quota

cat >/etc/ssh/sshd_config.d/00-classroom.conf <<'EOF'
PermitRootLogin no
PasswordAuthentication no
KbdInteractiveAuthentication no
X11Forwarding no
AllowAgentForwarding no
MaxAuthTries 3
EOF
sshd -t
systemctl reload ssh

cat >/etc/nftables.conf <<'EOF'
#!/usr/sbin/nft -f
flush ruleset
table inet filter {
  chain input {
    type filter hook input priority 0; policy drop;
    iifname "lo" accept
    ct state invalid drop
    ct state established,related accept
    ip saddr 35.235.240.0/20 tcp dport 22 accept
    ip protocol icmp accept
    ip6 nexthdr ipv6-icmp accept
    udp sport 67 udp dport 68 accept
  }
  chain forward { type filter hook forward priority 0; policy drop; }
  chain output { type filter hook output priority 0; policy accept; }
}
EOF
nft -c -f /etc/nftables.conf
systemctl enable --now nftables auditd
systemctl restart nftables
cat >/etc/apt/apt.conf.d/20auto-upgrades <<'EOF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
EOF
cat >/etc/apt/apt.conf.d/52classroom <<'EOF'
Unattended-Upgrade::Automatic-Reboot "false";
EOF
cat >/etc/sysctl.d/60-classroom.conf <<'EOF'
kernel.kptr_restrict=2
kernel.dmesg_restrict=1
fs.protected_hardlinks=1
fs.protected_symlinks=1
net.ipv4.conf.all.accept_redirects=0
net.ipv4.conf.default.accept_redirects=0
net.ipv4.conf.all.send_redirects=0
net.ipv4.conf.default.send_redirects=0
net.ipv6.conf.all.accept_redirects=0
EOF
sysctl --system >/dev/null

# Format only the explicitly provisioned new profile disk, never a boot device.
disk=/dev/disk/by-id/google-classroom-state
test -b "$disk"
if ! blkid "$disk" >/dev/null 2>&1; then
  test "$(lsblk -ndo TYPE "$disk")" = disk
  test -z "$(lsblk -nro MOUNTPOINT "$disk" | tr -d '[:space:]')"
  mkfs.ext4 -L classroom-state "$disk"
fi
install -d -m 0755 /var/lib/classroom
uuid=$(blkid -s UUID -o value "$disk")
grep -q "UUID=$uuid " /etc/fstab || printf 'UUID=%s /var/lib/classroom ext4 defaults,nodev,nosuid,noexec 0 2\n' "$uuid" >>/etc/fstab
mountpoint -q /var/lib/classroom || mount /var/lib/classroom
install -d -m 0711 /var/lib/classroom/tenants
install -d -m 0755 /opt/classroom
install -d -m 0700 /var/log/classroom-audit
date -u +%FT%TZ >/var/log/classroom-audit/bootstrap-complete
