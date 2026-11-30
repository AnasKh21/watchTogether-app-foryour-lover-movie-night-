#!/usr/bin/env bash
# Our Cinema: get a two-screen test going in one command.
#   - checks the relay and Jellyfin are up (starts them if not)
#   - checks Tailscale and the HTTPS address
#   - (re)starts the app server in its own Windows Terminal tab (or in the background)
#   - opens HER ticket in your Windows browser, straight on the sync test
#   - prints what to do on your iPhone
# Usage: ops/test-setup.sh [--no-restart] [--no-browser]
set -euo pipefail

cd "$(dirname "$0")/.."
REPO="$(pwd)"
PORT="${PORT:-8080}"
RESTART=1
BROWSER=1
for a in "$@"; do
  case "$a" in
    --no-restart) RESTART="" ;;
    --no-browser) BROWSER="" ;;
    *) echo "unknown option: $a"; exit 2 ;;
  esac
done

say() { printf '\n\033[1;33m▸ %s\033[0m\n' "$*"; }
ok() { printf '  \033[32m✓\033[0m %s\n' "$*"; }
warn() { printf '  \033[33m!\033[0m %s\n' "$*"; }
fail() { printf '\n\033[31m✗ %s\033[0m\n' "$*" >&2; exit 1; }

# 1. Background services
say "Relay and film library"
if ! docker info >/dev/null 2>&1; then
  fail "Docker isn't reachable. If you just ran setup.sh, close and reopen Ubuntu (docker group), then try again."
fi
RUNNING="$(docker compose -f ops/compose.yaml ps --status running --services 2>/dev/null | sort | tr '\n' ' ')"
case "$RUNNING" in
  *coturn*jellyfin*) ok "coturn and Jellyfin are running" ;;
  *) docker compose -f ops/compose.yaml up -d --quiet-pull >/dev/null && ok "started coturn and Jellyfin" ;;
esac

# 2. Tailscale + HTTPS
say "Tailscale"
command -v tailscale >/dev/null || fail "Tailscale isn't installed: run ops/setup.sh first."
tailscale status >/dev/null 2>&1 || fail "Tailscale isn't connected: run 'sudo tailscale up'."
if ! tailscale serve status 2>/dev/null | grep -q "127.0.0.1:$PORT"; then
  tailscale serve --bg "$PORT" >/dev/null 2>&1 || warn "couldn't set up tailscale serve (run ops/setup.sh)"
fi
PUBLIC_URL="$(node -e 'try{console.log(require("./data/config.json").publicUrl||"")}catch{console.log("")}')"
ok "phone address: ${PUBLIC_URL:-unknown (run ops/setup.sh)}"
PHONE_LINE="$(tailscale status 2>/dev/null | grep -i ios | head -1 || true)"
if [ -z "$PHONE_LINE" ]; then warn "no iPhone in your tailnet yet"
elif echo "$PHONE_LINE" | grep -q offline; then warn "your iPhone is offline in Tailscale: open the Tailscale app and switch it on"
else ok "iPhone connected: $(echo "$PHONE_LINE" | awk '{print $2}')"; fi

# 3. App server
say "App server"
server_pid() { ss -ltnpH "sport = :$PORT" 2>/dev/null | sed -n 's/.*pid=\([0-9]*\).*/\1/p' | head -1; }
is_up() { curl -s -m 2 -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT/who" | grep -q 200; }

port_busy() { [ -n "$(ss -ltnH "sport = :$PORT" 2>/dev/null)" ]; }

if is_up && [ -n "$RESTART" ]; then
  PID="$(server_pid)"
  [ -n "$PID" ] || fail "Something answers on port $PORT but isn't ours to stop. Stop it yourself (Ctrl+C in its window), then run this again."
  # npm start → sh → tsx → node all share one process group: stop the whole group
  PGID="$(ps -o pgid= -p "$PID" | tr -d ' ')"
  kill -TERM -- "-$PGID" 2>/dev/null || kill -TERM "$PID" 2>/dev/null || true
  for _ in $(seq 1 40); do port_busy || break; sleep 0.25; done
  port_busy && fail "The old server (pid $PID) didn't stop. Close its \"Our Cinema server\" tab, then run this again."
  ok "stopped the old server (to load the latest code)"
fi

if ! is_up; then
  if command -v wt.exe >/dev/null 2>&1; then
    # No ";" in this command line: Windows Terminal would split it into extra commands.
    (cd /mnt/c && wt.exe -w 0 new-tab --title "Our Cinema server" wsl.exe -d "${WSL_DISTRO_NAME:-Ubuntu}" --cd "$REPO" -- bash -l "$REPO/ops/serve-in-tab.sh") >/dev/null 2>&1 &
    WHERE="its own Windows Terminal tab \"Our Cinema server\" (phone results show up there)"
  else
    mkdir -p data
    nohup npm start > data/server.log 2>&1 &
    WHERE="the background (log: data/server.log)"
  fi
  for _ in $(seq 1 60); do is_up && break; sleep 0.5; done
  is_up || fail "The server didn't start. Run 'npm start' to see the error."
  ok "server running in $WHERE"
else
  ok "server already running (kept as is)"
fi

# 4. Tickets
say "Tickets"
TICKETS="$(npm run -s tickets)"
HER_PC="$(echo "$TICKETS" | awk '/\(partner\)/{f=1} f && /this PC:/{print $3; exit}')"
if [ -z "$HER_PC" ]; then
  warn "she has no ticket yet: on your phone open Settings → Invite setup, save her name, then run this again"
else
  HER_PC_SYNC="${HER_PC}?next=/sync.html"
  ok "her seat on this PC: $HER_PC_SYNC"
  if [ -n "$BROWSER" ] && command -v cmd.exe >/dev/null 2>&1; then
    (cd /mnt/c && cmd.exe /c start "" "$HER_PC_SYNC" >/dev/null 2>&1) || warn "couldn't open the browser: open the link above yourself"
    ok "opened her seat in your Windows browser"
  fi
fi

cat <<EOF

────────────────────────────────────────────────────────────
 PC browser = HER seat. Click "I've done it, continue" → sync test.
 iPhone     = YOUR seat. Tailscale on → open the Our Cinema app →
              "Sync test (two screens)"
              (or Safari: ${PUBLIC_URL:-https://<laptop>.ts.net}/sync.html)
 Then: "Start for both" on either screen.
────────────────────────────────────────────────────────────
EOF
