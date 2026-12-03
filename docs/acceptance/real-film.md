# Wave 0: real-film acceptance

The first check of the v1 plan (Order step 0): one real film taller than 720p with text subtitles, played on the owner's iPhone over 4G/5G (Wi-Fi off) and on the PC seat, using the theatre bench `/sync.html`.

**Pass:** all 10 subtitle lines within 300 ms of their cue, main rendition on ≥ 90% of samples, ≤ 2 holds.
**Gate:** a subtitle failure blocks theatre screen work until fixed; a quality or holds failure must be fixed before the First Night.

## The film

| | |
|---|---|
| Film | Tears of Steel (Blender Foundation, 2012), CC BY 3.0 (the soundtrack files are CC BY-ND 3.0) |
| File | `media/Tears of Steel (2012)/Tears of Steel (2012).mov` |
| Source size | 1920 × 800 (2.4:1 scope frame), 12 min 14 s, H.264: the main rendition is 800 px tall, the fallback 720p, so the two can be told apart |
| Subtitles | sidecar SRT: en, fr, es, de (from download.blender.org/demo/movies/ToS/subtitles/) |
| Prepared by the app on | 2026-12-03: main 1920 × 800 at 5.5 Mbit/s, fallback 1728 × 720 at 2.75 Mbit/s, subtitles eng, fra, spa, deu |

## Assignment (the design doc asks for these)

| Item | How to get it | Value |
|---|---|---|
| Home upload speed (Mbps) | a speed test on the laptop's network | |
| Laptop GPU | Windows Task Manager → Performance → GPU | |
| Owner's phone direct or relay | `tailscale status` while the phone plays | |
| BitLocker on? | Windows Settings → Privacy & security → Device encryption | |

## Run 1: film only, 10 minutes, iPhone on 4G/5G

1. `npm run restart`, open the ticket on the iPhone with Wi-Fi off, open `/sync.html` on both seats, pick Tears of Steel, Start for both.
2. Start a screen recording on the iPhone (Control Centre) before pressing play.
3. After 10 minutes: `npm run -s spikelog -- --since 15m --main 800` and paste the output below.

```
(spikelog output)
```

| Result | Value | Pass? |
|---|---|---|
| Main rendition (% of samples) | | ≥ 90% |
| Holds | | ≤ 2 |

## Subtitles: 10 lines from the screen recording

Pick 10 lines spread over the 10 minutes. "On screen" is when the line appears in the recording, measured from the film's position shown on the bench; "Cue" is the cue start in the prepared `.vtt` (`data/prepared/<filmId>/subs/eng.vtt`; Tears of Steel is `de1c780f3b47459f`).

| # | Line (first words) | Cue start (s) | On screen (s) | Delta (ms) | ≤ 300 ms? |
|---|---|---|---|---|---|
| 1 | | | | | |
| 2 | | | | | |
| 3 | | | | | |
| 4 | | | | | |
| 5 | | | | | |
| 6 | | | | | |
| 7 | | | | | |
| 8 | | | | | |
| 9 | | | | | |
| 10 | | | | | |

## Run 2 and 3: film + camera call (real load)

Same 10 minutes with the camera call up between the two seats: once normal, once forced through the TURN relay.

| Run | Peak laptop upload (Mbps) | Share of measured upload | Main % | Holds |
|---|---|---|---|---|
| Call, normal | | | | |
| Call, via TURN | | | | |

If the peak uses more than two thirds of the upload, decide before the First Night: cap the main bitrate, or move the prepared films and the relay to a small always-on box (plan section 5).

## Verdict

| Check | Pass / fail | Notes |
|---|---|---|
| Subtitles (10/10 within 300 ms) | | |
| Main rendition ≥ 90% | | |
| ≤ 2 holds | | |
| Upload headroom | | |

Attribution: "Tears of Steel" © Blender Foundation | mango.blender.org, CC BY 3.0.
