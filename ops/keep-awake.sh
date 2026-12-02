#!/usr/bin/env bash
# Keep the Windows laptop from sleeping while long work runs (tests, builds).
#   ops/keep-awake.sh start [hours]   # default 8 h, then it releases itself
#   ops/keep-awake.sh stop            # release now: Windows sleeps normally again
#   ops/keep-awake.sh status
# Windows only forgets the request when the PowerShell loop ends, so the loop
# runs while a flag file exists (and never past the time limit).
set -euo pipefail
case "${1:-status}" in start|stop|status) ;; *) echo "usage: ops/keep-awake.sh start [hours] | stop | status"; exit 2 ;; esac
WIN_TEMP=$(cmd.exe /c "echo %TEMP%" 2>/dev/null | tr -d '\r')
FLAG_WIN="$WIN_TEMP\\our-cinema-keep-awake.flag"
FLAG=$(wslpath -u "$FLAG_WIN")

case "${1:-status}" in
  start)
    hours="${2:-8}"
    date > "$FLAG"
    # A second loop would be harmless: every loop ends when the flag is removed.
    # ES_CONTINUOUS | ES_SYSTEM_REQUIRED = 0x80000001: no sleep; the screen may still turn off.
    setsid nohup powershell.exe -NoProfile -WindowStyle Hidden -Command "
      Add-Type -Name P -Namespace W -MemberDefinition '[DllImport(\"kernel32.dll\")] public static extern uint SetThreadExecutionState(uint f);';
      \$end = (Get-Date).AddHours($hours);
      while ((Test-Path '$FLAG_WIN') -and ((Get-Date) -lt \$end)) { [W.P]::SetThreadExecutionState([uint32]2147483649) | Out-Null; Start-Sleep -Seconds 20 }
      [W.P]::SetThreadExecutionState([uint32]2147483648) | Out-Null
      Remove-Item '$FLAG_WIN' -ErrorAction SilentlyContinue  # our-cinema-keep-awake
    " >/dev/null 2>&1 &
    echo "Keeping the PC awake (up to ${hours} h, or until: ops/keep-awake.sh stop)."
    ;;
  stop)
    rm -f "$FLAG"
    echo "Released: Windows can sleep normally again (within ~20 s)."
    ;;
  status)
    n=$(tasklist.exe /FI "IMAGENAME eq powershell.exe" /FO CSV /NH 2>/dev/null | grep -c powershell || true)
    [ -f "$FLAG" ] && echo "awake requested since $(cat "$FLAG") (powershell loops on Windows: $n)" || echo "not keeping awake"
    ;;
  *) echo "usage: ops/keep-awake.sh start [hours] | stop | status"; exit 2 ;;
esac
