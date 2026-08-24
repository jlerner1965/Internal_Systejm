#!/usr/bin/env bash
# One-command install on a fresh Ubuntu server — Oracle Cloud Always Free,
# Google Cloud free e2-micro, or any VPS. Installs Docker, opens ports, adds
# swap on small machines, downloads the code and starts the system.
#
#   With HTTPS (recommended — free domain from duckdns.org):
#       sudo DOMAIN=aragocor.duckdns.org bash setup-server.sh
#   HTTP only (testing):
#       sudo bash setup-server.sh
#
# If the GitHub repository is private, pass a tokenized URL:
#       sudo REPO_URL=https://YOUR_TOKEN@github.com/jlerner1965/Internal_Systejm.git \
#            DOMAIN=aragocor.duckdns.org bash setup-server.sh
#
# Run it again any time to update to the latest code.
set -euo pipefail

DOMAIN="${DOMAIN:-}"
REPO_URL="${REPO_URL:-https://github.com/jlerner1965/Internal_Systejm.git}"
APP_DIR=/opt/aragocor

if [ "$(id -u)" -ne 0 ]; then
  echo "Please run with sudo:  sudo DOMAIN=... bash setup-server.sh"
  exit 1
fi

# --- swap: 1 GB free-tier VMs need it to build the app -----------------------
if [ "$(free -m | awk '/^Mem:/{print $2}')" -lt 1800 ] && [ ! -f /swapfile ]; then
  echo "==> Adding 2 GB swap (small VM)…"
  fallocate -l 2G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

# --- prerequisites -----------------------------------------------------------
if ! command -v git >/dev/null 2>&1; then
  echo "==> Installing git…"
  apt-get update -y && apt-get install -y git
fi
if ! command -v docker >/dev/null 2>&1; then
  echo "==> Installing Docker…"
  curl -fsSL https://get.docker.com | sh
fi

# --- open web ports (Oracle's Ubuntu images ship restrictive iptables) -------
if command -v iptables >/dev/null 2>&1; then
  for p in 80 443 4000; do
    iptables -C INPUT -p tcp --dport "$p" -j ACCEPT 2>/dev/null ||
      iptables -I INPUT -p tcp --dport "$p" -j ACCEPT
  done
  command -v netfilter-persistent >/dev/null 2>&1 && netfilter-persistent save || true
fi
if command -v ufw >/dev/null 2>&1; then
  ufw allow 80/tcp >/dev/null 2>&1 || true
  ufw allow 443/tcp >/dev/null 2>&1 || true
  ufw allow 4000/tcp >/dev/null 2>&1 || true
fi

# --- get / update the code ---------------------------------------------------
# Three ways the code can be here:
#   1. already a git clone            -> pull the latest
#   2. unpacked from an uploaded ZIP  -> use as-is (private-repo flow, no token)
#   3. nothing yet                    -> clone (public repo, or tokenized REPO_URL)
if [ -d "$APP_DIR/.git" ]; then
  echo "==> Updating existing install…"
  git -C "$APP_DIR" pull
elif [ -f "$APP_DIR/docker-compose.yml" ]; then
  echo "==> Using the uploaded copy in $APP_DIR (no git — update by uploading a new ZIP)."
else
  echo "==> Downloading the system…"
  git clone "$REPO_URL" "$APP_DIR"
fi
cd "$APP_DIR"

# --- start -------------------------------------------------------------------
if [ -n "$DOMAIN" ]; then
  echo "==> Starting with automatic HTTPS for $DOMAIN…"
  DOMAIN="$DOMAIN" docker compose -f docker-compose.https.yml up -d --build
  echo
  echo "Done. Once your DNS name points at this server's IP, open:"
  echo "    https://$DOMAIN"
else
  echo "==> Starting (HTTP only — fine for testing)…"
  docker compose up -d --build
  IP="$(curl -fs ifconfig.me 2>/dev/null || hostname -I | awk '{print $1}')"
  echo
  echo "Done. Open:  http://$IP:4000"
fi
echo
echo "First-start logins are in the app log:"
echo "    sudo docker compose -f $APP_DIR/docker-compose${DOMAIN:+.https}.yml logs aragocor | head -20"
echo "Change every password after first sign-in."
