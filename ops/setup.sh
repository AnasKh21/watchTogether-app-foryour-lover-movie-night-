#!/usr/bin/env bash
# Our Cinema: one-time laptop setup (WSL Ubuntu). Safe to run again.
# It asks for your password (sudo) and opens a Tailscale sign-in link once.
set -euo pipefail

cd "$(dirname "$0")/.."
say() { printf '\n\033[1;33m▸ %s\033[0m\n' "$*"; }
ok() { printf '  \033[32m✓\033[0m %s\n' "$*"; }
fail() { printf '\n\033[31m✗ %s\033[0m\n' "$*" >&2; exit 1; }

# 1. systemd (tailscaled runs as a service)
say "Checking systemd in WSL"
if [ "$(ps -p 1 -o comm= 2>/dev/null)" != "systemd" ]; then
  printf '[boot]\nsystemd=true\n' | sudo tee /etc/wsl.conf >/dev/null
  cat <<'EOF'
  systemd was off, and is now switched on. Two steps, then run this script again:
    1. In Windows PowerShell:  wsl --shutdown
    2. Reopen Ubuntu, then:     ~/projects/watchTogether/ops/setup.sh
EOF
  exit 0
fi
ok "systemd is running"

# 2. Node dependencies
say "Installing the app's dependencies"
command -v npm >/dev/null || fail "npm not found. Install Node.js 22 first: https://nodejs.org"
npm install --no-audit --no-fund >/dev/null
ok "npm install done"

# 3. Tailscale
say "Tailscale"
if ! command -v tailscale >/dev/null; then
  curl -fsSL https://tailscale.com/install.sh | sh
fi
ok "tailscale installed ($(tailscale version | head -1))"

ts_json() { tailscale status --json 2>/dev/null || echo '{}'; }
ts_field() { ts_json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s||"{}");const v=process.argv[1].split(".").reduce((o,k)=>o&&o[k],j);console.log(Array.isArray(v)?v.join(" "):(v??""))})' "$1"; }

if [ "$(ts_field BackendState)" != "Running" ]; then
  echo "  Sign in with the link below (use the same account on your iPhone's Tailscale app)."
  sudo tailscale up --operator="$USER"
fi
sudo tailscale set --operator="$USER" >/dev/null 2>&1 || true
ok "signed in to Tailscale"

# 4. HTTPS certificates (Safari needs HTTPS for the camera)
say "HTTPS address"
if [ -z "$(ts_field CertDomains)" ]; then
  echo "  Open https://login.tailscale.com/admin/dns"
  if [ "$(ts_field CurrentTailnet.MagicDNSEnabled)" != "true" ]; then
    echo "    • turn on MagicDNS"
  else
    echo "    • MagicDNS is already on ✓"
  fi
  echo "    • scroll to the bottom, \"HTTPS Certificates\" → Enable HTTPS"
  echo "  Waiting for it (checks every 5 s, Ctrl+C to stop)…"
  until [ -n "$(ts_field CertDomains)" ]; do sleep 5; done
fi
DNS_NAME="$(ts_field Self.DNSName)"; DNS_NAME="${DNS_NAME%.}"
PUBLIC_URL="https://${DNS_NAME}"
mkdir -p data
printf '{\n  "publicUrl": "%s"\n}\n' "$PUBLIC_URL" > data/config.json
ok "your cinema address: $PUBLIC_URL"

# 5. Put HTTPS in front of the app (127.0.0.1:8080)
say "Connecting ${PUBLIC_URL} → the app"
if ! tailscale serve --bg 8080 >/dev/null 2>&1; then
  tailscale serve --bg --https=443 http://127.0.0.1:8080 >/dev/null 2>&1 \
    || fail "tailscale serve failed. Run 'tailscale serve --help' and tell me what it says."
fi
ok "tailscale serve is on"

cat <<EOF

All set. Now:
  1. Start the cinema:   npm start
     It prints YOUR ticket link. Open it on your iPhone (Tailscale app on, same account).
  2. On your iPhone: Share → Add to Home Screen.
  3. Settings → Invite setup builds the message for her.

EOF
