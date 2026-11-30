#!/usr/bin/env bash
# Stop the Our Cinema app server (whatever window it runs in). coturn and
# Jellyfin keep running: stop those with `docker compose -f ops/compose.yaml stop`.
set -euo pipefail
PORT="${PORT:-8080}"
PID="$(ss -ltnpH "sport = :$PORT" 2>/dev/null | sed -n 's/.*pid=\([0-9]*\).*/\1/p' | head -1)"
if [ -z "$PID" ]; then echo "Our Cinema isn't running on port $PORT."; exit 0; fi
PGID="$(ps -o pgid= -p "$PID" | tr -d ' ')"
kill -TERM -- "-$PGID" 2>/dev/null || kill -TERM "$PID"
for _ in $(seq 1 40); do [ -z "$(ss -ltnH "sport = :$PORT")" ] && { echo "Stopped."; exit 0; }; sleep 0.25; done
echo "It didn't stop: close the \"Our Cinema server\" tab, or run: kill $PID" >&2
exit 1
