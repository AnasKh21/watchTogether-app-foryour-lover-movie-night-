---
name: test-setup
description: Get the Our Cinema two-screen test running in one go - relay and Jellyfin up, Tailscale checked, app server (re)started in its own Windows Terminal tab, her ticket opened in the Windows browser on the sync test, phone instructions printed. Use when the user wants to test, says "set up the test", "start the test setup", "lance le test", or after merging changes that need a fresh server.
---

# Test setup (Our Cinema)

Run the script and relay its result. Don't re-implement its steps by hand.

```bash
ops/test-setup.sh
```

Options: `--no-restart` keeps a running server as is (by default it restarts it, so the latest code is loaded); `--no-browser` skips opening the Windows browser.

## What the script does
1. Checks Docker; starts `coturn` and `jellyfin` (ops/compose.yaml) if they aren't running.
2. Checks Tailscale is connected and `tailscale serve` points at the app; warns if the iPhone is offline in Tailscale.
3. Restarts the app server in a Windows Terminal tab titled "Our Cinema server" (phone results print there), or in the background with `data/server.log` if `wt.exe` isn't available. Waits until it answers.
4. Prints both tickets and opens **her** "this PC" ticket in the Windows browser with `?next=/sync.html`, so the PC lands on the sync test after "I've done it, continue".
5. Prints what to do on the iPhone.

## After running it, tell the user (short, plain language, in their language)
- Which checks passed, and any `!` warnings with the fix (most common: iPhone offline in Tailscale → switch the Tailscale app on).
- PC browser = her seat, iPhone = their seat, then "Start for both".
- What to look at: both screens start together; the Room box's `drift` stays within a few hundred ms; pause / I'm ready / whisper / leaving the app (see ops/runbook.md "Sync test").

## If it fails
- `Docker isn't reachable`: Ubuntu was not reopened after setup.sh added the docker group. Ask the user to close and reopen Ubuntu (or `wsl --shutdown`, which also ends this Claude session; they resume with `claude --continue`).
- `Tailscale isn't connected`: `sudo tailscale up` (the user runs it; it needs their password).
- `The server didn't start`: run `npm start` in the foreground and read the error.
- She has no ticket yet: the user saves her name in Settings → Invite setup on their phone.

Never print or paste the ticket tokens anywhere outside the user's own terminal.
