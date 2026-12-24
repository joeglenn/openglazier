#!/usr/bin/env bash
# Prepares a fresh Ubuntu 24.04 or 26.04 LTS droplet for OpenGlazier. Run as root from a checkout of this repo
# (infra/scripts/), as many times as needed: every step is idempotent. Then: openglazier-host start <tag>.
# The droplet is single-purpose with no untrusted local users (the app listens on 127.0.0.1:3000).
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "bootstrap-vps.sh: run as root" >&2; exit 1; }
here=$(dirname "$(readlink -f "$0")")
export DEBIAN_FRONTEND=noninteractive

# Keep local config files on upgrade instead of asking (there is no terminal to answer).
apt_get() { apt-get -y -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold "$@"; }
apt-get update
apt_get upgrade
apt_get install docker.io ufw fail2ban unattended-upgrades curl

# Docker: rotated local logs, so a chatty container can never fill the disk.
daemon='{"log-driver":"local","log-opts":{"max-size":"20m","max-file":"5"}}'
if [ "$(cat /etc/docker/daemon.json 2>/dev/null)" != "$daemon" ]; then
  install -d /etc/docker
  printf '%s\n' "$daemon" >/etc/docker/daemon.json
  systemctl restart docker
fi
systemctl enable --now docker

# Firewall: SSH, HTTP, HTTPS and HTTP/3 only. The container uses --network host, so Docker adds no rules around UFW.
ufw default deny incoming
ufw default allow outgoing
for p in 22/tcp 80/tcp 443/tcp 443/udp; do ufw allow "$p"; done
ufw --force enable

# SSH: keys only. 00- sorts before cloud-init's 50-cloud-init.conf, and sshd keeps the first value it reads.
printf '%s\n' 'PasswordAuthentication no' 'KbdInteractiveAuthentication no' 'PermitRootLogin prohibit-password' \
  >/etc/ssh/sshd_config.d/00-openglazier.conf
sshd -t
systemctl try-reload-or-restart ssh

# fail2ban's sshd jail, reading the journal (there is no auth.log without rsyslog).
printf '%s\n' '[sshd]' 'enabled = true' 'backend = systemd' >/etc/fail2ban/jail.d/openglazier.conf
systemctl enable --now fail2ban
systemctl restart fail2ban

# Security updates every day, rebooting at 04:30 when one needs it (the container has --restart unless-stopped).
printf '%s\n' 'APT::Periodic::Update-Package-Lists "1";' 'APT::Periodic::Unattended-Upgrade "1";' \
  >/etc/apt/apt.conf.d/20auto-upgrades
printf '%s\n' 'Unattended-Upgrade::Automatic-Reboot "true";' 'Unattended-Upgrade::Automatic-Reboot-Time "04:30";' \
  >/etc/apt/apt.conf.d/52openglazier
systemctl enable --now unattended-upgrades

# 2 GB of swap for bursts (the container itself is capped at --memory 6g).
if [ ! -f /swapfile ]; then
  fallocate -l 2G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
fi
swapon --show=NAME --noheadings | grep -qx /swapfile || swapon /swapfile
grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >>/etc/fstab
echo 'vm.swappiness=10' >/etc/sysctl.d/90-openglazier.conf
sysctl -q --system

# The env file holds every secret (SMTP, Stripe, restic, B2): root only, never in the repo or a chat.
install -d -m 700 /etc/openglazier
[ -f /etc/openglazier/env ] || touch /etc/openglazier/env
chmod 600 /etc/openglazier/env

install -d /usr/local/lib/openglazier
install -m 755 "$here/og-host.sh" "$here/smoke.sh" /usr/local/lib/openglazier/
ln -sf /usr/local/lib/openglazier/og-host.sh /usr/local/sbin/openglazier-host

# A restore drill on the 1st of every month at 05:00.
cron='0 5 1 * * /usr/local/sbin/openglazier-host drill >>/var/log/openglazier-drill.log 2>&1'
{ crontab -l 2>/dev/null | grep -vF 'openglazier-host drill' || true; echo "$cron"; } | crontab -

echo "bootstrap-vps.sh: done. Next: edit /etc/openglazier/env (docs/ops/README.md), then openglazier-host start <tag>"
