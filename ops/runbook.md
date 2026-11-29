# Runbook

## First time on the laptop (one command)

```bash
~/projects/watchTogether/ops/setup.sh
```

It turns on systemd in WSL (if it asks, run `wsl --shutdown` in PowerShell, reopen Ubuntu and run it again), installs the app's dependencies and Tailscale, signs you in, checks HTTPS is on, and connects your `https://<laptop>.<tailnet>.ts.net` address to the app. Safe to run again.

On your iPhone: install **Tailscale** from the App Store and sign in with the **same account**.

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

## Later

WSL mirrored networking + keep-alive, coturn, the Hyper-V UDP 41641 rule, Docker, Jellyfin and ffmpeg come with the next build steps (T2, T6, T7).
