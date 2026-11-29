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
TS_IP="$(tailscale ip -4 2>/dev/null | head -1)"
[ -n "$TS_IP" ] || fail "Tailscale has no 100.x address yet. Run 'tailscale status' and tell me what it says."
ok "signed in to Tailscale (this laptop is $TS_IP)"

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
printf '{\n  "publicUrl": "%s",\n  "turnIp": "%s"\n}\n' "$PUBLIC_URL" "$TS_IP" > data/config.json
ok "your cinema address: $PUBLIC_URL"

# 5. Put HTTPS in front of the app (127.0.0.1:8080)
say "Connecting ${PUBLIC_URL} → the app"
if ! tailscale serve --bg 8080 >/dev/null 2>&1; then
  tailscale serve --bg --https=443 http://127.0.0.1:8080 >/dev/null 2>&1 \
    || fail "tailscale serve failed. Run 'tailscale serve --help' and tell me what it says."
fi
ok "tailscale serve is on"

APT_UPDATED=""
apt_install() {
  [ -n "$APT_UPDATED" ] || { sudo apt-get update -qq; APT_UPDATED=1; }
  sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq "$@" >/dev/null
}
TSX=./node_modules/.bin/tsx

# 6. Docker Engine + compose plugin (Docker's own apt repo), inside WSL
say "Docker"
DOCKER_BIN="$(command -v docker || true)"
case "$(readlink -f "${DOCKER_BIN:-/nonexistent}")" in
  */docker-desktop/*) fail "This Ubuntu uses Docker Desktop's docker. The relay needs Docker inside Ubuntu itself.
  In Docker Desktop: Settings → Resources → WSL integration → turn Ubuntu off. Then run this script again." ;;
esac
if [ -z "$DOCKER_BIN" ] || ! docker compose version >/dev/null 2>&1; then
  for pkg in docker.io docker-doc docker-compose docker-compose-v2 podman-docker containerd runc; do
    if dpkg -s "$pkg" >/dev/null 2>&1; then sudo apt-get remove -y -qq "$pkg" >/dev/null; fi
  done
  apt_install ca-certificates curl
  sudo install -m 0755 -d /etc/apt/keyrings
  sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  sudo chmod a+r /etc/apt/keyrings/docker.asc
  CODENAME="$(. /etc/os-release && echo "${UBUNTU_CODENAME:-$VERSION_CODENAME}")"
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $CODENAME stable" \
    | sudo tee /etc/apt/sources.list.d/docker.list >/dev/null
  APT_UPDATED=""
  apt_install docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi
sudo systemctl enable --now docker >/dev/null 2>&1 || fail "Docker would not start. Run 'sudo systemctl status docker' and tell me what it says."
if ! id -nG "$USER" | tr ' ' '\n' | grep -qx docker; then
  sudo usermod -aG docker "$USER"
  ok "added you to the docker group (works without sudo after your next Ubuntu restart)"
fi
ok "docker ready ($(docker --version 2>/dev/null || sudo docker --version))"

# Use docker without sudo when the group already applies to this shell.
dc() {
  if docker info >/dev/null 2>&1; then docker compose -f ops/compose.yaml "$@"
  else sudo docker compose -f ops/compose.yaml "$@"; fi
}

# 7. ffmpeg (prepares films for the phones)
say "ffmpeg"
command -v ffmpeg >/dev/null || apt_install ffmpeg
ok "ffmpeg installed"

# 8. Camera relay (coturn): one secret, one config, both in data/
say "Camera relay"
REALM="$(ts_field MagicDNSSuffix)"; REALM="${REALM%.}"
[ -n "$REALM" ] || REALM="${DNS_NAME#*.}"
TURN_CONF="$("$TSX" ops/render-turn-conf.ts "$TS_IP" "$REALM" data)" \
  || fail "Could not write data/turnserver.conf (see the message above)."
printf 'OC_UID=%s\nOC_GID=%s\n' "$(id -u)" "$(id -g)" > ops/.env
mkdir -p data/jellyfin/config data/jellyfin/cache media
ok "relay config ready: turn:${TS_IP}:3478, realm ${REALM} (secret in data/turn-secret)"

# 9. Windows side: mirrored networking + keep-alive in .wslconfig
say "Windows settings for WSL"
WIN_PROFILE="$(cd /mnt/c 2>/dev/null && cmd.exe /c 'echo %USERPROFILE%' 2>/dev/null | tr -d '\r' || true)"
NEED_SHUTDOWN=""
if [ -z "$WIN_PROFILE" ] || [ "$WIN_PROFILE" = "%USERPROFILE%" ]; then
  echo "  Could not ask Windows for your user folder. Add these lines to C:\\Users\\<you>\\.wslconfig yourself:"
  printf '    [wsl2]\n    networkingMode=mirrored\n    vmIdleTimeout=-1\n'
  NEED_SHUTDOWN=1
else
  WSLCONFIG="$(wslpath -u "$WIN_PROFILE")/.wslconfig"
  case "$("$TSX" ops/apply-wslconfig.ts "$WSLCONFIG")" in
    changed) ok "updated $WIN_PROFILE\\.wslconfig (old copy saved next to it as .wslconfig.bak-…)"; NEED_SHUTDOWN=1 ;;
    unchanged) ok "$WIN_PROFILE\\.wslconfig already has mirrored networking and the keep-alive" ;;
    *) fail "Could not update $WSLCONFIG" ;;
  esac
fi
WIN_BUILD="$(cd /mnt/c 2>/dev/null && cmd.exe /c ver 2>/dev/null | tr -d '\r' | sed -n 's/.*[^0-9]10\.0\.\([0-9]*\).*/\1/p' || true)"
if [ -n "$WIN_BUILD" ] && [ "$WIN_BUILD" -lt 22621 ]; then
  echo "  ⚠ Mirrored networking needs Windows 11 22H2 or newer (this is build $WIN_BUILD). Run Windows Update first."
