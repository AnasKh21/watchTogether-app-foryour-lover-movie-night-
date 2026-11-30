#!/usr/bin/env bash
# Runs the app server inside the "Our Cinema server" Windows Terminal tab.
# Stopped by ops/test-setup.sh for a restart (SIGTERM): the tab closes by itself.
# Crashed: the tab stays open so you can read the error.
cd "$(dirname "$0")/.."
npm start
code=$?
# 143 = SIGTERM, 130 = Ctrl+C: a normal stop
if [ "$code" -eq 143 ] || [ "$code" -eq 130 ] || [ "$code" -eq 0 ]; then exit 0; fi
echo
echo "The server stopped with an error (exit $code). Read the lines above, then press Enter to close."
read -r _
