# Runbook

## First time on the laptop (one command)

```bash
~/projects/watchTogether/ops/setup.sh
```

It turns on systemd in WSL (if it asks, run `wsl --shutdown` in PowerShell, reopen Ubuntu and run it again), installs the app's dependencies and Tailscale, signs you in, checks HTTPS is on, and connects your `https://<laptop>.<tailnet>.ts.net` address to the app. Then it installs Docker, ffmpeg, the camera relay (coturn) and Jellyfin, and starts them. Safe to run again.

On your iPhone: install **Tailscale** from the App Store and sign in with the **same account**.

### The Windows part (once)

Near the end the script prints two commands. In Windows: **Start → type PowerShell → right-click → Run as administrator**, paste both:
1. a startup task that keeps Ubuntu running after you sign in to Windows (otherwise WSL falls asleep and the cinema goes off);
2. a firewall rule so Tailscale can talk to Ubuntu directly (UDP 41641) instead of the slow way round.

The script also adds two lines to `C:\Users\<you>\.wslconfig` (it keeps a backup copy next to it): **mirrored networking** (Ubuntu shares the laptop's network, needs Windows 11 22H2 or newer) and **no idle timeout**. If it says so, run in the same PowerShell:

```powershell
wsl --shutdown
Start-ScheduledTask -TaskName "Our Cinema keep-alive"
```

then reopen Ubuntu. You only do this once.

### What runs in the background

`ops/compose.yaml` starts two services in Docker. They start again on their own when the laptop restarts.
- **coturn**, the camera relay. Her phone can only reach your laptop, never your phone, so the video of both cameras goes through the laptop. It listens on your Tailscale address only (`100.x`, port 3478). Its password lives in `data/turn-secret`: never share it, the app hands out short-lived passes (1 hour) instead.
- **Jellyfin**, the film library. It has no address of its own on the network: only the app on this laptop talks to it. It reads the `media/` folder and never changes it.

Check them: `docker compose -f ops/compose.yaml ps`. Something wrong: `docker compose -f ops/compose.yaml logs coturn` (or `jellyfin`).

## Everyday commands

| Command | What it does |
|---|---|
| `npm run restart` | (Re)starts the app with the latest code in its own "Our Cinema server" tab, after checking coturn, Jellyfin and Tailscale. Use this one. |
| `npm run stop` | Stops the app (coturn and Jellyfin keep running). |
| `npm start` | Runs the app in **this** window instead (Ctrl+C stops it). If it says "already running", use `npm run restart`. |
| `npm run tickets` | Only prints both ticket links. |
| `/test-setup` (in Claude) | Same as restart, and opens her seat in the Windows browser. |
| `ops/keep-awake.sh start` / `stop` | Keeps the laptop from sleeping during long work (releases itself after 8 h). The screen can still turn off. |

There is no build step: `npm start` runs the TypeScript directly, so restarting loads the latest code.

## Every movie night

```bash
cd ~/projects/watchTogether && npm start
```

The first lines print **your ticket link**. Open it on your iPhone, then Share → **Add to Home Screen**.

## Inviting her (once)

On your phone: **Settings → Invite setup**.
1. Your name and her name.
2. Paste your Tailscale share link. The page shows where to get it: Tailscale → Machines → your laptop → Share… → link. It only opens this laptop, works once, and expires in 30 days.
3. **Make the invite → Send…** sends her one message with 3 taps: install Tailscale, accept your share, open her ticket and add it to her Home Screen.

If her phone ever forgets her, she sees "Who are you?". She types the pair code shown in **your** Settings. It works once, then changes.

## iPhone spike (testing on your iPhone for now)

On the cinema page: **Load film → Play**, turn the phone sideways, and go through S1 → S8. Then repeat from the Home Screen app (S10). For S4, copy a short `.mp4` into `media/` first. Results print in the `npm start` terminal and are saved to `data/spike-log.jsonl`. Send me that file. Every check gets re-run on her iPhone later.

## If the camera call doesn't connect

1. On the laptop: `docker compose -f ops/compose.yaml ps` shows coturn as running.
2. `tailscale ip -4` is the same address as `turnIp` in `data/config.json`. If not, run `ops/setup.sh` again (it rewrites the relay config and restarts coturn).
3. Still stuck: `docker compose -f ops/compose.yaml logs coturn | tail -50` and send me that.

## Later

Setting up Jellyfin's library and showing the camera in the app come with the next build steps (T6, T7).
