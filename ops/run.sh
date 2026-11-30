#!/usr/bin/env bash
# `npm start`: run the app server, and start it again (with the latest code)
# whenever it exits with 75, which is what "Restart cinema" asks for.
cd "$(dirname "$0")/.."
while true; do
  ./node_modules/.bin/tsx server/index.ts
  code=$?
  if [ "$code" -eq 75 ]; then
    echo
    echo "↻ Restarting Our Cinema with the latest code…"
    echo
    continue
  fi
  exit "$code"
done
