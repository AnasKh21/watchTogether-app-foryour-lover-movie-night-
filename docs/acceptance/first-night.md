# The First Night

The milestone of the v1 plan (Order step 3): one real full-length night with Jinane on the First Night screens (Theatre, Pause, Way in, Ticket + Curtain, minimal Invite with the fast path).

## Before (Order step 0, owner)

| | |
|---|---|
| Target date | (Anas: write the date here; work that doesn't fit before it moves after it) |
| Jinane's iOS version (ask her) | |
| Tailscale installed on her phone? | |
| Her S1-S12 checks (video call, `/lab` benches) | |
| Her phone direct or relay (`tailscale status`) | |

**Fallback for that evening** if the cinema fails: Jellyfin SyncPlay + FaceTime (see `ops/runbook.md`).

## The night

| | |
|---|---|
| Date | |
| Film | |
| Path (fast path / games) | |

## Numbers (from `data/metrics/<nightId>.jsonl`)

| Measure | Target | Value |
|---|---|---|
| Main rendition on her iPhone | ≥ 90% of the time | |
| Holds | ≤ 2 | |
| Manual resyncs (`resync{reason:"manual"}`) | 0 | |
| Start/resume spread across phones | ≤ 300 ms | |
| Cameras connected the whole film | yes | |
| Her face back after a 30 s app switch | ≤ 5 s | |
| Tap to both playing (start delay) | ≤ 3 s on Wi-Fi | |

## Debrief (her words)

- What she liked:
- What bothered her:
- Did the Tailscale step bother her?
- Better than SyncPlay + FaceTime?
- Did she ask for another night? (`askedAgain`, written here by the owner for night one)

## What changes next

Re-order Order steps 4-5 from what she liked, ranking first what removes friction from a night (Tailscale, push, sound and camera prompts) before new features.