fi
if command -v wslinfo >/dev/null && [ "$(wslinfo --networking-mode 2>/dev/null || true)" != "mirrored" ]; then
  NEED_SHUTDOWN=1
fi

DISTRO="${WSL_DISTRO_NAME:-Ubuntu}"
TASK="Our Cinema keep-alive"
cat <<EOF

  Once, in Windows: Start → type PowerShell → right-click → Run as administrator.
  Paste these two commands (safe to paste again later):

  Register-ScheduledTask -TaskName "$TASK" -Force -Trigger (New-ScheduledTaskTrigger -AtLogOn -User \$env:USERNAME) -Action (New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -WindowStyle Hidden -Command wsl.exe -d $DISTRO --exec sleep infinity") -Settings (New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries)

  Remove-NetFirewallHyperVRule -Name OurCinemaTailscale -ErrorAction SilentlyContinue; New-NetFirewallHyperVRule -Name OurCinemaTailscale -DisplayName "Our Cinema: Tailscale UDP 41641" -Direction Inbound -VMCreatorId '{40E0AC32-46A5-438A-A0B2-2B479E8F2E90}' -Protocol UDP -LocalPorts 41641 -Action Allow

  The first keeps Ubuntu running after you sign in to Windows; the second lets
  Tailscale's direct connection (UDP 41641) reach Ubuntu.
EOF
if [ -n "$NEED_SHUTDOWN" ]; then
  cat <<EOF

  Then, once, in the same PowerShell window:
    wsl --shutdown
    Start-ScheduledTask -TaskName "$TASK"
  and reopen Ubuntu. (Mirrored networking starts only after that restart.)
EOF
fi

# 10. Start coturn and Jellyfin (they come back by themselves after a restart)
say "Starting the relay and Jellyfin"
dc up -d --quiet-pull || fail "docker compose could not start. Look at the messages above."
if [ "$TURN_CONF" = "changed" ]; then dc restart coturn >/dev/null; fi  # it reads its config only at start
RUNNING="$(dc ps --status running --services 2>/dev/null | sort | tr '\n' ' ')"
case "$RUNNING" in
  *coturn*jellyfin*) ok "coturn and Jellyfin are running" ;;
  *) fail "Not everything is running (running: ${RUNNING:-nothing}). Try: docker compose -f ops/compose.yaml logs" ;;
esac

cat <<EOF

All set. Now:
  1. Start the cinema:   npm start
     It prints YOUR ticket link. Open it on your iPhone (Tailscale app on, same account).
  2. On your iPhone: Share → Add to Home Screen.
  3. Settings → Invite setup builds the message for her.

EOF
if [ -n "$NEED_SHUTDOWN" ]; then
  echo "Don't forget the Windows part above (two admin PowerShell commands, then wsl --shutdown)."
  echo
fi
