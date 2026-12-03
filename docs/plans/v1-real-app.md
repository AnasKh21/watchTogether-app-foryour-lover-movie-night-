<!-- /autoplan restore point: "/home/libebcnofne/projects/watchTogether/.gstack/tmp/autoplan/feature-v1-plan-autoplan-restore-20261202-195019.md" -->
## Implementation plan
# Plan: Our Cinema v1, from test bench to the real app

Owner: Anas (builder). Partner: Jinane. Date: 2026-12-02. Branch base: `main` at 6e88eaa.
Design doc (approved): `~/.gstack/projects/watchTogether/libebcnofne-none-design-20261129-214431.md`.
Eng review test plan: `~/.gstack/projects/watchTogether/libebcnofne-main-eng-review-test-plan-20261129-230000.md`.

## Where we are

Build steps 1-4 of the design doc are done and tested; step 6 is done up to the ticket and curtain. Everything a user sees is still a **test bench** (`spike/*.html`): plain cards, debug numbers, buttons named after protocol messages.

Working and covered by tests (708 unit, 10 two-browser e2e, `/build-check` READY_FOR_SHIP at 6e88eaa):
- Identity: per-person `/join/<token>` links, cookie, per-person manifest, pair code, owner-only routes (`server/identity.ts`, `server/pages.ts`).
- Room engine: prepare → ack → scheduled play, seek-only drift, HOLD/PAUSED, away (explicit `hidden` + 10 s silence via WebSocket ping/pong), all-screens-hidden rule, leave/rejoin, resync, restart with saved session (`server/room/*`).
- Library + prep: Jellyfin catalogue, ffmpeg repackage/transcode to fMP4 HLS with two renditions, held segments, 14-day retention, disk guard (`server/library/*`, `server/prep/*`, `server/store/*`).
- Cameras + mic: coturn relay with TURN REST credentials, per-person mic layer, self-mute, whisper (`server/rtc/*`, `spike/call.js`).
- Night: invite → lobby → Film Match (swipe) → nomination → duel (Quickdraw, Tug-of-War, best of 3) → ticket → curtain → screening; practice duel from idle/lobby/screening (`server/night/*`, `spike/night.*`).
- Notifications: Web Push with VAPID, "Anas wants to watch a film with you!" (`server/notify/*`, `spike/notify.js`, `spike/sw.js`).
- Ops: `npm run restart/stop`, `/test-setup`, `ops/keep-awake.sh`, Restart cinema button.

Not yet built: the real interface (step 5), the memories (end of step 6), and the checks on her real iPhone.

## Goal

Jinane opens her home-screen app on her iPhone and has a full movie night that feels made for the two of them: invitation, choosing the film by play (or straight to a chosen film), the ticket and curtain, the film in sync with subtitles and both faces, pause = big faces, reactions, and a memory of the night at the end. No screen looks like a test page.

Measured by the design doc's success criteria: a full-length film on her iPhone over her home Wi-Fi at the main rendition ≥ 90% of the time with ≤ 2 holds and zero manual resyncs; starts/resumes within 300 ms across phones; cameras connected the whole film; after a 30 s app switch the film is paused as away and her face is back within 5 s; and **she asks for another night** (recorded on the night record as `askedAgain`, set by the owner).

## Scope

### 0. Real-film acceptance (first, in parallel with the design system)
- The owner copies one real film taller than 720p (1080p or more, so the main rendition can be told apart from the 720p fallback) with text subtitles (SRT sidecar or embedded text, not image subtitles) into `media/`; the app prepares it (existing prep pipeline). If no such film is at hand, a free open film is used: Blender's *Tears of Steel* or *Sintel* (CC BY, 1080p, separate SRT subtitle files in several languages), downloaded into `media/` with its subtitles.
- Played for 10 minutes on the owner's iPhone over 4G/5G with Wi-Fi off (stands in for her remote network) and on the PC seat, using the existing theatre bench (`/sync.html`; it moves to `/lab/` later, in Order step 2). Pass (design doc success criteria): subtitles in time (method below); main rendition for ≥ 90% of the time; ≤ 2 holds.
- How it is measured: the bench samples `video.videoHeight` every 5 s (Safari plays HLS natively, so hls.js levels are not available on the iPhone; the main rendition is the source height, the fallback is 720p) and logs it with each hold into `data/spike-log.jsonl` (a small bench addition, not the full metrics log). Subtitles: screen-record the iPhone, pick 10 subtitle lines spread over the 10 min, and compare when each appears on screen with its cue start in the prepared `.vtt`; pass if all 10 are within 300 ms. Method, the film's source height and the numbers go to `docs/acceptance/real-film.md`.
- Also recorded (the design doc's Assignment): home upload speed (Mbps), the laptop GPU, whether `tailscale status` shows the owner's phone direct or relay, and whether BitLocker (full-disk encryption) is on.
- Real load: the 10-minute run is repeated twice with the camera call up between the two seats, once normal and once forced through the TURN relay; total laptop upload (film + call) is recorded against the measured Mbps. If the peak uses more than two thirds of it, the owner decides before the First Night between capping the main bitrate and the always-on box (section 5).
- Gate: a subtitle failure blocks theatre screen work until fixed; a quality or holds failure must be fixed before the First Night (Order step 3), without blocking the design work.

### 1. Design system (once, first)
- Run `/design-consultation` to produce `DESIGN.md`: type, color, spacing, motion and the private-cinema voice. Starting point: the approved sketch `design/our-cinema-sketch.html` (tungsten + rose on ink, Caprasimo + Familjen Grotesk). Must pass the repo rule against generic AI aesthetics (see /home/libebcnofne/projects/CLAUDE.md).
- Output: `DESIGN.md` + `web/tokens.css` (CSS variables only, light/dark not needed: the cinema is dark).

### 2. The real screens (new `web/` pages, served by the existing server)
Hero screens (Theatre, Pause, Ticket + Curtain, Home wall, Credits) go through `/design-shotgun live` (2-5 coded variants, the owner picks one), then `/design-html` + `frontend-design`, then `/design-review`, `design:ux-copy` and `design:accessibility-review`. The other screens are built straight from DESIGN.md with `frontend-design`, then the same `/design-review`, `design:ux-copy` and `design:accessibility-review` passes. Screens, in night order:
1. **Way in:** ticket page (`/join/<token>`), "Who are you?" with pair code, Add to Home Screen guidance.
2. **Home ("Our Cinema"):** the wall of ticket stubs from past nights with small stats (nights together = screened nights; films watched = distinct films across screened nights), "Let's watch" (invite), "Play a game", settings, partner presence.
3. **Invite + lobby:** sending the invite (push notification), waiting for her, the doors time. Fast path (design doc: "an invite can carry a pre-chosen film"): the invite can carry a chosen film, which skips Film Match and the duel and goes straight to the ticket; the lobby also offers "skip the games" when both agree.
4. **Film Match:** swipe deck with posters (Jellyfin/TMDB images), Not tonight / Yes / Only if we cuddle.
5. **Nomination + duel:** pick a nominee, then the two games (Quickdraw, Tug-of-War) full screen.
6. **Ticket + curtain:** the issued ticket as the lock screen, the curtain that opens only when both are in. Timing keeps the existing 5 s curtain (`server/night/night.ts` CURTAIN_MS = 5000, `curtainUntil`): when both are in, the server sends `openAt` = server now + 1500 ms and `curtainUntil` = openAt + 3500 ms; each phone starts the 3.5 s opening animation at `openAt` on its corrected clock (existing clock offset) and goes to the theatre at `curtainUntil` (replacing the bench's fixed 1500 ms `setTimeout` in `spike/night.js`). A phone that gets the message after `openAt` starts at once, skipped ahead to where the animation should be, so both finish together. Each page records its opening start in server time (`window.__curtainStartServerMs`) for the e2e.
7. **Theatre (landscape):** film, subtitles, partner face bubble, own face, hold-to-whisper, mute, reactions bar, a tucked-away menu (Resync, Leave, Restart cinema for the owner, quality, subtitle offset, keep-our-faces on/off). No debug numbers.
   **Player controls (owner request 2026-12-02):** a real player bar shown with the other controls: play/pause request (goes through the room, never local), a time bar with elapsed/remaining, a **CC button** (subtitle icon) opening the track list read from `/films/<id>/subs/<lang>.vtt` (language names, plus Off), with size S/M/L and the offset; a **quality button** showing the current rendition with its real label from the master playlist RESOLUTION (e.g. "1080p", "720p") and the choice Auto / main (e.g. 1080p) / 720p, applied per phone (this replaces the design block's "Auto / Data saver" pair: 720p plays the Data saver role and keeps its "Lower quality (network)" label when Auto drops to it); **volume**: on the PC a slider (HTMLMediaElement.volume), on iPhone a "Film sound" on/off toggle plus the hint "use the side buttons for volume" (iOS Safari ignores `volume` set from a page); a Web Audio gain slider only if her phone passes S4 without distortion, otherwise the toggle + hint stay; the film-sound toggle is named and placed apart from the mic control ("Mute me"); "Film sound" off always wins: the end of a whisper (ducking) never turns film sound back on when the person switched it off. Seeking from the time bar sends a new `seek-request{positionS}` message: while playing, holding or preparing, the room re-prepares both phones at that position (like a resync), so both jump together; during a pause, the room only moves the paused position, stays paused and clears both ready flags (the film resumes when both tap "I'm ready"). The play button during a pause sends `ready` (the film resumes only when both are ready, as today); while playing it sends `pause`. Switching quality sends `resync` after the phone switches its source: the room re-prepares both phones at the current second (a brief "Getting ready" for both, about 1-3 s), so no new per-phone catch-up path is needed; during a pause the phone just switches its source. The 720p choice is shown only once the 720p rendition exists and only when main is taller than 720p. Seek is sent when the finger is released, not while dragging. A quality switch sends `resync{reason:"quality"}` and a seek is logged as its own `seek-request` event; only `resync{reason:"manual"}` (the menu's Resync) counts as a manual resync in metrics and the success criteria. If the remembered subtitle language is missing from a film, subtitles fall back to Off for that film and the saved choice is kept. Preferences: subtitle language and size are remembered per person on the server (size is set from the CC menu or Settings, same preference); quality is remembered per device (local storage), so a 720p choice on cellular does not follow to another device.
8. **Pause:** film shrinks, both faces fill the screen, mics open, "I'm ready" for each, why it paused (pause / away / left / hold).
9. **Credits:** reaction reel, the ticket stub added to the wall (the "Us" track toggle comes with v1.1).
10. **Settings:** names, invite setup, notifications, pair code, restart cinema (owner).
11. **Cinema closed:** when the laptop is asleep or unreachable, the installed app shows a designed offline page instead of a Safari error: what happened and what to do; the page cannot tell the two causes apart, so it names both: "Is Tailscale on on your phone? If it is, Anas's laptop is asleep: ask him to wake the cinema". It keeps the times it was shown and reports them (`unreachable`) once the server answers again. `spike/sw.js` has no fetch handler today (on purpose); the new `web/sw.js` replaces it at `/sw.js` (same scope `/`, the server's `swFile` points to it), keeps its Web Push and notification-click handlers unchanged, and adds a fetch handler that only handles page navigations (`request.mode === "navigate"`): network-first with a 4 s timeout, falling back to the precached offline page (versioned cache, old versions deleted on activate). Everything else passes through untouched: `/films/` (HLS and subtitles), `/media/`, `/api/`, `/vendor/` and the WebSocket. The offline page retries every 10 s and reloads the app when the server answers.

Each screen reuses the existing protocol (`shared/protocol.ts`, `shared/night-protocol.ts`) and the existing client logic from `spike/*.js` (WebSocket client, clock offset, player loader with hls.js fallback, call). That logic moves into shared modules under `web/lib/` (no rewrite of the sync/call logic).

The `spike/` benches move under `/lab/` for testing and diagnosis; each is removed once its real screen has e2e coverage, except `/lab/sync.html`, which stays permanently for device diagnosis (no Mac, no Web Inspector).

### 3. Memories (end of design step 6)
- **Reactions:** ♥ 😂 😭 in the theatre. On tap, each phone that opted in snapshots its own camera at that film time (JPEG, 640 px long side, quality 0.7) and uploads it (`POST /api/reactions`). The partner sees the reaction float up live. At most one snapshot per person per 10 s: faster taps still float up but take no snapshot. If only one person consented, only that person's faces are kept; the reel shows the film frame on the other side, grabbed by the server with ffmpeg from the prepared film at that film time when the reaction arrives and stored in `data/nights/<id>/frames/` (so it survives the 14-day film cleanup).
- **Consent:** each person opts in once per night on the ticket screen ("keep our faces from tonight?"), which never holds the 5 s curtain; no answer means no, and either can turn it on or off later from the theatre menu (it applies from then on); a saving dot shows while a snapshot is kept; either can delete them from Credits or the wall (what each delete removes: see Night record below), and the other is notified.
- **Credits reel:** after the film ends (or on Leave), both faces side by side at each reaction moment, then the ticket stub joins the wall.
- **"Us" track (v1.1, deferred to TODOS.md):** a cue list per night (`data/nights/<id>/us.json` is the source of truth; the WebVTT `kind="metadata"` file is generated from it on request), shown as an option next to subtitles on a rewatch; it replays the reactions and snapshots at their second. Whisper audio clips are recorded only if both consented (stored per night, deleted with it). Rewatch picker: which past night's track (default most recent).
- Night record: when the ticket is issued the server writes `data/nights/<id>/night.json` (film, date, both names, ticket), whatever anyone consented to; when the curtain moves to screening it adds `screenedAt`. The wall and its stats count nights with `screenedAt`.
- Deleting "tonight's memories" removes snapshots and film frames (and, from v1.1, whisper clips and `us.json`), keeps the stub; "Remove from the wall" removes the night record too. Either action notifies the other person.
- Storage: `data/nights/` (JSON + JPEG/Opus files), no cloud. Same free-space rule as prep (`server/prep/retention.ts` MIN_FREE_BYTES = 20 GiB free): below it, snapshot uploads are refused with a visible "memories paused, disk full" notice, never dropped silently.
- v1 memories = reactions + snapshots + reel + wall. The "Us" track and whisper clips are v1.1 (TODOS.md); if whisper audio is ever recorded, it gets its own consent line, separate from faces.

### 3b. Spicy dares (owner request 2026-12-02, consent-first)
- A consequence mode for the duel (not a new game), off by default and switched on per night from the lobby; it exists on a night only when both have switched it on that night.
- Each person writes a list of "dares I'd like my partner to do" (text only); the partner sees that list and marks the ones they'd do ("I'd do this"). Editing a dare's text clears its mark, so consent never carries over to changed wording. Lists are visible only to the two of them, never in logs or metrics; stored per person in `data/dares/<personId>.json`; the list editor lives in Settings: Order step 4 ships a minimal Settings page with only the dares section, the rest of Settings follows in step 5.
- Lifecycle: the dare is a view in the one-page night shell between the duel result and the ticket (duel → dare → ticket); the ticket is issued when the loser taps "Done" or "Skip" (protocol `dare-done` / `dare-skip`), or when either switches the mode off. Dares happen before the theatre, so no reaction snapshot can be taken during one. On the server this is a new night state `dare` between `duel` and `ticket` in `shared/night-protocol.ts`; `night.json` saves both dares switches and the drawn dare's id; a restart during `dare` issues the ticket (the dare counts as skipped). Film prep starts as soon as the duel has a winner, so the dare does not delay the reel.
- After a real night duel with a winner, the loser draws one dare at random from the winner's list among the dares the loser marked OK. No draw when: that filtered list is empty ("No dares marked yet"), the duel ended tied or without a winner, the fast path or "skip the games" skipped the duel, or it is a practice duel. Any dare can be skipped with no penalty and no score effect; either person can switch the mode off at any moment.
- The app never takes, sends or stores photos or videos for dares; dares are done live on the existing camera call or not at all; nothing of the call is recorded.
- Not built: anything that asks for, transmits or keeps intimate images ("loser sends nudes" as a mechanic).

### 4. Her iPhone readiness
- Run the spike checks S1-S12 on her iPhone (Safari tab and home-screen app) as soon as her phone is available, and record pass/fail (design doc table), her iOS version (Web Push needs ≥ 16.4 in a home-screen app) and whether `tailscale status` shows her phone direct or relay. This is the entry gate of the First Night (Order step 3). S1 and S2 already passed on the owner's iPhone (`data/spike-log.jsonl`).
- Real push notifications on both iPhones from the home-screen app (iOS only delivers Web Push to installed PWAs).
- Measure "the delay": time from tapping Start/Ready to both films playing, and from the curtain opening to the first frame; target ≤ 3 s on Wi-Fi.
- Per-night metrics log (new, written by the server, not the phones): `data/metrics/<nightId>.jsonl` (outside the memories folder, so no memories or wall deletion touches it), one JSON line per event with server time: `ticket`, `curtain-open` (with `openAt`), `play-requested`, `playing-both` (start delay = playing-both − play-requested; curtain-to-first-frame = first playing-both of the screening − openAt), `hold`, `away`, `return-to-face` (ms from her return to her face showing again), `reconnect`, `resync` (manual), `camera-connected`, `camera-lost`, `unreachable` (reported by the offline page after recovery), `drift` (one sample per 5 s report, ms). New instrumentation in `server/room` and `server/night`. The room learns its night: `startScreening(filmId, nightId)`, with `nightId` kept in the saved session across a restart. Screenings with no night (the `/lab/` bench) log to `data/metrics/unattached.jsonl`.
- Owner summary `npm run nights` (a CLI on the laptop, no web page): per night, start delay, curtain-to-first-frame, holds, drift p95, away pauses and return-to-face times, manual resyncs, camera losses, reconnects, unreachable count, and `askedAgain`.

### 4b. Engineering guardrails (from the CEO review sections)
- Reactions and memories are bound to the current night on the server: the client never sends a night id or a file name; the server checks the token (existing `accessFor`), that the sender consented, and that the night's memories were not deleted (`memoriesDeletedAt` on `night.json`; later uploads are refused).
- Uploads: JPEG only (checked by magic bytes), at most 512 KB, else 400/413 with a visible message; night ids are server-generated and validated before any path is built (no path traversal).
- Moving the benches to `/lab/` keeps the old paths working: `/sync.html`, `/night.html` and `/` redirect (302) to their `/lab/` or new-screen equivalents, and `ops/test-setup.sh` and the e2e specs are updated in the same change, so the installed home-screen apps and `/test-setup` keep working.
- After extraction, the `/lab/` benches import `web/lib/` instead of keeping their own copy (one client stack).
- Service worker kill switch: `ops/runbook.md` documents serving a `web/sw.js` that unregisters itself if a broken worker ever traps the app; network-first navigation means a healthy server always wins.
- `ops/runbook.md` gains `npm run nights`, the "memories paused, disk full" notice and the cinema-closed reports.

### 5. Not now
- Cloud move (design step 7). Trigger, whichever comes first: more than one night per month lost to the laptop being unreachable (counted by the `unreachable` reports), her phone only reaching the laptop through a relay (S9), or the First Night debrief saying the Tailscale step is a chore for her. Middle option weighed first, as soon as Wave 0's upload and direct/relay numbers are in: prep stays on the laptop, the prepared HLS and the TURN relay are served from a small always-on box.

## Order of work
0. First: the owner sets a target date for the First Night in `docs/acceptance/first-night.md` (work that does not fit before it moves after it) and asks Jinane by message for her iOS version and whether Tailscale is installed; her S1-S12 run happens at the first chance, by a video call with the `/lab` benches, not after the screens. The canonical build spec `docs/plans/v1-spec.md` is written before step 1: this plan consolidated into one current version per topic (superseded wording deleted, history stays in the Review record), grouped by Order step, each line tagged [First Night] or [after First Night]; builders and subagents implement from it only. In parallel: Wave 0 real-film acceptance + Assignment results (owner), and `/design-consultation` → DESIGN.md + tokens (owner reviews in a local HTML preview). The Wave 0 subtitle gate blocks theatre work only.
1. `web/lib/` extraction of the client logic from `spike/` (no behavior change; e2e stays green).
2. First Night screens: Theatre, Pause, Way in, Ticket + Curtain, minimal Invite with the fast path (pre-chosen film, skip the games), plus the minimal server metrics log (section 4, the events the success criteria need) so the First Night is measured; `npm run nights` stays in step 5 (night one is read from the raw JSONL).
3. **First Night milestone:** her iPhone checks (section 4, the entry gate: S1-S12 plus the First Night part of S13+), then one real full-length night with Jinane, with a documented fallback for that evening (Jellyfin SyncPlay + FaceTime, `ops/runbook.md`). Record in `docs/acceptance/first-night.md` the metrics, `askedAgain` (written by the owner for night one), what she said, whether the Tailscale step bothered her and whether it beat SyncPlay + FaceTime; re-order steps 4-5 from what she liked, ranking first what removes friction from a night (Tailscale, push, sound and camera prompts) before new features.
4. Film Match + nomination/duel screens (incl. spicy dares and a minimal Settings page with the dare list editor), Home wall, Credits reel + reactions/snapshots (memories v1).
5. Settings, Cinema closed, `npm run nights`.
6. v1.1 (TODOS.md): the "Us" track and whisper clips.

## How each step is tested
- Unit (Vitest): memories store (consent, delete rows+files, notify, guards), night record, metrics events and `npm run nights` computations, disk floor.
- Two-browser e2e (Playwright, `e2e/seats.ts`): one spec per real screen flow (whole night on the real screens, theatre controls, pause screen, reactions → credits reel, consent off = no snapshot saved, delete a night).
- Design: `/design-review` pass per screen; `design:accessibility-review` (contrast, 44 px targets, VoiceOver labels); `/qa worst-case` on long film titles and names.
- Gate per merge: `make check` + `npm run e2e` + qa-tester agent (CLAUDE.md rule), `/build-check` READY_FOR_SHIP.

## Constraints
- Branches `feature/*` / `fix/*`, merged with `--no-ff`; never credit Claude in git.
- Visuals reviewed as local HTML files (Edge blocks claude.ai artifact links).
- Laptop is the server; everything stays private to the tailnet.
- Owner granted autonomy for recommended decisions; taste-heavy calls stay reversible and listed.

<!-- autoplan-accepted:ceo -->
- Wave 0 real-film acceptance: one real film taller than 720p with text subtitles in `media/`, prepared by the app, played 10 min on the owner's iPhone over cellular (Wi-Fi off) and on the PC seat via `/sync.html`; source height recorded; the bench logs `video.videoHeight` every 5 s and each hold to `data/spike-log.jsonl`; subtitles checked on a screen recording, 10 lines vs their `.vtt` cue starts; pass = all 10 within 300 ms, main rendition ≥ 90% of samples, ≤ 2 holds; method and numbers in `docs/acceptance/real-film.md`; a subtitle failure blocks theatre work, a quality/holds failure must be fixed before the First Night.
- Cinema closed page: new `web/sw.js` replaces `spike/sw.js` at `/sw.js` (scope `/`, `swFile`), keeps the push and notification-click handlers (unit test that both handlers are still registered; existing notify tests stay green), and handles only navigations (`mode === "navigate"`): network-first with 4 s timeout, then the precached offline page (versioned cache); `/films/`, `/media/`, `/api/`, `/vendor/` and the WebSocket pass through untouched; offline page retries every 10 s and reloads on success. Verified by an e2e that starts its own server on its own port through a start/stop helper in `e2e/seats.ts` (the shared e2e server keeps running): register the worker, load once, stop that server, reload → offline page shown, restart → page recovers on its own; plus a unit test that non-navigation requests (e.g. `/films/x/main.m3u8`, `/api/me`) are not handled.
- Per-night metrics log `data/metrics/<nightId>.jsonl` (outside memories; never deleted by memories/wall actions) written by the server (events ticket, curtain-open with openAt, play-requested, playing-both, hold, away, reconnect, drift); `startScreening(filmId, nightId)` gives the room its night, kept in the saved session across restart; screenings without a night log to `data/metrics/unattached.jsonl`; unit tests for each event's emission, the restart case, the unattached case, and start-delay, curtain-to-first-frame and drift-p95 computation from a fixture.
- `npm run nights` owner CLI summarizes each night from `data/metrics/` (start delay, curtain-to-first-frame, holds, drift p95, away and return-to-face, manual resyncs, camera losses, reconnects, unreachable, askedAgain); unit test on a fixture. (Replaces the earlier `/owner/nights` page: CEO voice finding 9.)
- Night record `data/nights/<id>/night.json` written at ticket issue regardless of consent, `screenedAt` added when the curtain moves to screening; wall + stats count nights with `screenedAt`; verified by unit tests (ticket without screening is not counted) and the home e2e (stats visible).
- Delete semantics: "delete tonight's memories" removes snapshots, frames, clips, us.json and keeps the stub; "remove from the wall" removes the night record; neither touches `data/metrics/`; both notify the other person; unit-tested with files on disk.
- Curtain: keeps CURTAIN_MS = 5000; server sends `openAt` = now + 1500 ms and `curtainUntil` = openAt + 3500 ms; phones start the 3.5 s animation at `openAt` on corrected clocks and move to the theatre at `curtainUntil`; a late phone starts at once skipped ahead. Each page records `window.__curtainStartServerMs`; e2e with one seat's clock skewed +800 ms (init script) asserts both values are within 300 ms; unit test for openAt/curtainUntil in night.ts.
- Snapshots: JPEG 640 px long side, quality 0.7; max one per person per 10 s (extra taps float up without snapshot); one-sided consent keeps only the consenting person's faces, the reel shows the film frame on the other side (grabbed server-side with ffmpeg at reaction time into `data/nights/<id>/frames/`); unit tests for rate limit, consent filter and the frame-grab command.
- Us track: moved to v1.1 (TODOS.md) by the CEO voice decision (finding 5); not built in v1. When built, `us.json` is the source of truth and WebVTT is generated from it.
- Memories respect the prep free-space floor (20 GiB free): below it, snapshot uploads are refused with a visible "memories paused, disk full" notice; unit test with a fake disk.
- Whisper audio clips: moved to v1.1 (TODOS.md) by the CEO voice decision (finding 5); if ever built, they need their own consent line, separate from faces.
- Home wall shows nights-together (screened nights) and films-watched (distinct films across screened nights) counts; unit test for both counts.
- Consent: asked on the ticket screen, never holding the 5 s curtain; no answer means no consent; either person can switch it on/off from the theatre menu, applying from then on; unit test that snapshots before opt-in are refused.
- First Night milestone (Order step 3): after Theatre, Pause, Way in, Ticket + Curtain and minimal Invite, her iPhone checks pass (entry gate), then one real full-length night; metrics and her words recorded in `docs/acceptance/first-night.md`; later steps re-ordered from it.
- Fast path: an invite can carry a pre-chosen film (skips Film Match and duel, straight to the ticket); the lobby offers "skip the games" when both agree; e2e from invite to the film playing on both seats via the fast path.
- Goal measured by the design doc criteria; night record has `askedAgain` (set by the owner) shown in `npm run nights`.
- Metrics events also include `return-to-face`, `resync` (manual), `camera-connected`, `camera-lost`, `unreachable`; unit test per event.
- Wave 0 also records upload Mbps, laptop GPU and the owner phone's direct/relay status; a quality/holds failure must be fixed before the First Night.
- Her iPhone checks record S1-S12 results, her iOS version (≥ 16.4 for Web Push) and direct/relay status.
- Cinema closed copy names both causes (Tailscale off, laptop asleep) and reports `unreachable` times after recovery.
- Cloud move trigger: more than one night per month lost to an unreachable laptop, or her phone relay-only (S9).
- Design process: hero screens (Theatre, Pause, Ticket + Curtain, Home wall, Credits) get `/design-shotgun live`; all screens get `frontend-design`, `/design-review`, `design:ux-copy`, `design:accessibility-review`.
- `/lab/sync.html` stays permanently; other benches are removed once their real screen has e2e coverage.
- Server binds reactions/memories to the current night: token via `accessFor`, consent checked, uploads refused after `memoriesDeletedAt`; unit tests for each refusal (no consent 403, deleted 410, upload after delete in both completion orders).
- Upload limits: JPEG magic bytes, ≤ 512 KB (400/413 with visible message); night ids server-generated and validated; unit tests incl. a `../` id.
- Old bench paths `/sync.html`, `/night.html`, `/` redirect to their new homes; `ops/test-setup.sh` and e2e updated in the same change; route test for each redirect.
- `/lab/` benches import `web/lib/` after extraction (single client stack).
- Runbook: service worker kill switch, `npm run nights`, disk-full memories notice, cinema-closed reports.
- Player controls: player bar with play/pause request through the room, time bar (seek asks the room), CC button listing the film's subtitle languages + Off with size S/M/L and offset, quality button labelled from the master playlist RESOLUTION with Auto / main / 720p per phone (replaces the design block's "Auto / Data saver": 720p is the data saver), volume slider on PC and a "Film sound" toggle + "use the side buttons for volume" hint on iPhone, named apart from the mic's "Mute me" (Web Audio gain only if her phone passes S4 without distortion, else toggle + hint); seek from the bar sends `seek-request{positionS}` and the room re-prepares both phones there (during a pause it moves the paused position, stays paused and clears both ready flags); the bar's play button sends `ready` during a pause (no solo resume) and `pause` while playing; a quality switch changes that phone's source then sends `resync{reason:"quality"}` (only `reason:"manual"` counts as a manual resync in metrics; seeks are logged as `seek-request` events; seek is sent on release, not while dragging; a remembered subtitle language missing from a film falls back to Off, the saved choice is kept) (both phones re-prepare at the current second; during a pause only the source changes); "Film sound" off always wins over whisper ducking; 720p offered only when it exists and main is taller than 720p; e2e: CC switch changes the rendered cue language, quality switch keeps both phones in sync, seek from the bar moves both phones, seek during a pause stays paused, play during a pause only marks ready; unit test: seek-request in each room state. The quality picker also replaces the eng block's "Data saver 720p via native HLS" S13 item with "720p rendition via native HLS"; the iPhone volume fallback (S4 fails → toggle + hint) is added to S13+.
- Subtitle language and size are remembered per person on the server (the CC menu and Settings write the same preference); quality is remembered per device in local storage; unit test for the server preferences.
- Spicy dares (consent-first): off by default; each person writes "dares I'd like my partner to do" (`data/dares/<personId>.json`), the partner marks the ones they'd do, and editing a dare clears its mark; lists visible only to the two of them; the mode exists on a night only when both switch it on that night; after a real duel with a winner the loser draws from the winner's list among dares the loser marked OK; no draw on an empty filtered list, a tie/no winner, the fast path or skipped games, or a practice duel; any dare can be skipped with no penalty; either can switch it off anytime; the dare is a shell view between duel result and ticket, ended by the loser's `dare-done`/`dare-skip` (or the mode switched off), so it happens before the theatre and no snapshot can be taken during one; the app never captures, sends or stores photos/videos for dares; dares never appear in metrics or logs; the list editor ships in Order step 4 as a minimal Settings page (dares section only); unit tests: no draw unless both opted in tonight, filter respects the loser's OK marks, edit clears the mark, no draw in each excluded case, skip has no effect on scores, ticket issued after dare-done/dare-skip/mode off, new night state `dare` between duel and ticket with both switches and the drawn dare id saved in night.json, restart during `dare` issues the ticket, prep starts when the duel has a winner, lists readable only by their two owners.
- Protocol delta additions (run 2): `seek-request{positionS}`, player preference get/set (subtitle language, size), dares on/off per night, dare draw result, `dare-done`, `dare-skip`, dare marks; all listed in the protocol delta section.
- If no real 1080p film with text subtitles is at hand for Wave 0, Blender's Tears of Steel or Sintel (CC BY, separate SRT files) is downloaded into `media/` with its subtitles.
- Canonical spec (CEO run 2, voice F2): before Order step 1, `docs/plans/v1-spec.md` consolidates this plan into one current version per topic, superseded wording deleted (history stays in the Review record), grouped by Order step, each line tagged [First Night] or [after First Night]; check: every Constraints bullet maps to a line in it; builders and subagents implement from it only.
- Step 0 (voice F3, F8): the owner sets a First Night target date in `docs/acceptance/first-night.md`; asks Jinane by message for her iOS version and Tailscale install; her S1-S12 run at the first chance by video call with the `/lab` benches.
- Wave 0 real load (voice F4): the 10-minute run repeated with the camera call up, once forced through TURN; total upload (film + call) vs measured Mbps; peak above two thirds → owner decision (cap main bitrate or always-on box) before the First Night; BitLocker status recorded.
- First Night measurement (voice F5): the minimal server metrics log (success-criteria events) ships in Order step 2; `npm run nights` stays in step 5. S13+ is split: First Night gate = curtain → sound without a tap, camera not re-prompted, 720p rendition via native HLS, iPhone film-sound fallback; v1 gate = installed-app offline page and recovery, canvas JPEG snapshot. For night one the owner writes `askedAgain` in first-night.md.
- First Night fallback and debrief (voice F6, F11, F14): `ops/runbook.md` has a "First Night fallback" (Jellyfin SyncPlay + FaceTime); the debrief records whether the Tailscale step bothered her and whether the cinema beat that fallback; after the First Night the backlog is ranked by friction removed per night first.
- Privacy (voice F9): unit test that `.gitignore` covers `data/` (it does today, `.gitignore:3`); the consent copy says faces stay on Anas's laptop, never online; dares stay out of every log (as above).
- Cloud trigger (voice F6, F12): also fires when the debrief says the Tailscale step is a chore for her; the always-on box middle option (prepared HLS + TURN on a small always-on host, prep stays on the laptop) is weighed as soon as Wave 0's upload and direct/relay numbers are in.
<!-- /autoplan-accepted:ceo -->

<!-- autoplan-accepted:design -->
- Film preparing: when the chosen film is not prepared yet, the ticket screen shows "The projectionist is threading the reel" with the prep pipeline's progress; the curtain waits for "ready"; if prep fails both see "This reel won't thread" with "pick another film" (back to the fast-path picker/Film Match). Film Match posters and the fast-path picker mark films already prepared. Unit/e2e: curtain does not open before prep ready; failure state shown.
- Orientation (DESIGN.md records it per screen; iOS cannot lock it): Way in, Home, Invite/lobby, Film Match, duel games, Ticket, Settings, Credits are designed upright; Theatre is sideways; the curtain asks "turn your phone to open the curtain" and runs in either orientation; Theatre and Pause have an upright fallback (film on top, faces below).
- Theatre defaults: visible by default = film, subtitles, partner face bubble; own face = small hideable mirror; controls (whisper, mute, reactions, menu) appear on tap and hide after 3 s; subtitles stay clear of the bubble's corner and rise when controls show; the bubble can be dragged to the four corners, position remembered per person; all within safe areas; whisper is a large thumb target on the side away from the notch.
- State × screen matrix (copy + action, both phones), in DESIGN.md and built: waiting for both ready ("Getting ready… waiting for Jinane"); hold/buffering ("The film is catching up", no action); pause (who paused + "I'm ready"); away ("Jinane stepped away, the film waits for her", her last frame or initials in her face tile); left ("Jinane left the cinema", Leave/Wait); reconnecting mid-film ("Reconnecting…" banner, auto-retry, no page change); partner camera lost/off (initials tile + "camera off"); my camera/mic denied (inline fix steps); restart in progress (existing overlay, restyled); film ended → Credits. "I'm ready" when the other has left: shows "waiting for Jinane to come back".
- Way in is a guided sequence with skip/can't states: (1) open the link in Safari (in-app browsers and Chrome on iOS detected → "open in Safari" steps), (2) Add to Home Screen steps with the Share icon drawn, installed detected via display-mode standalone, (3) the installed app opens on her per-person `start_url` (existing), "Who are you?" + pair code framed as "show your ticket at the door" only if needed, (4) enable notifications button (tap required on iOS), (5) camera/mic check with mirror preview.
- Invite: works in both directions; push copy names the inviter ("Jinane wants to watch a film with you!"); doors = "now" or a chosen time today; the inviter sees "Invite sent · waiting for Jinane" with a 30 min timeout and "remind her"; she can answer "Not tonight 🌙" which shows a gentle "Not tonight. Another time ♥" to the inviter; opening the app with no push shows the pending invite on Home.
- Fast path and skip: a fast-path invite shows the chosen film's poster and offers "pick something else" (drops into Film Match); "skip the games" shows the partner's state ("Anas wants to skip · tap to agree"), can be withdrawn, and does nothing until both tap.
- Consent copy is per person (replaces the joint wording "keep our faces from tonight?"; the theatre menu chip reads "my face on/off"): "Keep my face at tonight's reactions?" with the partner's choice shown ("Anas said yes"); a visible on/off chip in the theatre menu; after a silent no, the first reaction offers once "Faces off tonight · turn on".
- Ending: Leave mid-film ends the screening for both (the other sees "Jinane left the cinema" with Wait/Leave; leaving too goes to Credits); empty reel ("No faces kept tonight" with the stub) and zero-reaction reel designed; after the reel: "Another night?" button for either person; her or his tap sets `askedAgain` on the night record (the owner can still set it from `npm run nights`). This replaces "set by the owner" in the Goal and in the CEO block: either person's tap on Credits is the primary source. Unit test: askedAgain set from the credits action.
- Delete UX: confirmation sheet, then a 30 s undo before files are deleted; the other person gets a toast/notice "Jinane cleared tonight's memories; the ticket stays on the wall"; "Remove from the wall" needs a confirmation and updates the counts; either person may do it (as decided in CEO), and the notice says who did.
- Home: empty wall = "Your first ticket goes here" with Let's watch as the primary action; ticketed-but-unscreened nights are not shown (and not counted); partner presence shows "here now" / "in the app" / "away" with a small dot and her name.
- Subtitles are drawn by our own layer (not native ::cue): DESIGN.md sets font, size scale (S/M/L setting in Settings), line background, position rules; subtitle offset steps of 0.1 s within ±5 s, per phone.
- Quality control on every device = "Auto / Data saver": Data saver loads the 720p rendition playlist directly (works with Safari's native HLS); the theatre shows a small "Data saver" or "Lower quality (network)" label when not on main.
- Pause never re-opens a mic the person muted; Pause shows each person's mic state clearly. This refines "mics open" on the Pause screen: mics open except for a person who muted themself.
- Cinema closed copy for her (replaces the one-line "Is Tailscale on on your phone?…" wording; still names both causes): "1. Open the Tailscale app and switch it on. 2. Still closed? Anas's laptop is asleep." with a one-tap "Text Anas" (`sms:` link) and a visible "checking again in 10 s"; the disk-full memories notice has separate copy for her (no action, no blame) and for the owner (what to free).
- Film Match states: deck empty/no films ready, no match after the deck (→ nominations, as today), missing poster → title card in DESIGN.md type, long titles truncated per DESIGN.md, "Only if we cuddle" counts as yes and shows 🫶 on the match card.
- Duel states: tie → "Again!" replay, start cue at a scheduled server time (existing), loser copy "Popcorn's on you", a player leaving mid-game ends the duel with "Jinane left the game".
- Reactions: the reaction floats up on both screens from the reactor's side; rate-limited taps still animate; the saving dot sits on the reactor's own mirror; a refused upload shows a small "not kept" chip, never a modal.
- Ticket screen is full-screen: shows the ticket, both consent chips, "Leave" (backing out after issue returns both to the lobby with a notice).
- DESIGN.md before any shotgun: component list (ticket stub, face bubble, primary/quiet buttons, state banner, toast, sheet menu, chip, empty state), type scale incl. subtitles, truncation/line-wrap rules for names and titles (ticket, stub, push copy), motion tokens; shotgun runs vary layout only.
- Motion & a11y: the 3.5 s curtain has a reduced-motion crossfade with the same timing; no reliance on haptics; VoiceOver labels on face tiles ("Jinane, camera on") and reaction buttons; a scrim under controls and subtitles keeps ≥ 4.5:1 contrast over bright frames; 44 px targets.
- Owner-only controls (Restart cinema) sit apart from shared controls, behind a confirmation, and are never rendered for her.

- Design run 2 (player controls, dares, voice findings), recorded in DESIGN.md and built:
- Theatre tiers (taste, provisional until the gate; refines gate d9): Tier 0 always present = partner bubble plus a ghosted whisper thumb target and a reaction pip on the thumb edge (one hold or tap, never two); Tier 1 on tap = player bar (time, play/pause, CC, quality, Film sound); Tier 2 sheet menu = Resync, Leave, my face on/off, subtitle offset ("this phone only"), owner controls apart behind a confirmation. Controls never auto-hide while a finger is down or a sheet is open.
- Theatre gesture map: tap on empty film toggles Tier 1; tap on the bubble does nothing; long-press-drag moves the bubble (snaps to corners, ~22% of the short side; own mirror ~12%; it moves clear of the time bar when controls show); double-tap does nothing; no gestures in the bottom 20 px or at the side edges (iOS). Never native fullscreen (`webkitEnterFullscreen` drops faces, subtitles and reactions): the immersive Theatre is the installed app; in a Safari tab it is a designed degraded mode with "open from your home screen".
- Film sound vs Mute me: Film sound = speaker icon on the player bar; Mute me = mic icon beside the own mirror (same place as on Pause); off states differ in shape, not only colour; the "use the side buttons for volume" hint shows once per device. Whisper while Film sound is off: the whisperer sees a "Jinane hears you" pulse, the partner sees the whisperer's bubble glow.
- Player feedback: during a pause the play button becomes "Ready · waiting for Jinane" (never a dead play icon). Every shared room action shows attributed copy on the other phone: "Anas jumped to 1:02:13", "Jinane is changing her picture quality · one moment", "Anas moved the film to 1:02:13 · tap I'm ready"; two seeks within 1 s: last one wins and is attributed. Quality labels are one set: "Auto", the real main label (e.g. "1080p"), "720p · data saver"; the badge shows only off main: "720p · data saver" (chosen) or "720p · weak network" (Auto). A film with no subtitles: the CC sheet shows "No subtitles for this film" and Off.
- Aspect ratio: faces and controls prefer the black-bar space when there is one; subtitles sit on the picture's lower edge, or in the bottom bar when it is at least two lines tall; safe areas specified for standalone and Safari-tab heights.
- Ticket screen order ("ticket" = the full-screen waiting view until the curtain, not an iOS lock screen): 1. the ticket (film, names, seat), 2. one primary "Take your seat" (the I'm-in tap that primes sound), 3. "Keep my face at tonight's reactions?" inline toggle with the partner's answer, 4. a thin prep strip with "pick another film" as a quiet link, 5. Leave as a quiet corner action; the turn-your-phone ask lives here, beside "Take your seat"; the curtain never waits for rotation and the Theatre re-lays out on rotation with a 200 ms crossfade. Partner-waiting state: "Waiting for Jinane to take her seat".
- Long prep wait: prep starts as soon as the film is known (fast-path invite sent, Film Match match, duel winner); the ticket shows an estimate from the pipeline ("about 6 min") and offers "say hi while the reel threads" (call view) or a practice duel; the fast-path picker marks "ready now" vs "needs ~N min".
- Leaving: the leaver sees "You stepped out" with Rejoin (primary) and "End the night" (confirmation; ends it for the partner too); the partner sees "Jinane left the cinema" with Wait / Leave; Credits open for both when the second person leaves or the night is ended.
- Home order: a pending invite card sits above everything and replaces Let's watch; otherwise presence, Let's watch (primary), then the wall with stats as its caption; Settings and Play a game quiet; tapping a stub opens its credits; "delete memories" and "Remove from the wall" live in a stub sheet (long-press or ⋯); the 30 s undo also shows on the stub ("Clearing in 24 s · Undo"); 30+ stubs group by month.
- Way in step 0 (outside the app): the owner sends a designed invitation (copy in Settings → Invite setup): install Tailscale, accept the invite, switch it on, then tap your ticket. Also designed: invalid or revoked ticket link, notifications denied (Settings app path, iOS cannot re-prompt), camera/mic denied in the installed app.
- State × screen matrix extended beyond Theatre/Pause to: Invite (both invite at once, invite expired after 30 min, doors countdown lobby with a reminder push at doors time), Film Match (waiting for the partner to finish swiping, partner dropped, posters loading), Duel (partner still loading at the start cue), Dare (draw reveal, what the winner sees, "No dares marked yet" shown to both), Theatre (first frame loading, partner camera connecting, both away, disk-full notice placement), Credits (reel assembling while frames are grabbed, failed frames, deep link to a night whose memories were deleted), Home (partner offline). Mid-film loss: "Reconnecting…" escalates inside the shell after 20 s to the cinema-closed copy (same wording as the offline page).
- Copy: per-person name variables everywhere (the invite works both ways); the cinema-closed page has an owner variant ("Your laptop is asleep or Tailscale is off on this phone", no sms link). Voice rule: cinema metaphor for ceremony and success; problem states lead in plain words with the metaphor as an optional subline ("This film couldn't be prepared · the reel won't thread").
- Dares UX: own toggle per night; "Dares are on tonight" shows only when both are on; the one who is on sees "Only on if you both turn it on", never who hasn't; the dare is an intermission view (taste, provisional until the gate): dare card, both faces large as on Pause, Done and Skip with equal weight, no timer, no "chicken" copy; the winner sees the same card. A dare edit that clears a mark shows a quiet badge on the partner's dares section ("Anas changed 1 dare · look again"), never a push. Dare text max 140 characters.
- "Another night?" becomes "Book the next one ♥" (taste, provisional until the gate): opens the doors picker (tomorrow, this weekend, soon); the partner gets "Jinane wants another night ♥"; the stub gets an "encore" mark; `askedAgain`/`askedAgainBy` are recorded as a side effect.
- Details: reactions float from the reactor's own tile (mine from my mirror, the partner's from their bubble); a snapshot has no visible capture effect except the saving dot; doors picker in 15-minute steps, today only; reduced motion covers the curtain, reaction floats, Film Match swipe and duel animations; DESIGN.md gives each generic component a cinema form as a brief for /design-consultation (taste: toast = marquee strip, sheet = projection-booth panel, chip = ticket punch, empty wall = empty frame with an outline stub).
- v1-spec.md check (P1): no UI string or control appears in two versions; the pairs quality, consent wording, Leave, askedAgain, Pause mics, Restart cinema placement, subtitle size, curtain test hook are each resolved to their latest decision.
<!-- /autoplan-accepted:design -->

<!-- autoplan-accepted:dx -->
- Invite push outcome (refines the design block's "Invite sent · waiting for Jinane" line, which now shows only on a delivered push): `ring()` returns/broadcasts the NotifyResult; the inviter sees "Invite sent" only when sent > 0; sent = 0 with removed > 0 → "Jinane's notifications are off, so she won't get a ping. Text her or open the app together."; failed > 0 → "Couldn't reach her phone's notifications · tap to retry" (≤ 3 retries); the pending invite still shows on her Home; unit/e2e: no subscription → never shown as sent.
- `POST /api/reactions` errors are `application/problem+json` with stable codes: REACTION_NOT_JPEG 400, REACTION_TOO_LARGE 413, REACTION_NO_CONSENT 403, MEMORIES_DELETED 410, MEMORIES_DISK_FULL 507 (body has freeBytes, floorBytes), REACTION_RATE_LIMITED 429 (Retry-After); the client maps codes to copy; codes documented at `ops/runbook.md#reaction-errors`; the 10 s snapshot limit is enforced by the server (429, never 2xx for a dropped snapshot) and mirrored by the client.
- Reaction uploads carry a client-generated reaction id; the server dedupes on (nightId, personId, reactionId); on timeout the client retries once with the same id; "not kept" only on a definitive refusal.
- Film prep: no progress for 120 s → "This reel won't thread"; "pick another film" is available the whole time the reel is threading; owner-only detail (filmId, stage, ffmpeg exit code, prep log path) and runbook `#reel-wont-thread`; unit test with a frozen progress feed.
- `npm run nights`: list all nights; `npm run nights -- <nightId>` one night; `--json` machine output; `npm run nights -- asked-again <nightId> [--unset]` non-interactive idempotent write; honours DATA_DIR; never prompts; no data → exit 0 "No nights yet: run a screening first."; malformed line → stderr file:line warning, skipped (exit 1 only with `--strict`); unknown night id → exit 1 "night <id> not found; list ids with `npm run nights`"; unwritable night.json → exit 1 with path and errno; output includes the dropped-events count; no tokens in output or night records.
- Route table (plan + `ops/runbook.md`), Wave 1 deliverable with the web/lib extraction: screen → path → owner-only → old path redirecting to it (e.g. `/` Home, `/night` lobby, `/theatre`, `/credits/<nightId>`, `/settings`, `/offline.html`, `/lab/*`); the new invite push URL targets the new lobby path.
- Protocol delta section listing every `shared/night-protocol.ts` / `shared/protocol.ts` change (openAt/curtainUntil, per-person consent, skip agree/withdraw, invite decline, prep progress/failed/stalled, memories-deleted notice, invite push outcome).
- Metrics writes are best-effort: try/catch around the append, first failure per night logged with path and errno, dropped events counted and shown in `npm run nights`; unit test: a throwing writer does not stop `startScreening` or playback.
- Frame-grab failure logs `frame-grab-failed` (nightId, filmId, film time, ffmpeg exit code, last stderr lines) and the reel shows the "no faces kept" tile for that moment; unit test for the failure branch.
- Delete undo survives restarts: `pendingDeleteAt` persisted on night.json, finished on boot when past due; files deleted first, then `memoriesDeletedAt` set (idempotent, retryable); a failed notification never undoes the delete and is shown on the other person's next Home load; unit tests for restart mid-undo and partial unlink.
- Service worker (refines the cinema-closed fallback: on the 4 s timeout the fetch keeps going instead of giving up; network errors still go straight to the closed page): a 5xx on navigation shows a "The cinema is having trouble" variant with the same retry; on the 4 s timeout the page says "The cinema is slow, still trying…" while the fetch continues and swaps in when it answers; `unreachable` reports carry a reason code (timeout | network | http-5xx), are stored in the worker's IndexedDB (last 50), sent once and cleared after a 2xx.
- Owner disk-full notice carries numbers and the command ("12.3 GB free, needs 20 GB: free space in media/ or wait for the 14-day cleanup").
- Ops/docs: README.md at the root pointing to `ops/runbook.md` and the route table; `docs/acceptance/real-film.md` template committed (source height, Mbps, GPU, direct/relay, 10 subtitle rows with delta, % main, holds, pass/fail); `npm run spikelog` computes % main rendition and holds from `data/spike-log.jsonl`; `ops/sw-kill.js` + `npm run sw:kill` / `sw:restore`; `npm run restart` prints the keep-awake tip; runbook shows an example `npm run nights` output with targets.
- Escape hatches: timings in one constants module (openAt lead, SW timeout, retry, snapshot limit, undo, invite timeout); SW timeout and openAt lead overridable in `data/config.json`; `data/metrics` and `data/nights` derive from DATA_DIR; `MEMORIES_MIN_FREE_BYTES` override defaulting to the prep floor; owner sheet menu offers "back to lobby" without a restart.
- Test hooks live under one `window.__ourCinemaTest` namespace, only when the e2e flag is set (replaces the bare `window.__curtainStartServerMs` global in the CEO block).

- DX run 2 (agent-ready errors for the new paths), in the spec, the runbook and tests:
- Service worker fallback status (CAP4, C1): navigation fallbacks answer `new Response(body, {status: 503, headers: {"X-Our-Cinema-Offline": "network|timeout|http-5xx", "Cache-Control": "no-store"}})`; the "having trouble" variant keeps the server's original 5xx status; never a 200 for a failed navigation. The SW e2e asserts the 503 and the header.
- WebSocket rejection frame (H2): every new client message (`seek-request`, preference set, `dare-done`, `dare-skip`, dare marks, consent, skip agree/withdraw, `client-playing`, `face-visible`) that the server refuses gets `{type: "rejected", for: <msgType>, code, detail}` with stable codes listed in the protocol delta (e.g. `SEEK_OUT_OF_RANGE` with the valid range, `NOT_LOSER`, `WRONG_STATE`, `UNKNOWN_LANGUAGE`, `NOT_IN_NIGHT`); the client shows a quiet chip, never waits forever; one unit test per message's rejection. Identity is never taken from a message body: `face-visible` carries no `personId` (the server uses the socket's person). Units are suffixed everywhere in new fields (`positionS`, `clientTsMs`, `openAtMs`, `curtainUntilMs`), the existing `openAt`/`curtainUntil` names are kept as aliases only if renaming breaks e2e.
- `npm run nights -- asked-again` over HTTP (H1): URL from `PORT` then `config.publicUrl` (same rule as `server/tickets.ts:17-18`), `--url` override; auth with the owner token read from `DATA_DIR/identity.json`, sent in a header, never in argv or the URL; server down → exit 3 "cinema server not running at <url>; start it with `npm run restart`, then re-run"; HTTP error → exit 1 with status and problem `code`; idempotent, safe to retry; `--by <name>` records `askedAgainBy` (default: the owner). This replaces the "unwritable night.json → exit 1 with path and errno" line for this subcommand.
- `POST /api/reactions` additions (H3, H4): `MEMORIES_DELETE_PENDING 409` (body has `pendingDeleteAt`) during the undo window, 410 only after `memoriesDeletedAt`; `REACTION_NO_NIGHT 409`; `REACTION_UNAUTHORIZED 401` as problem+json (today auth failures are bare, `server/index.ts:242`); unexpected failure → `REACTION_STORE_FAILED 500` with a short `traceId`, the stack logged under that id (today a bare 500, `server/index.ts:248`); problem `type` = the runbook anchor URL; check order: streaming size cap (413) first, then auth → current night → dedupe → pending/deleted → consent → rate limit → type 400 → disk 507.
- `POST /api/unreachable` (H5): codes `UNREACHABLE_BAD_REASON 400`, `UNREACHABLE_TOO_LARGE 413`, `UNAUTHORIZED 401` (problem+json); the worker clears its queue on 2xx or any 4xx except 429, keeps it on 5xx/network, gives up after 5 attempts.
- Config validation (H6): one precedence rule, env > `data/config.json` > `server/constants.ts`, for every override (incl. `MEMORIES_MIN_FREE_BYTES`); validated at boot; a bad value exits non-zero with key, value, allowed range, default and file path; `npm run restart` prints the effective overrides and their source.
- 5xx correlation (H7): the server sets `X-Request-Id` on every 5xx and logs the stack under it; the owner variant of "having trouble" shows the id with runbook `#cinema-having-trouble` (her variant never does); `unreachable` reports carry the id.
- Small CLIs (H8): `npm run spikelog` behaves like nights (no samples → exit 0 "No samples yet: play on /lab/sync.html first", `--json`, `--strict`, malformed line → stderr file:line); `npm run sw:kill` writes a flag under DATA_DIR, is idempotent and prints "kill switch ON: open the app once on each phone, then run `npm run sw:restore`"; `npm run restart` prints a loud banner while the flag is on.
- Frame grab failure (H9): a distinct "this frame couldn't be grabbed" tile (not the "no faces kept" tile); `npm run nights` counts `frame-grab-failed`; `npm run nights -- regrab <nightId>` retries while the prepared film still exists, else says "film cleaned up after 14 days; frame cannot be regrabbed".
- v1-spec.md check made mechanical (H10): every "replaces"/"refines" sentence deletes its superseded text in v1-spec.md; the spec step greps v1-spec.md for dead terms ("Auto / Data saver", "Data saver 720p", "/theatre", "set by the owner", "__curtainStartServerMs", "swaps in", "lock screen", "keep our faces", "unwritable night.json", "clips, us.json" as v1 delete scope, per-night `unreachable`) and fails on any hit; `unreachable` goes to `data/metrics/unreachable.jsonl` only.
- CLI polish (M1-M3): runbook uses `npm run -s nights -- --json` (npm's header breaks pipes) and the JSON has `schemaVersion`; unknown flag/subcommand → exit 2 with usage; missing DATA_DIR → exit 1 with the path (distinct from "No nights yet", exit 0); a night with dropped events shows "incomplete (N events dropped)" and `--strict` exits non-zero.
- Prep and disk (M4, M5): owner "retry prep" action and `npm run prep -- retry <filmId>`; runbook `#reel-wont-thread` gives that command; the disk-full owner notice names `du -sh media/* data/films/* | sort -h` and the prep cache path.
- Docs and tests (M7): runbook has a sample problem+json body per code, a curl for `/api/reactions`, an annotated `data/config.json` with every key and default, and a JSON example of each new protocol message; unit test: every error code has an existing runbook anchor.
- Test controls (M8, M9): the e2e flag is a server env var `OUR_CINEMA_E2E=1` (set by the e2e server, never by `npm start`), which turns on `window.__ourCinemaTest` through `/config.js`; with that flag only, `OUR_CINEMA_TIME_SCALE` shortens the long timers (30 min invite expiry, 30 min away rule, 120 s prep stall, 30 s undo) so they get e2e coverage.
- Worktree builders (M10): the runbook documents running a worktree with its own `PORT` and `DATA_DIR`, and seeding it by copying `identity.json` (and `config.json`) from the main `data/`; target: a builder reaches two seats on `/night` in under 5 minutes.
- Offline page (M11, M12): polls every 10 s for 5 minutes, then every 60 s; `ownerPhone` is never baked into the public `/offline.html`: the app stores it in the worker's IndexedDB after login and the page reads it from there (hidden when absent).
- Wave 0 aid (M13, optional): the bench logs `cuechange` time vs `cue.startTime`; the screen recording stays the pass/fail check.
<!-- /autoplan-accepted:dx -->

<!-- autoplan-accepted:eng -->
- One-page night shell (replaces `/theatre` and `/credits/<nightId>` as separate pages in the DX route table): `/night` is one document with views lobby → Film Match → duel → ticket → curtain → theatre ⇄ pause → credits, owning one WebSocket, one call and one `<video>`; separate pages only for Way in, Home, Settings, `/offline.html` and `/lab/*`; the ticket "I'm in"/consent tap creates and primes the video (muted play then pause) so sound is unlocked before the curtain; `/credits/<nightId>` remains a deep link into the shell for past nights. iPhone check: curtain → film with sound, no extra tap. Regression contract: the existing 10 e2e specs keep their meaning (selectors/paths updated only).
- Night state persistence: night.json holds state, filmId, per-person consent, skip agreement; on boot, a saved session whose nightId has `screenedAt` and no end restores the night to screening; the night machine is the authority on the current night and the room's nightId is a copy; unit tests for restart mid-screening (reactions accepted, consent kept, credits reachable) and restart during the curtain.
- `server/nights/store.ts` is the only writer of night.json (named operations, atomic tmp+rename, re-read and patch per write); `npm run nights -- asked-again` writes through an owner-only HTTP endpoint, never the file (replaces a direct file write in the DX block); unit test with two racing writers; night ids from the crypto random helper, validated by `^[a-z0-9]{8,16}$`; practice duels never write night.json or metrics.
- Uploads use a new `readBuffer(req, limit)` (Buffer, 512 KB enforced while streaming, 413 early), require `Content-Type: image/jpeg`; check order: auth → current night → dedupe (existing reactionId returns the original 2xx) → deleted 410 (uploads during `pendingDeleteAt` are refused too) → consent 403 (checked on receipt) → rate limit 429 → size/type 413/400 → disk 507; unit tests: byte round-trip, order table, retry-after-timeout 2xx, upload during pending delete, consent switched off in flight.
- Media read route `GET /api/nights/<id>/media/<file>`: person auth, both segments validated (server-generated names), `safeJoin`, `Cache-Control: private, no-store`, 404 after `memoriesDeletedAt`; unit test with `../` in both segments.
- Room → night callback `onScreeningEnded(reason)` (film-ended, both-left, away-30min); Leave semantics (replaces "Leave ends the screening for both" in the design block): a person who leaves can rejoin (room left/rejoin); the partner sees "Jinane left the cinema" with Wait/Leave; the night ends and Credits open when both have left, the film ends or the 30-min away rule fires; unit test per reason.
- `askedAgain` records `askedAgainBy` and `askedAgainAt`; the success measure counts a night when `askedAgainBy` is the partner (replaces "either person's tap counts" in the design block); `npm run nights` shows who asked.
- Service worker details (replaces "swaps in when it answers" in the DX block): the "slow, still trying" page polls and reloads itself (a resolved response cannot be swapped); after 15 s with no answer it switches to the closed copy (both causes, Text Anas); `fetch(event.request)` so navigation redirects work; `/offline.html` and its assets are public in `accessFor`, self-contained (self-hosted or inline fonts, no Google Fonts) and never a token-bearing response; cache version = hash of the offline assets injected when `/sw.js` is served; reports go to `POST /api/unreachable` (auth, body cap, validated reason codes).
- Client telemetry in the protocol delta: `client-playing{clientTs}`, `face-visible{personId}`, `camera-state`, drift reports; the server converts client times with the known clock offset, validates ranges and drops events from people not in the current night.
- `unreachable` reports go to `data/metrics/unreachable.jsonl`; a lost night = ≥ 1 unreachable report followed by no ticket within 2 h; `npm run nights` prints the monthly lost-night count (feeds the cloud-move trigger).
- Frame grab: queue with concurrency 1 and a 10 s kill timeout, seek inside the segment holding t, film time computed/clamped by the server from the room anchor (0..duration), grab only when a side has no snapshot.
- Clock-skew e2e asserts the measured offset on the skewed seat is about −800 ms (so the skew really reaches the clock code).
- Minimal landing for `/` from Order step 2 (lobby shell with "Let's watch") until the Home wall exists; route test asserts it.
- `data/config.json` gains optional `ownerPhone` for the "Text Anas" `sms:` link (hidden when unset).
- Metrics appends are async (`fs.appendFile`) and never block the 250 ms night tick or the 500 ms room tick; disk floor via `statfs` cached 5 s.
- Code structure: `server/routes.ts` is the single route table (runbook table checked by a unit test); room emits metrics events through an injected `onEvent` (stays pure); new night features live in `server/night/invite.ts` and `server/night/consent.ts`; `web/lib` uses `// @ts-check` with JSDoc types from `shared/`, checked by `tsconfig.web.json` (allowJs, checkJs, lib dom) inside `make check`; client-side constants are served from `server/constants.ts` as `/config.js` (no hand-synced copy).
- Her iPhone checks add S13+: installed-app offline page and recovery; curtain → sound without a tap; canvas JPEG snapshot in the installed app; Data saver 720p via native HLS; camera not re-prompted.

- Eng run 2 (final amended plan), in v1-spec.md, code and tests:
- Conflict table (C1): v1-spec.md opens with a table topic → winning rule → removed wording, and these winners: `face-visible` has no personId (the observer reports seeing the partner); upload check order = the single order below; during the undo window uploads get `MEMORIES_DELETE_PENDING 409`, 410 only after `memoriesDeletedAt`; `askedAgain` is set by either person's "Book the next one ♥" tap (or the owner CLI with `--by`, or by the owner in first-night.md for night one), recorded with `askedAgainBy`, and the success measure counts only `askedAgainBy` = partner; quality labels = "Auto", the real main label, "720p · data saver"; Leave = rejoin model ("You stepped out" with Rejoin / End the night); `unreachable` lives only in `data/metrics/unreachable.jsonl`; client timestamps are `serverTsMs`; routes = the `/night` shell with `/credits/<nightId>` as a deep link into it, no `/theatre` page. The dead-term grep also covers `face-visible{personId`, `clientTs}`, "ends the screening for both", "Auto / Data saver", "/theatre".
- Crash-safe state (C2; today `server/index.ts:388` writes `session.json` only inside `restartServer()` and `:273` deletes it at boot): while a film is loaded the room session is checkpointed atomically (tmp+rename) every 5 s and on every state change, and is no longer deleted on load; boot reconcile: night.json says screening + session exists → resume paused at the session position; night.json says screening + no session → Pause at the last metrics position, or Credits when none; restart during `dare` → ticket; restart during the curtain → ticket view with "Take your seat" again. night.json persistence is new work (night state is in memory today). Unit tests for each reconcile case; e2e T2 below.
- Live reactions (H1): new WebSocket message `reaction{kind, reactionId}`; the server stamps night, person and film time (room anchor), broadcasts the float and keeps a reaction record; the snapshot upload goes to `POST /api/reactions/<reactionId>` and resolves its night from that record (not "current night"), so late retries after the night ends still dedupe; `REACTION_NO_NIGHT` applies only to an unknown reactionId.
- Upload check order (M1, the only version): auth (header only) → reaction record exists and belongs to this person → dedupe (original 2xx) → pending 409 / deleted 410 → consent 403 → rate limit 429 (refusals never use the 10 s window) → `Content-Type` 400 → streaming `readBuffer` cap 413 → JPEG magic bytes 400 → disk 507 → atomic write. No body byte is read before the checks that need no body. Media served with `Content-Type: image/jpeg`, `X-Content-Type-Options: nosniff`, `private, no-store`; both media path segments regex-validated as well as `safeJoin`; `data/nights` created 0700, files 0600.
- Service worker kill switch (H2): `sw:kill` serves a passthrough worker that keeps the push and notification-click handlers, has no fetch handler, and calls `skipWaiting` + `clients.claim`; full unregister is a documented last resort, with the runbook step "re-enable notifications inside the installed app" (iOS needs a tap).
- Client times (H3): the server has no client clock offset; clients send `serverTsMs` computed from their own offset, plus `offsetMs` and `rttMs` for audit; the server clamps to [receipt − 10 s, receipt] and logs each clamp; the clock-skew e2e also checks one metrics timestamp. v1-spec.md names the one clock-offset algorithm kept (`spike/spike.js:88` best-RTT sample) and the extraction removes the other.
- Order step 2 split (H4): 2a = merge into the one-page shell on the existing bench UI, the 10 e2e specs green, plus the soak test T1; 2b = the real First Night screens on that shell. Step 1 stays a no-behavior-change extraction.
- Sound unlock (H5): inside the "Take your seat" tap the shell's single `<video>` plays a short silent clip unmuted, then pauses; the element is kept and only `src` changes; the theatre always has a designed "Tap for sound" fallback, logged as a `sound-tap-needed` metrics event.
- Quality switch order (H6): send `resync{reason:"quality"}` first; switch the source when the resulting `prepare` arrives, load at `positionS` and ack (stale acks already guarded by `prepareId`); no drift reports while the source is switching.
- Frame grabs (H7): a delete cancels queued grabs for its night; the writer re-checks `pendingDeleteAt`/`memoriesDeletedAt` before the atomic rename; at most one grab per side per 10 s, queue capped at 20 with dropped grabs logged; ffmpeg reads the media playlist (`-ss t -i main.m3u8`), not a hand-picked fMP4 segment.
- Metrics writes (M2): one append queue per file (ordered, async, never blocking the ticks); `unattached.jsonl` rotated at 10 MB and its size shown by `npm run nights`.
- One owner of night state (M3): the room never resets the night; `onScreeningEnded(reason)` is the only link (the current `night.reset()` inside the room's send wrapper, `server/index.ts:284`, is removed); owner "back to lobby" is a named reason with a test; "Remove from the wall" during a live night or its Credits is refused 409.
- Dare text safety (M4): `web/lib` renders user text with `textContent` only (a grep check in `make check` fails on `innerHTML` in web/); `rejected.detail` never echoes dare text; a unit test with a fake logger asserts dare payloads never reach logs or the spike log.
- WebSocket Origin check (M5): upgrade allowed only from `publicUrl` and localhost origins; unit test.
- Fonts (M6): Caprasimo and Familjen Grotesk (OFL) self-hosted for the whole app, not only `/offline.html`; no Google Fonts requests.
- Best-effort storage (M7): the worker's IndexedDB queue and `ownerPhone` are best-effort (iOS may evict); documented in the runbook.
- Tests added: T1 soak e2e (shell with call + video + WebSocket up 20-30 min, one mid-film reconnect, no growth in listeners/timers); T2 SIGKILL during screening, curtain and dare then restart; T3 late curtain phone (message held ~2 s) skips ahead, both within 300 ms; T4 delete while a grab is queued/running, and upload with an old reactionId after the night ends; T5 two seeks within 1 s, a seek during hold, a quality switch during preparing; T6 S13+ as a short manual iPhone checklist run before any merge touching theatre, shell or service-worker code; T7 guards: `OUR_CINEMA_E2E`/`OUR_CINEMA_TIME_SCALE` ignored unless set by the e2e server, `/config.js` exposes no owner-only values, the time scale never touches room sync timing; subtitle layer unit tests (cue timing with offset, parse failure, missing language → Off).
- First Night scope stays exactly Order steps 2a-2b; every design-run item not tagged [First Night] in v1-spec.md moves after it.
<!-- /autoplan-accepted:eng -->
## Review record

<!-- autoplan-baseline-edits:ceo {"sourceSha256":"35efa77fd66e03b2666d604f46d52267bc6b45d0cd66b2aaac84cf415eb2e609","replacements":[{"oldText":"7. **Theatre (landscape):** film, subtitles, partner face bubble, own face, hold-to-whisper, mute, reactions bar, a tucked-away menu (Resync, Leave, Restart cinema for the owner, quality, subtitle offset, keep-our-faces on/off). No debug numbers.","newText":"7. **Theatre (landscape):** film, subtitles, partner face bubble, own face, hold-to-whisper, mute, reactions bar, a tucked-away menu (Resync, Leave, Restart cinema for the owner, quality, subtitle offset, keep-our-faces on/off). No debug numbers.\n   **Player controls (owner request 2026-12-02):** a real player bar shown with the other controls: play/pause request (goes through the room, never local), a time bar with elapsed/remaining, a **CC button** (subtitle icon) opening the track list read from `/films/<id>/subs/<lang>.vtt` (language names, plus Off), with size S/M/L and the offset; a **quality button** showing the current rendition with its real label from the master playlist RESOLUTION (e.g. \"1080p\", \"720p\") and the choice Auto / main (e.g. 1080p) / 720p, applied per phone (this replaces the design block's \"Auto / Data saver\" pair: 720p plays the Data saver role and keeps its \"Lower quality (network)\" label when Auto drops to it); **volume**: on the PC a slider (HTMLMediaElement.volume), on iPhone a \"Film sound\" on/off toggle plus the hint \"use the side buttons for volume\" (iOS Safari ignores `volume` set from a page); a Web Audio gain slider only if her phone passes S4 without distortion, otherwise the toggle + hint stay; the film-sound toggle is named and placed apart from the mic control (\"Mute me\"); \"Film sound\" off always wins: the end of a whisper (ducking) never turns film sound back on when the person switched it off. Seeking from the time bar sends a new `seek-request{positionS}` message: while playing, holding or preparing, the room re-prepares both phones at that position (like a resync), so both jump together; during a pause, the room only moves the paused position, stays paused and clears both ready flags (the film resumes when both tap \"I'm ready\"). The play button during a pause sends `ready` (the film resumes only when both are ready, as today); while playing it sends `pause`. Switching quality sends `resync` after the phone switches its source: the room re-prepares both phones at the current second (a brief \"Getting ready\" for both, about 1-3 s), so no new per-phone catch-up path is needed; during a pause the phone just switches its source. The 720p choice is shown only once the 720p rendition exists and only when main is taller than 720p. Seek is sent when the finger is released, not while dragging. A quality switch sends `resync{reason:\"quality\"}` and a seek is logged as its own `seek-request` event; only `resync{reason:\"manual\"}` (the menu's Resync) counts as a manual resync in metrics and the success criteria. If the remembered subtitle language is missing from a film, subtitles fall back to Off for that film and the saved choice is kept. Preferences: subtitle language and size are remembered per person on the server (size is set from the CC menu or Settings, same preference); quality is remembered per device (local storage), so a 720p choice on cellular does not follow to another device."},{"oldText":"### 4. Her iPhone readiness","newText":"### 3b. Spicy dares (owner request 2026-12-02, consent-first)\n- A consequence mode for the duel (not a new game), off by default and switched on per night from the lobby; it exists on a night only when both have switched it on that night.\n- Each person writes a list of \"dares I'd like my partner to do\" (text only); the partner sees that list and marks the ones they'd do (\"I'd do this\"). Editing a dare's text clears its mark, so consent never carries over to changed wording. Lists are visible only to the two of them, never in logs or metrics; stored per person in `data/dares/<personId>.json`; the list editor lives in Settings: Order step 4 ships a minimal Settings page with only the dares section, the rest of Settings follows in step 5.\n- Lifecycle: the dare is a view in the one-page night shell between the duel result and the ticket (duel → dare → ticket); the ticket is issued when the loser taps \"Done\" or \"Skip\" (protocol `dare-done` / `dare-skip`), or when either switches the mode off. Dares happen before the theatre, so no reaction snapshot can be taken during one. On the server this is a new night state `dare` between `duel` and `ticket` in `shared/night-protocol.ts`; `night.json` saves both dares switches and the drawn dare's id; a restart during `dare` issues the ticket (the dare counts as skipped). Film prep starts as soon as the duel has a winner, so the dare does not delay the reel.\n- After a real night duel with a winner, the loser draws one dare at random from the winner's list among the dares the loser marked OK. No draw when: that filtered list is empty (\"No dares marked yet\"), the duel ended tied or without a winner, the fast path or \"skip the games\" skipped the duel, or it is a practice duel. Any dare can be skipped with no penalty and no score effect; either person can switch the mode off at any moment.\n- The app never takes, sends or stores photos or videos for dares; dares are done live on the existing camera call or not at all; nothing of the call is recorded.\n- Not built: anything that asks for, transmits or keeps intimate images (\"loser sends nudes\" as a mechanic).\n\n### 4. Her iPhone readiness"},{"oldText":"- The owner copies one real film taller than 720p (1080p or more, so the main rendition can be told apart from the 720p fallback) with text subtitles (SRT sidecar or embedded text, not image subtitles) into `media/`; the app prepares it (existing prep pipeline).","newText":"- The owner copies one real film taller than 720p (1080p or more, so the main rendition can be told apart from the 720p fallback) with text subtitles (SRT sidecar or embedded text, not image subtitles) into `media/`; the app prepares it (existing prep pipeline). If no such film is at hand, a free open film is used: Blender's *Tears of Steel* or *Sintel* (CC BY, 1080p, separate SRT subtitle files in several languages), downloaded into `media/` with its subtitles."},{"oldText":"4. Film Match + nomination/duel screens, Home wall, Credits reel + reactions/snapshots (memories v1).","newText":"4. Film Match + nomination/duel screens (incl. spicy dares and a minimal Settings page with the dare list editor), Home wall, Credits reel + reactions/snapshots (memories v1)."},{"oldText":"- Also recorded (the design doc's Assignment): home upload speed (Mbps), the laptop GPU, and whether `tailscale status` shows the owner's phone direct or relay.","newText":"- Also recorded (the design doc's Assignment): home upload speed (Mbps), the laptop GPU, whether `tailscale status` shows the owner's phone direct or relay, and whether BitLocker (full-disk encryption) is on.\n- Real load: the 10-minute run is repeated twice with the camera call up between the two seats, once normal and once forced through the TURN relay; total laptop upload (film + call) is recorded against the measured Mbps. If the peak uses more than two thirds of it, the owner decides before the First Night between capping the main bitrate and the always-on box (section 5)."},{"oldText":"0. In parallel: Wave 0 real-film acceptance + Assignment results (owner), and `/design-consultation` → DESIGN.md + tokens (owner reviews in a local HTML preview). The Wave 0 subtitle gate blocks theatre work only.","newText":"0. First: the owner sets a target date for the First Night in `docs/acceptance/first-night.md` (work that does not fit before it moves after it) and asks Jinane by message for her iOS version and whether Tailscale is installed; her S1-S12 run happens at the first chance, by a video call with the `/lab` benches, not after the screens. The canonical build spec `docs/plans/v1-spec.md` is written before step 1: this plan consolidated into one current version per topic (superseded wording deleted, history stays in the Review record), grouped by Order step, each line tagged [First Night] or [after First Night]; builders and subagents implement from it only. In parallel: Wave 0 real-film acceptance + Assignment results (owner), and `/design-consultation` → DESIGN.md + tokens (owner reviews in a local HTML preview). The Wave 0 subtitle gate blocks theatre work only."},{"oldText":"2. First Night screens: Theatre, Pause, Way in, Ticket + Curtain, minimal Invite with the fast path (pre-chosen film, skip the games).","newText":"2. First Night screens: Theatre, Pause, Way in, Ticket + Curtain, minimal Invite with the fast path (pre-chosen film, skip the games), plus the minimal server metrics log (section 4, the events the success criteria need) so the First Night is measured; `npm run nights` stays in step 5 (night one is read from the raw JSONL)."},{"oldText":"3. **First Night milestone:** her iPhone checks (section 4, the entry gate), then one real full-length night with Jinane. Record the metrics and what she said in `docs/acceptance/first-night.md`; re-order steps 4-5 from what she liked.","newText":"3. **First Night milestone:** her iPhone checks (section 4, the entry gate: S1-S12 plus the First Night part of S13+), then one real full-length night with Jinane, with a documented fallback for that evening (Jellyfin SyncPlay + FaceTime, `ops/runbook.md`). Record in `docs/acceptance/first-night.md` the metrics, `askedAgain` (written by the owner for night one), what she said, whether the Tailscale step bothered her and whether it beat SyncPlay + FaceTime; re-order steps 4-5 from what she liked, ranking first what removes friction from a night (Tailscale, push, sound and camera prompts) before new features."},{"oldText":"- Cloud move (design step 7). Trigger, whichever comes first: more than one night per month lost to the laptop being unreachable (counted by the `unreachable` reports), or her phone only reaching the laptop through a relay (S9).","newText":"- Cloud move (design step 7). Trigger, whichever comes first: more than one night per month lost to the laptop being unreachable (counted by the `unreachable` reports), her phone only reaching the laptop through a relay (S9), or the First Night debrief saying the Tailscale step is a chore for her. Middle option weighed first, as soon as Wave 0's upload and direct/relay numbers are in: prep stays on the laptop, the prepared HLS and the TURN relay are served from a small always-on box."}]} -->

#### CEO baseline-edits history (run 1, applied; source SHA bebadc48…)
```text
<!-- autoplan-baseline-edits:ceo {"sourceSha256":"bebadc480d05d14f324c620a1ed18555c4af3bb192462ab784fba97c094bf1e8","replacements":[{"oldText":"### 1. Design system (once, first)","newText":"### 0. Real-film acceptance (first, in parallel with the design system)\n- The owner copies one real film taller than 720p (1080p or more, so the main rendition can be told apart from the 720p fallback) with text subtitles (SRT sidecar or embedded text, not image subtitles) into `media/`; the app prepares it (existing prep pipeline).\n- Played for 10 minutes on the owner's iPhone over 4G/5G with Wi-Fi off (stands in for her remote network) and on the PC seat, using the existing theatre bench (`/sync.html`; it moves to `/lab/` later, in Order step 2). Pass (design doc success criteria): subtitles in time (method below); main rendition for ≥ 90% of the time; ≤ 2 holds.\n- How it is measured: the bench samples `video.videoHeight` every 5 s (Safari plays HLS natively, so hls.js levels are not available on the iPhone; the main rendition is the source height, the fallback is 720p) and logs it with each hold into `data/spike-log.jsonl` (a small bench addition, not the full metrics log). Subtitles: screen-record the iPhone, pick 10 subtitle lines spread over the 10 min, and compare when each appears on screen with its cue start in the prepared `.vtt`; pass if all 10 are within 300 ms. Method, the film's source height and the numbers go to `docs/acceptance/real-film.md`.\n- Also recorded (the design doc's Assignment): home upload speed (Mbps), the laptop GPU, and whether `tailscale status` shows the owner's phone direct or relay.\n- Gate: a subtitle failure blocks theatre screen work until fixed; a quality or holds failure must be fixed before the First Night (Order step 3), without blocking the design work.\n\n### 1. Design system (once, first)"},{"oldText":"2. **Home (\"Our Cinema\"):** the wall of ticket stubs from past nights, \"Let's watch\" (invite), \"Play a game\", settings, partner presence.","newText":"2. **Home (\"Our Cinema\"):** the wall of ticket stubs from past nights with small stats (nights together = screened nights; films watched = distinct films across screened nights), \"Let's watch\" (invite), \"Play a game\", settings, partner presence."},{"oldText":"6. **Ticket + curtain:** the issued ticket as the lock screen, the curtain that opens only when both are in.","newText":"6. **Ticket + curtain:** the issued ticket as the lock screen, the curtain that opens only when both are in. Timing keeps the existing 5 s curtain (`server/night/night.ts` CURTAIN_MS = 5000, `curtainUntil`): when both are in, the server sends `openAt` = server now + 1500 ms and `curtainUntil` = openAt + 3500 ms; each phone starts the 3.5 s opening animation at `openAt` on its corrected clock (existing clock offset) and goes to the theatre at `curtainUntil` (replacing the bench's fixed 1500 ms `setTimeout` in `spike/night.js`). A phone that gets the message after `openAt` starts at once, skipped ahead to where the animation should be, so both finish together. Each page records its opening start in server time (`window.__curtainStartServerMs`) for the e2e."},{"oldText":"10. **Settings:** names, invite setup, notifications, pair code, restart cinema (owner).","newText":"10. **Settings:** names, invite setup, notifications, pair code, restart cinema (owner).\n11. **Cinema closed:** when the laptop is asleep or unreachable, the installed app shows a designed offline page instead of a Safari error: what happened and what to do; the page cannot tell the two causes apart, so it names both: \"Is Tailscale on on your phone? If it is, Anas's laptop is asleep: ask him to wake the cinema\". It keeps the times it was shown and reports them (`unreachable`) once the server answers again. `spike/sw.js` has no fetch handler today (on purpose); the new `web/sw.js` replaces it at `/sw.js` (same scope `/`, the server's `swFile` points to it), keeps its Web Push and notification-click handlers unchanged, and adds a fetch handler that only handles page navigations (`request.mode === \"navigate\"`): network-first with a 4 s timeout, falling back to the precached offline page (versioned cache, old versions deleted on activate). Everything else passes through untouched: `/films/` (HLS and subtitles), `/media/`, `/api/`, `/vendor/` and the WebSocket. The offline page retries every 10 s and reloads the app when the server answers."},{"oldText":"- Storage: `data/nights/` (JSON + JPEG/Opus files), 20 GiB disk guard shared with prep, no cloud.","newText":"- Night record: when the ticket is issued the server writes `data/nights/<id>/night.json` (film, date, both names, ticket), whatever anyone consented to; when the curtain moves to screening it adds `screenedAt`. The wall and its stats count nights with `screenedAt`.\n- Deleting \"tonight's memories\" removes snapshots and film frames (and, from v1.1, whisper clips and `us.json`), keeps the stub; \"Remove from the wall\" removes the night record too. Either action notifies the other person.\n- Storage: `data/nights/` (JSON + JPEG/Opus files), no cloud. Same free-space rule as prep (`server/prep/retention.ts` MIN_FREE_BYTES = 20 GiB free): below it, snapshot uploads are refused with a visible \"memories paused, disk full\" notice, never dropped silently.\n- v1 memories = reactions + snapshots + reel + wall. The \"Us\" track and whisper clips are v1.1 (TODOS.md); if whisper audio is ever recorded, it gets its own consent line, separate from faces."},{"oldText":"- Measure \"the delay\": time from tapping Start/Ready to both films playing, and from the curtain opening to the first frame; target ≤ 3 s on Wi-Fi, logged per night so we can see it.","newText":"- Measure \"the delay\": time from tapping Start/Ready to both films playing, and from the curtain opening to the first frame; target ≤ 3 s on Wi-Fi.\n- Per-night metrics log (new, written by the server, not the phones): `data/metrics/<nightId>.jsonl` (outside the memories folder, so no memories or wall deletion touches it), one JSON line per event with server time: `ticket`, `curtain-open` (with `openAt`), `play-requested`, `playing-both` (start delay = playing-both − play-requested; curtain-to-first-frame = first playing-both of the screening − openAt), `hold`, `away`, `return-to-face` (ms from her return to her face showing again), `reconnect`, `resync` (manual), `camera-connected`, `camera-lost`, `unreachable` (reported by the offline page after recovery), `drift` (one sample per 5 s report, ms). New instrumentation in `server/room` and `server/night`. The room learns its night: `startScreening(filmId, nightId)`, with `nightId` kept in the saved session across a restart. Screenings with no night (the `/lab/` bench) log to `data/metrics/unattached.jsonl`.\n- Owner summary `npm run nights` (a CLI on the laptop, no web page): per night, start delay, curtain-to-first-frame, holds, drift p95, away pauses and return-to-face times, manual resyncs, camera losses, reconnects, unreachable count, and `askedAgain`."},{"oldText":"- **Reactions:** ♥ 😂 😭 in the theatre. On tap, each phone that opted in snapshots its own camera at that film time and uploads it (`POST /api/reactions`). The partner sees the reaction float up live.","newText":"- **Reactions:** ♥ 😂 😭 in the theatre. On tap, each phone that opted in snapshots its own camera at that film time (JPEG, 640 px long side, quality 0.7) and uploads it (`POST /api/reactions`). The partner sees the reaction float up live. At most one snapshot per person per 10 s: faster taps still float up but take no snapshot. If only one person consented, only that person's faces are kept; the reel shows the film frame on the other side, grabbed by the server with ffmpeg from the prepared film at that film time when the reaction arrives and stored in `data/nights/<id>/frames/` (so it survives the 14-day film cleanup)."},{"oldText":"- **\"Us\" track:** a cue list per night (`data/nights/<id>/us.json`, also served as WebVTT `kind=\"metadata\"`),","newText":"- **\"Us\" track (v1.1, deferred to TODOS.md):** a cue list per night (`data/nights/<id>/us.json` is the source of truth; the WebVTT `kind=\"metadata\"` file is generated from it on request),"},{"oldText":"either can delete a night's memories (rows + files) from Credits or the wall, and the other is notified.","newText":"either can delete them from Credits or the wall (what each delete removes: see Night record below), and the other is notified."},{"oldText":"each person opts in once per night at the curtain (\"keep our faces from tonight?\");","newText":"each person opts in once per night on the ticket screen (\"keep our faces from tonight?\"), which never holds the 5 s curtain; no answer means no, and either can turn it on or off later from the theatre menu (it applies from then on);"},{"oldText":"## Order of work\n1. `/design-consultation` → DESIGN.md + tokens (owner reviews in a local HTML preview).\n2. `web/lib/` extraction of the client logic from `spike/` (no behavior change; e2e stays green).\n3. Theatre + pause screens (the core), then the night screens in order, then home/way in/settings.\n4. Memories (server `server/memories/`, then theatre reactions, curtain consent, credits, wall, Us track).\n5. Her iPhone checks + delay measurement + notifications.","newText":"## Order of work\n0. In parallel: Wave 0 real-film acceptance + Assignment results (owner), and `/design-consultation` → DESIGN.md + tokens (owner reviews in a local HTML preview). The Wave 0 subtitle gate blocks theatre work only.\n1. `web/lib/` extraction of the client logic from `spike/` (no behavior change; e2e stays green).\n2. First Night screens: Theatre, Pause, Way in, Ticket + Curtain, minimal Invite with the fast path (pre-chosen film, skip the games).\n3. **First Night milestone:** her iPhone checks (section 4, the entry gate), then one real full-length night with Jinane. Record the metrics and what she said in `docs/acceptance/first-night.md`; re-order steps 4-5 from what she liked.\n4. Film Match + nomination/duel screens, Home wall, Credits reel + reactions/snapshots (memories v1).\n5. Settings, Cinema closed, `npm run nights`.\n6. v1.1 (TODOS.md): the \"Us\" track and whisper clips."},{"oldText":"Jinane opens her home-screen app on her iPhone and has a full movie night that feels made for the two of them: invitation, choosing the film by play, the ticket and curtain, the film in sync with subtitles and both faces, pause = big faces, reactions, and a memory of the night at the end. No screen looks like a test page.","newText":"Jinane opens her home-screen app on her iPhone and has a full movie night that feels made for the two of them: invitation, choosing the film by play (or straight to a chosen film), the ticket and curtain, the film in sync with subtitles and both faces, pause = big faces, reactions, and a memory of the night at the end. No screen looks like a test page.\n\nMeasured by the design doc's success criteria: a full-length film on her iPhone over her home Wi-Fi at the main rendition ≥ 90% of the time with ≤ 2 holds and zero manual resyncs; starts/resumes within 300 ms across phones; cameras connected the whole film; after a 30 s app switch the film is paused as away and her face is back within 5 s; and **she asks for another night** (recorded on the night record as `askedAgain`, set by the owner)."},{"oldText":"Each screen goes through `/design-shotgun live` (2-5 coded variants, the owner picks one), then `/design-html` + `frontend-design`, then `/design-review`, `design:ux-copy` and `design:accessibility-review`. Screens, in night order:","newText":"Hero screens (Theatre, Pause, Ticket + Curtain, Home wall, Credits) go through `/design-shotgun live` (2-5 coded variants, the owner picks one), then `/design-html` + `frontend-design`, then `/design-review`, `design:ux-copy` and `design:accessibility-review`. The other screens are built straight from DESIGN.md with `frontend-design`, then the same `/design-review`, `design:ux-copy` and `design:accessibility-review` passes. Screens, in night order:"},{"oldText":"3. **Invite + lobby:** sending the invite (push notification), waiting for her, the doors time.","newText":"3. **Invite + lobby:** sending the invite (push notification), waiting for her, the doors time. Fast path (design doc: \"an invite can carry a pre-chosen film\"): the invite can carry a chosen film, which skips Film Match and the duel and goes straight to the ticket; the lobby also offers \"skip the games\" when both agree."},{"oldText":"The `spike/` benches stay reachable under `/lab/` for testing and diagnosis until each real screen has its e2e coverage, then the matching bench is removed.","newText":"The `spike/` benches move under `/lab/` for testing and diagnosis; each is removed once its real screen has e2e coverage, except `/lab/sync.html`, which stays permanently for device diagnosis (no Mac, no Web Inspector)."},{"oldText":"- Run the spike checks S1-S12 on her iPhone (Safari tab and home-screen app) and record pass/fail (design doc table).","newText":"- Run the spike checks S1-S12 on her iPhone (Safari tab and home-screen app) as soon as her phone is available, and record pass/fail (design doc table), her iOS version (Web Push needs ≥ 16.4 in a home-screen app) and whether `tailscale status` shows her phone direct or relay. This is the entry gate of the First Night (Order step 3). S1 and S2 already passed on the owner's iPhone (`data/spike-log.jsonl`)."},{"oldText":"- Cloud move (design step 7) after v1 works on the laptop.","newText":"- Cloud move (design step 7). Trigger, whichever comes first: more than one night per month lost to the laptop being unreachable (counted by the `unreachable` reports), or her phone only reaching the laptop through a relay (S9)."},{"oldText":"### 5. Not now","newText":"### 4b. Engineering guardrails (from the CEO review sections)\n- Reactions and memories are bound to the current night on the server: the client never sends a night id or a file name; the server checks the token (existing `accessFor`), that the sender consented, and that the night's memories were not deleted (`memoriesDeletedAt` on `night.json`; later uploads are refused).\n- Uploads: JPEG only (checked by magic bytes), at most 512 KB, else 400/413 with a visible message; night ids are server-generated and validated before any path is built (no path traversal).\n- Moving the benches to `/lab/` keeps the old paths working: `/sync.html`, `/night.html` and `/` redirect (302) to their `/lab/` or new-screen equivalents, and `ops/test-setup.sh` and the e2e specs are updated in the same change, so the installed home-screen apps and `/test-setup` keep working.\n- After extraction, the `/lab/` benches import `web/lib/` instead of keeping their own copy (one client stack).\n- Service worker kill switch: `ops/runbook.md` documents serving a `web/sw.js` that unregisters itself if a broken worker ever traps the app; network-first navigation means a healthy server always wins.\n- `ops/runbook.md` gains `npm run nights`, the \"memories paused, disk full\" notice and the cinema-closed reports.\n\n### 5. Not now"},{"oldText":"9. **Credits:** reaction reel, the ticket stub added to the wall, \"Us\" track toggle.","newText":"9. **Credits:** reaction reel, the ticket stub added to the wall (the \"Us\" track toggle comes with v1.1)."},{"oldText":"a tucked-away menu (Resync, Leave, Restart cinema for the owner, quality, subtitle offset).","newText":"a tucked-away menu (Resync, Leave, Restart cinema for the owner, quality, subtitle offset, keep-our-faces on/off)."},{"oldText":"- Unit (Vitest): memories store (consent, delete rows+files, notify), cue list building, disk guard sharing, delay metric.","newText":"- Unit (Vitest): memories store (consent, delete rows+files, notify, guards), night record, metrics events and `npm run nights` computations, disk floor."}]} -->
```

### CEO phase (autoplan, SELECTIVE EXPANSION), Step 0

**0A Premise challenge.** Real problem: Jinane must want another movie night (design doc success criterion "She asks for another movie night"). The plan attacks it directly (real screens, ritual, memories). Unverified premise: the owner's bar "really solid (quality and subtitles)" has never been exercised on a real film: `media/` holds 2 stock clips, the spike log has no S11 (subtitles) or S12 result (`data/spike-log.jsonl`: S1, S2, S4, S6, S7, S8, S10 only). Do-nothing cost: polished screens on an unproven subtitle path. Remedy accepted: Wave 0 (E1).

**0B Existing code leverage.** Server modules reused unchanged: room (`server/room/room.ts`), night (`server/night/night.ts`), prep (`server/prep/*`, subtitles extracted to WebVTT in `server/prep/plan.ts:142`), library posters (`server/library/catalogue.ts:157`), notify (`server/notify/*`), identity (`server/identity.ts`). Client logic moved, not rewritten: `spike/sync.js` (player, clock, room), `spike/call.js` (WebRTC), `spike/night.js`, `spike/notify.js`, `spike/sw.js`. New: `web/` screens, `web/lib/`, `server/memories/`, `/lab/nights`.

**0C Dream state.**
```
  CURRENT STATE                    THIS PLAN                          12-MONTH IDEAL
  test benches, 2 stock clips, --> real screens on one real film,  --> cloud server, 50 films with
  sync/call/night proven in e2e    memories + wall, her iPhone        subtitles, 100 nights on the
  on PC + owner iPhone only        checked, delay measured            wall, Us track on rewatches
```

**0D** No new approach decision was needed (reuse-first approach; a framework rewrite of the client was rejected under P4/P5: the spike modules already work and are e2e-covered).

**0E** Mode: SELECTIVE EXPANSION (autoplan override); approved decisions: none at handoff.

**0G HOLD checks.** (1) Complexity: >8 files and one new service (`server/memories/`); justified by 10 screens, mitigated by one shared `web/lib/` and one page per screen group. (2) Minimum change for the goal: Wave 0, theatre + pause, night screens, memories; whisper audio clips are deferrable without blocking (kept, sequenced last: taste T1). (3) Invariants kept: all room/night protocol contracts, e2e suite stays green at every merge.

**0G 10x check.** 10x for 2x: the night becomes a keepsake, not a session: the wall + Us track make every rewatch carry the first night. Platform potential: `web/lib/` + memories store let later games/features plug in without touching sync.

**0G Delight scan / cherry-picks (auto-decided):** see Decision Audit Trail rows 2-9.

**0I Temporal interrogation.**
```
  HOUR 1 (foundations):   Wave 0 film in media/ (owner); DESIGN.md + tokens; /lab/ move of spike pages.
  HOUR 2-3 (core logic):  web/lib extraction: shared WebSocket client, clock offset, player loader, call;
                          ambiguity: one page per screen vs one page with sections (decided: pages per
                          screen group, sharing web/lib; night screens = one page with steps like today).
  HOUR 4-5 (integration): theatre + pause screens on the real room protocol; surprise: iOS landscape
                          safe areas and the 2 video elements (film + faces) on one screen.
  HOUR 6+ (polish/tests): e2e per screen, memories consent/delete, offline page via sw.js, /lab/nights.
  Effort: human team ~3-4 weeks / CC + gstack ~2-3 days of sessions (design loops wait on the owner).
```

#### CEO decision ledger

| ID and owner | Contract and evidence | Current | Proposed | Status | Exact approval and scope |
|---|---|---|---|---|---|
| CEO-E1 (owner + app) | Owner bar "quality and subtitles"; no real film tested (`media/`, spike log) | not in plan | Wave 0 real-film acceptance, gate blocks theatre work only | approved | autoplan auto-decision P1, Wave 0 section + order step 0 |
| CEO-E2 (app) | Laptop sleeps (owner message 2026-12-02); Safari shows an error today | not in plan | Cinema closed offline page via sw.js | approved | autoplan auto-decision P1/P2, screen 11 |
| CEO-E3 | Doors time already in screen 3 | in plan | — | declined (duplicate) | P4 |
| CEO-E4 (app) | "the delay" never measured | per-night log only | `/owner/nights` owner view + server metrics log (spec review) | approved | autoplan auto-decision P1, her iPhone readiness bullet |
| CEO-E5 (app) | Home wall | stubs only | + nights/films stats | approved | autoplan auto-decision P2, screen 2 |
| CEO-E6 | Share stub image | — | save stub to Photos | deferred | TODOS.md (taste T2) |
| CEO-E7 | Camera games | design doc "later" list | — | deferred | TODOS.md, P3 |
| CEO-E8 (app) | Clock offset exists (`spike/sync.js` serverNow) | curtain opens on state change | opening at shared server time | approved | autoplan auto-decision P2, screen 6 |
| CEO-H1 (app) | Whisper clips are in the approved design | in memories | kept, sequenced last | approved (taste T1) | autoplan auto-decision P1 |
| CEO-S1 (app) | Spec review 1 findings C1-C5, K1-K3, L1-L3, F1-F2 | — | fixes in rows 12-18 of the audit trail | approved | autoplan auto-decision P1/P5 |
| CEO-S2 (app) | Spec review 2 findings C1-C3, K1-K3, L1-L3, F-note | — | fixes in audit rows 19-25 | approved | autoplan auto-decision P1/P5 |
| CEO-S3 (app) | Spec review 3 findings C1-C3, K1, L1-L3, F1 (cap reached) | — | fixes in audit rows 26-29 | approved | autoplan auto-decision P1/P5 |
| CEO-V (app) | Independent CEO voice findings 1-9 ([subagent-only], Codex not installed) | — | audit rows 30-38 | approved (T3-T6 taste, listed at the final gate) | autoplan auto-decision |
| CEO-F1 (app) | Disk rule is "keep 20 GiB free" (`server/prep/retention.ts:21`), plan said "20 GiB guard shared" | wording | refuse snapshots visibly below the free-space floor | approved | factual correction + P1 (no silent drop) |

<!-- autoplan-accepted:ceo -->
- Wave 0 real-film acceptance: one real film taller than 720p with text subtitles in `media/`, prepared by the app, played 10 min on the owner's iPhone over cellular (Wi-Fi off) and on the PC seat via `/sync.html`; source height recorded; the bench logs `video.videoHeight` every 5 s and each hold to `data/spike-log.jsonl`; subtitles checked on a screen recording, 10 lines vs their `.vtt` cue starts; pass = all 10 within 300 ms, main rendition ≥ 90% of samples, ≤ 2 holds; method and numbers in `docs/acceptance/real-film.md`; a subtitle failure blocks theatre work, a quality/holds failure must be fixed before the First Night.
- Cinema closed page: new `web/sw.js` replaces `spike/sw.js` at `/sw.js` (scope `/`, `swFile`), keeps the push and notification-click handlers (unit test that both handlers are still registered; existing notify tests stay green), and handles only navigations (`mode === "navigate"`): network-first with 4 s timeout, then the precached offline page (versioned cache); `/films/`, `/media/`, `/api/`, `/vendor/` and the WebSocket pass through untouched; offline page retries every 10 s and reloads on success. Verified by an e2e that starts its own server on its own port through a start/stop helper in `e2e/seats.ts` (the shared e2e server keeps running): register the worker, load once, stop that server, reload → offline page shown, restart → page recovers on its own; plus a unit test that non-navigation requests (e.g. `/films/x/main.m3u8`, `/api/me`) are not handled.
- Per-night metrics log `data/metrics/<nightId>.jsonl` (outside memories; never deleted by memories/wall actions) written by the server (events ticket, curtain-open with openAt, play-requested, playing-both, hold, away, reconnect, drift); `startScreening(filmId, nightId)` gives the room its night, kept in the saved session across restart; screenings without a night log to `data/metrics/unattached.jsonl`; unit tests for each event's emission, the restart case, the unattached case, and start-delay, curtain-to-first-frame and drift-p95 computation from a fixture.
- `npm run nights` owner CLI summarizes each night from `data/metrics/` (start delay, curtain-to-first-frame, holds, drift p95, away and return-to-face, manual resyncs, camera losses, reconnects, unreachable, askedAgain); unit test on a fixture. (Replaces the earlier `/owner/nights` page: CEO voice finding 9.)
- Night record `data/nights/<id>/night.json` written at ticket issue regardless of consent, `screenedAt` added when the curtain moves to screening; wall + stats count nights with `screenedAt`; verified by unit tests (ticket without screening is not counted) and the home e2e (stats visible).
- Delete semantics: "delete tonight's memories" removes snapshots, frames, clips, us.json and keeps the stub; "remove from the wall" removes the night record; neither touches `data/metrics/`; both notify the other person; unit-tested with files on disk.
- Curtain: keeps CURTAIN_MS = 5000; server sends `openAt` = now + 1500 ms and `curtainUntil` = openAt + 3500 ms; phones start the 3.5 s animation at `openAt` on corrected clocks and move to the theatre at `curtainUntil`; a late phone starts at once skipped ahead. Each page records `window.__curtainStartServerMs`; e2e with one seat's clock skewed +800 ms (init script) asserts both values are within 300 ms; unit test for openAt/curtainUntil in night.ts.
- Snapshots: JPEG 640 px long side, quality 0.7; max one per person per 10 s (extra taps float up without snapshot); one-sided consent keeps only the consenting person's faces, the reel shows the film frame on the other side (grabbed server-side with ffmpeg at reaction time into `data/nights/<id>/frames/`); unit tests for rate limit, consent filter and the frame-grab command.
- Us track: moved to v1.1 (TODOS.md) by the CEO voice decision (finding 5); not built in v1. When built, `us.json` is the source of truth and WebVTT is generated from it.
- Memories respect the prep free-space floor (20 GiB free): below it, snapshot uploads are refused with a visible "memories paused, disk full" notice; unit test with a fake disk.
- Whisper audio clips: moved to v1.1 (TODOS.md) by the CEO voice decision (finding 5); if ever built, they need their own consent line, separate from faces.
- Home wall shows nights-together (screened nights) and films-watched (distinct films across screened nights) counts; unit test for both counts.
- Consent: asked on the ticket screen, never holding the 5 s curtain; no answer means no consent; either person can switch it on/off from the theatre menu, applying from then on; unit test that snapshots before opt-in are refused.
- First Night milestone (Order step 3): after Theatre, Pause, Way in, Ticket + Curtain and minimal Invite, her iPhone checks pass (entry gate), then one real full-length night; metrics and her words recorded in `docs/acceptance/first-night.md`; later steps re-ordered from it.
- Fast path: an invite can carry a pre-chosen film (skips Film Match and duel, straight to the ticket); the lobby offers "skip the games" when both agree; e2e from invite to the film playing on both seats via the fast path.
- Goal measured by the design doc criteria; night record has `askedAgain` (set by the owner) shown in `npm run nights`.
- Metrics events also include `return-to-face`, `resync` (manual), `camera-connected`, `camera-lost`, `unreachable`; unit test per event.
- Wave 0 also records upload Mbps, laptop GPU and the owner phone's direct/relay status; a quality/holds failure must be fixed before the First Night.
- Her iPhone checks record S1-S12 results, her iOS version (≥ 16.4 for Web Push) and direct/relay status.
- Cinema closed copy names both causes (Tailscale off, laptop asleep) and reports `unreachable` times after recovery.
- Cloud move trigger: more than one night per month lost to an unreachable laptop, or her phone relay-only (S9).
- Design process: hero screens (Theatre, Pause, Ticket + Curtain, Home wall, Credits) get `/design-shotgun live`; all screens get `frontend-design`, `/design-review`, `design:ux-copy`, `design:accessibility-review`.
- `/lab/sync.html` stays permanently; other benches are removed once their real screen has e2e coverage.
- Server binds reactions/memories to the current night: token via `accessFor`, consent checked, uploads refused after `memoriesDeletedAt`; unit tests for each refusal (no consent 403, deleted 410, upload after delete in both completion orders).
- Upload limits: JPEG magic bytes, ≤ 512 KB (400/413 with visible message); night ids server-generated and validated; unit tests incl. a `../` id.
- Old bench paths `/sync.html`, `/night.html`, `/` redirect to their new homes; `ops/test-setup.sh` and e2e updated in the same change; route test for each redirect.
- `/lab/` benches import `web/lib/` after extraction (single client stack).
- Runbook: service worker kill switch, `npm run nights`, disk-full memories notice, cinema-closed reports.
- Player controls: player bar with play/pause request through the room, time bar (seek asks the room), CC button listing the film's subtitle languages + Off with size S/M/L and offset, quality button labelled from the master playlist RESOLUTION with Auto / main / 720p per phone (replaces the design block's "Auto / Data saver": 720p is the data saver), volume slider on PC and a "Film sound" toggle + "use the side buttons for volume" hint on iPhone, named apart from the mic's "Mute me" (Web Audio gain only if her phone passes S4 without distortion, else toggle + hint); seek from the bar sends `seek-request{positionS}` and the room re-prepares both phones there (during a pause it moves the paused position, stays paused and clears both ready flags); the bar's play button sends `ready` during a pause (no solo resume) and `pause` while playing; a quality switch changes that phone's source then sends `resync{reason:"quality"}` (only `reason:"manual"` counts as a manual resync in metrics; seeks are logged as `seek-request` events; seek is sent on release, not while dragging; a remembered subtitle language missing from a film falls back to Off, the saved choice is kept) (both phones re-prepare at the current second; during a pause only the source changes); "Film sound" off always wins over whisper ducking; 720p offered only when it exists and main is taller than 720p; e2e: CC switch changes the rendered cue language, quality switch keeps both phones in sync, seek from the bar moves both phones, seek during a pause stays paused, play during a pause only marks ready; unit test: seek-request in each room state. The quality picker also replaces the eng block's "Data saver 720p via native HLS" S13 item with "720p rendition via native HLS"; the iPhone volume fallback (S4 fails → toggle + hint) is added to S13+.
- Subtitle language and size are remembered per person on the server (the CC menu and Settings write the same preference); quality is remembered per device in local storage; unit test for the server preferences.
- Spicy dares (consent-first): off by default; each person writes "dares I'd like my partner to do" (`data/dares/<personId>.json`), the partner marks the ones they'd do, and editing a dare clears its mark; lists visible only to the two of them; the mode exists on a night only when both switch it on that night; after a real duel with a winner the loser draws from the winner's list among dares the loser marked OK; no draw on an empty filtered list, a tie/no winner, the fast path or skipped games, or a practice duel; any dare can be skipped with no penalty; either can switch it off anytime; the dare is a shell view between duel result and ticket, ended by the loser's `dare-done`/`dare-skip` (or the mode switched off), so it happens before the theatre and no snapshot can be taken during one; the app never captures, sends or stores photos/videos for dares; dares never appear in metrics or logs; the list editor ships in Order step 4 as a minimal Settings page (dares section only); unit tests: no draw unless both opted in tonight, filter respects the loser's OK marks, edit clears the mark, no draw in each excluded case, skip has no effect on scores, ticket issued after dare-done/dare-skip/mode off, new night state `dare` between duel and ticket with both switches and the drawn dare id saved in night.json, restart during `dare` issues the ticket, prep starts when the duel has a winner, lists readable only by their two owners.
- Protocol delta additions (run 2): `seek-request{positionS}`, player preference get/set (subtitle language, size), dares on/off per night, dare draw result, `dare-done`, `dare-skip`, dare marks; all listed in the protocol delta section.
- If no real 1080p film with text subtitles is at hand for Wave 0, Blender's Tears of Steel or Sintel (CC BY, separate SRT files) is downloaded into `media/` with its subtitles.
- Canonical spec (CEO run 2, voice F2): before Order step 1, `docs/plans/v1-spec.md` consolidates this plan into one current version per topic, superseded wording deleted (history stays in the Review record), grouped by Order step, each line tagged [First Night] or [after First Night]; check: every Constraints bullet maps to a line in it; builders and subagents implement from it only.
- Step 0 (voice F3, F8): the owner sets a First Night target date in `docs/acceptance/first-night.md`; asks Jinane by message for her iOS version and Tailscale install; her S1-S12 run at the first chance by video call with the `/lab` benches.
- Wave 0 real load (voice F4): the 10-minute run repeated with the camera call up, once forced through TURN; total upload (film + call) vs measured Mbps; peak above two thirds → owner decision (cap main bitrate or always-on box) before the First Night; BitLocker status recorded.
- First Night measurement (voice F5): the minimal server metrics log (success-criteria events) ships in Order step 2; `npm run nights` stays in step 5. S13+ is split: First Night gate = curtain → sound without a tap, camera not re-prompted, 720p rendition via native HLS, iPhone film-sound fallback; v1 gate = installed-app offline page and recovery, canvas JPEG snapshot. For night one the owner writes `askedAgain` in first-night.md.
- First Night fallback and debrief (voice F6, F11, F14): `ops/runbook.md` has a "First Night fallback" (Jellyfin SyncPlay + FaceTime); the debrief records whether the Tailscale step bothered her and whether the cinema beat that fallback; after the First Night the backlog is ranked by friction removed per night first.
- Privacy (voice F9): unit test that `.gitignore` covers `data/` (it does today, `.gitignore:3`); the consent copy says faces stay on Anas's laptop, never online; dares stay out of every log (as above).
- Cloud trigger (voice F6, F12): also fires when the debrief says the Tailscale step is a chore for her; the always-on box middle option (prepared HLS + TURN on a small always-on host, prep stays on the laptop) is weighed as soon as Wave 0's upload and direct/relay numbers are in.
<!-- /autoplan-accepted:ceo -->

**0H Spec Review Loop:** 3 launches (cap). Scores 6 → 6 → 7. Found 31, fixed 23 reviewer-confirmed, 8 applied after the last review (issues verified: 8 of 8 against the amended text). Decision: spec not re-verified after review 3 (cap); Eng phase re-reads the final plan. Document approval: A (autoplan auto-decision: both documents reflect the decisions; CEO summary at `~/.gstack/projects/watchTogether/ceo-plans/2026-12-02-v1-real-app.md`).

#### CEO dual voices

Native CEO voice: completed (Claude subagent, [subagent-only]). Codex: not installed → outside coverage unavailable.
```
CEO DUAL VOICES — CONSENSUS TABLE:
  Dimension                           Claude          Codex  Consensus
  1. Premises valid?                   partly (F1,F8)  N/A    N/A
  2. Right problem to solve?           yes             N/A    N/A
  3. Scope calibration correct?        no: too big (F4,F5) N/A N/A
  4. Alternatives sufficiently explored? no: fast path (F3) N/A N/A
  5. Competitive/market risks covered? partly: FaceTime friction N/A N/A
  6. 6-month trajectory sound?         risk: no First Night (F2) N/A N/A
Outside unavailable: all Consensus cells N/A. Single-voice critical flagged: F1 (her iPhone checks last).
```

#### Section 1: Architecture Review
```
  iPhone (her) / iPhone (owner) / PC seat                     LAPTOP (WSL2, tailnet)
  ┌────────────────────────────────────┐       HTTPS/WSS     ┌──────────────────────────────────────────┐
  │ web/ screens (way in, home, invite,│ ───────────────────▶│ server/index.ts (routes, accessFor)       │
  │  match, duel, ticket, theatre,     │                     │  ├─ room (sync)  ◀─ startScreening(film,  │
  │  pause, credits, settings, closed) │                     │  │                     nightId) [NEW arg] │
  │ web/lib (ws client, clock, player, │                     │  ├─ night (ritual) ── writes night.json   │
  │  call)  [moved from spike/*.js]    │                     │  ├─ memories [NEW] ── data/nights/<id>/   │
  │ web/sw.js [replaces spike/sw.js]   │                     │  │     (snapshots, frames via ffmpeg)     │
  │  push + notificationclick + offline│                     │  ├─ metrics [NEW] ── data/metrics/*.jsonl │
  └────────────────────────────────────┘                     │  ├─ library/prep (films, /films/)         │
        ▲  WebRTC media via coturn relay ◀──────────────────▶│  ├─ notify (Web Push)                     │
        │                                                     │  └─ /lab/ benches (import web/lib)       │
  npm run nights (CLI, reads data/metrics) ───────────────────┴──────────────────────────────────────────┘
```
Reaction upload data flow (new):
```
  tap ♥ ─▶ rate limit (1/10 s) ─▶ consented? ─no─▶ float only (no snapshot)
                                   │yes
                                   ▼
            canvas JPEG 640px ─▶ POST /api/reactions ─▶ token ok? ─no─▶ 401
                                                       consent ok? ─no─▶ 403
                                                       deleted? ─yes─▶ 410 "memories deleted"
                                                       JPEG ≤512KB? ─no─▶ 400/413 visible
                                                       disk ≥20GiB free? ─no─▶ 507 "memories paused"
                                                       ▼
                                   write file + cue ─▶ ffmpeg frame grab (if partner not consented)
  nil: no camera frame → reaction floats, no snapshot, logged. empty: 0-byte body → 400.
  error: write fails → 500 logged with night/person; client shows "couldn't keep this one".
```
Night record state machine (new):
```
  (none) ─ticket─▶ TICKETED ─curtain→screening─▶ SCREENED ─delete memories─▶ SCREENED+memoriesDeletedAt
                      │                              │
                      └─remove from wall─────────────┴──▶ REMOVED (night.json gone; metrics kept)
  Invalid: SCREENED before TICKETED (night.ts only enters screening from curtain); uploads after
  memoriesDeletedAt (refused 410); REMOVED → anything (no record to update; uploads 404).
```
Coupling: new room↔night link through `startScreening(filmId, nightId)` (justified: metrics need it). Scaling: two users; first to break is disk (snapshots + prep), guarded. SPOF: the laptop (cloud trigger defined). Security per endpoint in Section 3. Rollback: each merge reverts with `git revert -m 1` + `npm run restart` (< 5 min); `/lab/` benches stay usable meanwhile.
Findings: **A1** reactions must be bound server-side to the current night (accepted, guardrails). **A2** moving benches to `/lab/` would break installed apps and `/test-setup` that open `/sync.html` (accepted: redirects + same-change updates). Value test: `npm run nights` is consumed by the owner to decide the cloud move and to check the First Night; retires when a cloud dashboard exists.

#### Section 2: Error & Rescue Map
```
  CODEPATH                         | WHAT CAN GO WRONG               | ERROR
  ---------------------------------|---------------------------------|------------------------
  POST /api/reactions              | no/invalid token                | 401
                                   | no consent / deleted night      | 403 / 410
                                   | not JPEG / > 512 KB             | 400 / 413
                                   | disk below 20 GiB free          | 507 DiskFloor
                                   | file write fails                | 500 WriteError
  frame grab (ffmpeg)              | film already cleaned / ffmpeg fail | FrameGrabError
  night.json write (ticket/screen) | write fails                     | WriteError
  metrics append                   | write fails                     | WriteError
  web/sw.js navigation             | server unreachable / 4 s timeout| offline fallback
  npm run nights                   | malformed metrics line          | ParseError
  push subscribe (settings)        | permission denied / no PWA      | NotAllowedError
  ---------------------------------|---------------------------------|------------------------
  ERROR            | RESCUED? | RESCUE ACTION                          | USER SEES
  401/403/410      | Y        | refuse, log person+night               | "not kept" chip
  400/413          | Y        | refuse                                 | "couldn't keep this one"
  507 DiskFloor    | Y        | refuse, log, owner notice              | "memories paused, disk full"
  500 WriteError   | Y        | log with path+night, reaction floats   | "couldn't keep this one"
  FrameGrabError   | Y        | log; reel shows a plain card           | card instead of frame
  night.json fail  | Y        | log ERROR; night continues; wall misses| nothing during film; owner sees in log
  metrics fail     | Y        | log once per night, continue           | nothing (owner log)
  offline          | Y        | offline page, retry 10 s, report later | "Cinema closed" page
  ParseError       | Y        | skip line, count skipped               | CLI shows "n lines skipped"
  NotAllowedError  | Y        | settings shows state + how to fix      | "Notifications off: …"
```
No catch-alls planned; each rescue logs what was attempted, for whom and which night. 0 GAPS.

#### Section 3: Security & Threat Model
- New surface: `POST /api/reactions`, memories delete/remove routes, snapshot/frame image routes, `web/sw.js`. All go through `accessFor` (two tokens only). Threat: one partner deleting memories (by design, notified; Low/Med, mitigated by notification). Threat: path traversal via night id/file name (Med/High) → mitigated: server-generated ids, validated (guardrails). Threat: oversized/non-image upload (Med/Med) → JPEG magic bytes + 512 KB. Data: snapshots are intimate images: stored only on the laptop under `data/`, never in git (`data/` is ignored), served only to the two tokens; no new secrets or dependencies. Audit: deletes and consent changes are logged with person and night. 0 High unmitigated.

#### Section 4: Data Flow & Interaction Edge Cases
```
  INTERACTION              | EDGE CASE                              | HANDLED? | HOW
  reaction tap             | rapid taps                             | Y        | 1 snapshot/10 s, taps still float
  reaction tap             | camera off/denied                      | Y        | float only, logged
  consent toggle           | switched on mid-film                   | Y        | applies from then on
  delete memories          | both delete at once                    | Y        | idempotent (already deleted → 200)
  delete memories          | upload in flight during delete         | Y        | memoriesDeletedAt checked at write (both orders tested)
  remove from wall         | partner viewing credits                | Y        | credits shows "removed by <name>"
  invite fast path         | partner mid-Film Match                 | Y        | night state machine rejects; invite waits
  curtain                  | message after openAt                   | Y        | skip ahead
  offline page             | server back during 10 s wait           | Y        | next retry reloads
  /lab move                | installed app opens /sync.html         | Y        | redirect (A2)
```
Async ordering (upload vs delete): invariant "no snapshot exists for a night after its memories were deleted". Both orders: (a) delete first → write sees `memoriesDeletedAt` → 410; (b) write first → delete removes the file afterwards. Mechanism: the write checks the flag and writes under one synchronous section on the single Node thread (no await between check and the final rename); regression test pauses the upload before the check and between check and rename. Finding **D1** accepted (guardrails).

#### Section 5: Code Quality Review
Fits existing patterns (server modules with pure logic + tests, as `server/room`, `server/night`). Duplication risk: during migration the client logic would exist twice (`spike/*.js` and `web/lib/`) → **Q1** accepted: benches import `web/lib/`. Naming: `memories`, `metrics`, `nights` match what they do. Complexity: the reaction route has 6 checks; keep each as a named guard function. No over-engineering found after the v1.1 deferrals.

#### Section 6: Test Review
```
  NEW THING                          | TEST TYPE      | HAPPY                     | FAILURE                      | EDGE
  web/lib extraction                 | existing e2e   | suite green unchanged     | —                            | /lab benches on web/lib
  reaction upload + guards           | unit           | stored + cue              | 401/403/410/400/413/507      | rate limit, upload vs delete orders
  frame grab                         | unit (fake ff) | command + stored          | ffmpeg fail → card           | film cleaned
  night record lifecycle             | unit           | ticket → screened         | write fail logged            | ticket without screening not counted
  metrics events + npm run nights    | unit fixture   | each event, computations  | malformed line skipped       | unattached, restart
  curtain openAt                     | unit + e2e     | both within 300 ms        | late message skips ahead     | +800 ms skew seat
  fast path                          | e2e            | invite→film playing       | partner mid-match rejected   | skip the games both agree
  web/sw.js                          | unit + e2e     | offline page on stop      | recovers on restart          | push handlers still registered
  redirects from old paths           | route test     | 302 to new home           | —                            | installed manifest start_url
  consent                            | unit + e2e     | consent on → snapshot     | no answer → none             | toggle mid-film
  First Night                        | manual         | docs/acceptance/first-night.md                               |
```
Assertion check: every behavior above maps to an observable assertion (status code, file present/absent, timestamps). no_claim for the e2e set: real iPhone audio/route behavior and her network (covered only by her manual checks). Friday-2am test: whole night on real screens e2e. Hostile QA: upload after delete, `../` night id. Chaos: stop the server mid-film (offline page + rejoin). Pyramid: many unit, ~8 new e2e. Flakiness: curtain skew test is time-based (tolerance 300 ms, same host) and film loading (use `localFilm`, learning e2e-internet-film-flaky). No gaps beyond the manual First Night.

#### Section 7: Performance Review
No database. Memory: none held beyond one upload (≤ 512 KB). Slow paths: (1) frame grab ffmpeg ~0.3-1 s per reaction, rate-limited to ≤ 12/min, run with `nice` and never awaited by the reaction response; (2) snapshot upload over cellular, ≤ 512 KB; (3) `npm run nights` reads small JSONL files. Background job sizing: frame grabs are queued one at a time (like prep). No issues.

#### Section 8: Observability & Debuggability Review
The per-night metrics log + `npm run nights` is the dashboard; memories actions log one line each (person, night, action, result); offline reports land as `unreachable`. Debuggability 3 weeks later: yes, from `data/metrics/` + server log. Runbook: **O1** accepted (runbook entries). Alert: none for two users; the owner reads `npm run nights` after a night.

#### Section 9: Deployment & Rollout Review
No migrations: `data/nights/` and `data/metrics/` are created lazily. Rollout order: web/lib extraction first (no behavior change), then screens behind their own paths; old paths redirect. Risk window: an installed app with the old `/sw.js` cached → the new worker takes over on next load (same scope). Rollback: `git revert -m 1 <merge>` + `npm run restart`. Service worker rollback risk → **R1** accepted (kill switch in runbook). Post-deploy check: `/test-setup`, open both seats, play 1 min.

#### Section 10: Long-Term Trajectory Review
Debt: two client stacks during migration (Q1 removes it), v1.1 items in TODOS.md. Path dependency: PWA-specific work (`web/sw.js`, push, Add to Home Screen) would change if Capacitor plan B is ever needed; S1/S2 already passed on the owner's iPhone, her checks gate the First Night. Reversibility 4/5 (screens and memories are additive; the room/night arg change is small). Next: v1.1 Us track + whisper, then cloud move on its trigger. Platform potential: `web/lib` + memories store host later games. Retrospective: the accepted cherry-picks hold; the reversed one (whisper) was reversed for a consent reason, not size.

#### Section 11: Design & UX Review
Information architecture: Home shows partner presence and "Let's watch" first, the wall second, games third. Journey arc: anticipation (invite, doors) → play (match/duel, or fast path) → ritual (ticket, curtain) → togetherness (theatre, pause faces) → keepsake (credits, wall).
```
  FEATURE        | LOADING              | EMPTY                    | ERROR                    | SUCCESS        | PARTIAL
  Home wall      | stub skeletons       | "Your first night awaits"| "Can't reach the cinema" | stubs + stats  | some posters missing → title card
  Film Match     | deck shimmer         | "No films ready yet"     | retry                    | deck           | some posters missing
  Theatre        | "Getting ready…"     | —                        | resync/leave in menu     | playing        | partner away → pause screen
  Credits reel   | building reel        | "No faces kept tonight"  | "couldn't load memories" | reel           | one-sided consent → film frames
  Closed page    | retrying             | —                        | names both causes        | reload         | —
```
```
  way in ─▶ home ─▶ invite ─┬─ fast path ──────────────┐
                            └▶ lobby ─▶ match ─▶ duel ─┴▶ ticket (consent) ─▶ curtain ─▶ theatre ⇄ pause ─▶ credits ─▶ home (wall)
  any screen ─(server gone)─▶ cinema closed ─(back)─▶ same screen
```
AI-slop risk: low if DESIGN.md is built first from the approved sketch; checked by `/design-review` per screen. Mobile: iPhone-first, landscape theatre with safe areas. Accessibility: 44 px targets, contrast on the dark theme, VoiceOver labels on the reaction buttons and faces, reduced motion for the curtain. Recommendation: the design phase of this /autoplan run (`/plan-design-review`) reviews this in depth.

#### Reality rows
REALITY: premise-table finding unverified=2 (her iPhone S1-S12 not run; real-film subtitles never exercised) — owner bar from design doc; `data/spike-log.jsonl` has S1,S2,S4,S6,S7,S8,S10 only; `media/` holds 2 stock clips — docs/plans/v1-real-app.md:1
REALITY: already-done pass no hit: `web/`, `server/memories/`, `DESIGN.md` do not exist on main (6e88eaa); origin/main is 9 commits behind (unpushed) — server/index.ts:40
REALITY: surface-check pass routes `/join/` (server/index.ts:134), `/api/restart` (:169), `/films/` (server/library/routes.ts:36), npm scripts `restart`/`stop`/`e2e` (package.json:11-13), `/design-shotgun live` and `/qa worst-case` present in gstack 1.106.1; new names (`/api/reactions`, `npm run nights`, `/lab/`) marked as new — server/index.ts:134
REALITY: binding-decisions pass `gstack-decision-search --scope branch` returned none; design doc decisions R1-R10 honored (seek-only sync, one prep path, mic layer) — docs/plans/v1-real-app.md:13
REALITY: numbers pass 708 unit / 10 e2e [measured: qa-tester run at commit 6e88eaa]; 20 GiB free floor [measured: server/prep/retention.ts:21]; CURTAIN_MS 5000 [measured: server/night/night.ts:71]; 14-day retention [measured: server/prep/retention.ts:19]; delay target 3 s [estimated: docs/plans/v1-real-app.md:74]; upload cap 512 KB [estimated: docs/plans/v1-real-app.md:80]; snapshot 640 px [estimated: docs/plans/v1-real-app.md:62] — server/prep/retention.ts:21
REALITY: deferred-asks pass no linked issue — docs/plans/v1-real-app.md:1
REALITY: pr-count pass no `.gstack/ship-policy.json` → one PR per wave; owner pushes and merges locally with --no-ff — CLAUDE.md:3

#### NOT in scope
- Deferred (TODOS.md): stub-to-Photos (E6), camera games (E7), "Us" track (V5, v1.1), whisper audio clips (H1 reversed, v1.1).
- Rejected: doors-time proposal (E3, duplicate); `/owner/nights` web page (replaced by `npm run nights`).
- Not now: cloud move (trigger defined).

#### What already exists
Room/sync, night ritual incl. duel games, prep with subtitle extraction to WebVTT (`server/prep/plan.ts:142`), library posters (`server/library/catalogue.ts:157`), Web Push (`server/notify/*`, `spike/sw.js`), clock offset (`spike/sync.js`, `spike/night.js`), coturn relay, identity/pair code, e2e harness (`e2e/seats.ts`). The plan reuses all of them; only screens, `web/lib` (moved), `server/memories`, metrics and `web/sw.js` are new.

#### Dream state delta
After this plan: real screens, a measured First Night with her, memories v1 and the wall, night metrics. Still missing vs the 12-month ideal: the cloud server, a real library of films with subtitles, the "Us" track and whisper clips (v1.1).

#### Failure Modes Registry
```
  CODEPATH              | FAILURE MODE                 | RESCUED? | TEST? | USER SEES?               | LOGGED?
  reactions upload      | disk floor                   | Y        | Y     | memories paused          | Y
  reactions upload      | upload after delete          | Y        | Y     | not kept                 | Y
  frame grab            | ffmpeg fails                 | Y        | Y     | plain card               | Y
  night.json            | write fails                  | Y        | Y     | (owner log)              | Y
  metrics               | write fails                  | Y        | Y     | (owner log)              | Y
  web/sw.js             | server down                  | Y        | Y     | cinema closed page       | Y (unreachable)
  web/sw.js             | broken worker deployed       | Y (kill switch) | N (runbook) | stuck page until fix | N
  /lab move             | installed app old path       | Y        | Y     | redirect                 | N/A
  curtain               | late message                 | Y        | Y     | skips ahead              | Y
  her network           | relay-only (S9)              | Y (cloud trigger) | manual | lower quality      | Y
```
0 CRITICAL GAPS (the broken-worker row is rescued by the documented kill switch and is user-visible).

#### Stale diagram audit
Diagrams in touched files: `server/room/room.ts` header state comment ("silent > 4 s → auto-pause") is stale since AWAY_AFTER_MS became 10 s → fix in the web/lib extraction step (task T12).

#### CEO Completion Summary
```
  +====================================================================+
  |            MEGA PLAN REVIEW — COMPLETION SUMMARY                   |
  +====================================================================+
  | Mode selected        | SELECTIVE EXPANSION                         |
  | System Audit         | no real film tested; her iPhone unchecked;  |
  |                      | 9 commits unpushed; spike sw has no fetch   |
  | Step 0               | 8 proposals, Wave 0 added; spec loop 3 runs |
  | Section 1  (Arch)    | 2 issues found (A1, A2)                     |
  | Section 2  (Errors)  | 11 error paths mapped, 0 GAPS               |
  | Section 3  (Security)| 2 issues found, 0 High unmitigated          |
  | Section 4  (Data/UX) | 10 edge cases mapped, 0 unhandled (D1 fixed)|
  | Section 5  (Quality) | 1 issue found (Q1)                          |
  | Section 6  (Tests)   | Diagram produced, 0 gaps (First Night manual)|
  | Section 7  (Perf)    | 0 issues found                              |
  | Section 8  (Observ)  | 1 gap found (O1)                            |
  | Section 9  (Deploy)  | 1 risk flagged (R1)                         |
  | Section 10 (Future)  | Reversibility: 4/5, debt items: 2           |
  | Section 11 (Design)  | 0 issues; state map + flow produced         |
  +--------------------------------------------------------------------+
  | NOT in scope         | written (7 items)                           |
  | What already exists  | written                                     |
  | Dream state delta    | written                                     |
  | Error/rescue registry| 11 rows, 0 CRITICAL GAPS                    |
  | Failure modes        | 10 total, 0 CRITICAL GAPS                   |
  | TODOS.md updates     | 4 items                                     |
  | Scope proposals      | 8 Step-0 + 9 voice findings; 13 accepted    |
  | CEO plan             | written (~/.gstack/projects/watchTogether/ceo-plans/2026-12-02-v1-real-app.md) |
  | Outside voice        | codex: unavailable (not installed); native: completed |
  | Lake Score           | N/A (no coverage-scored questions)          |
  | Diagrams produced    | 6 (architecture, data flow, state machine, error map, test map, user flow) |
  | Stale diagrams found | 1 (room.ts away comment)                    |
  | Unresolved decisions | 0 (taste T1-T6 listed for the final gate)   |
  | Reality rows         | 7/7 rows, 2 unverified                      |
  +====================================================================+
```

#### Implementation Tasks
- [ ] **T1 (P1, human: ~1d / CC: owner-led)** — acceptance — Wave 0 real-film acceptance + Assignment results
  - Surfaced by: 0A premise, spec reviews 2-3 — Files: `docs/acceptance/real-film.md`, `spike/sync.js` (videoHeight samples) — Verify: numbers recorded, gates evaluated
- [ ] **T2 (P1, human: ~3d / CC: ~1h)** — design — `/design-consultation` → `DESIGN.md`, `web/tokens.css` — Surfaced by: plan §1 — Verify: owner approves local preview
- [ ] **T3 (P1, human: ~2d / CC: ~45min)** — web/lib — extract client logic, benches to `/lab/` importing it, old-path redirects, test-setup/e2e updated — Surfaced by: A2, Q1 — Files: `web/lib/*`, `spike/*`, `server/index.ts`, `ops/test-setup.sh`, `e2e/*` — Verify: `npm run e2e` green unchanged + redirect route tests
- [ ] **T4 (P1, human: ~1w / CC: ~3h)** — web — First Night screens (Theatre, Pause, Way in, Ticket + Curtain with openAt, minimal Invite with fast path) — Surfaced by: voice F2/F3, spec curtain fixes — Verify: e2e curtain skew, fast path, theatre controls
- [ ] **T5 (P1, human: ~1d / CC: ~1h)** — server — night record + `screenedAt` + `askedAgain`; `startScreening(filmId, nightId)` persisted — Surfaced by: spec 2 C1-C2 — Files: `server/night/night.ts`, `server/room/room.ts` — Verify: unit tests
- [ ] **T6 (P1, human: ~1d / CC: ~1h)** — server — metrics log `data/metrics/` (all events) + `npm run nights` — Surfaced by: E4, voice F6/F9 — Verify: unit fixture tests
- [ ] **T7 (P1, manual)** — milestone — her iPhone checks + First Night, `docs/acceptance/first-night.md` — Surfaced by: voice F1/F2 — Verify: doc written, re-order decided
- [ ] **T8 (P2, human: ~1w / CC: ~3h)** — web — Film Match, duel, Home wall + stats, Credits reel — Surfaced by: plan §2 — Verify: e2e whole night on real screens
- [ ] **T9 (P2, human: ~3d / CC: ~1.5h)** — server/memories — reactions, consent (ticket screen), snapshots, frame grab, delete/remove, guards, disk floor — Surfaced by: §3, A1, D1, S1 — Verify: unit refusal tests incl. upload-vs-delete orders
- [ ] **T10 (P2, human: ~1d / CC: ~45min)** — web/sw.js — takes over `/sw.js`, push kept, navigation fallback, offline copy, unreachable reports — Surfaced by: E2, spec 3 C1, voice F8 — Verify: own-server e2e + unit
- [ ] **T11 (P2, human: ~2h / CC: ~15min)** — ops — runbook: kill switch, `npm run nights`, memories notice, cloud trigger — Surfaced by: O1, R1, voice F7 — Verify: runbook read-through
- [ ] **T12 (P3, human: ~15min / CC: ~5min)** — server/room — fix stale "silent > 4 s" comment — Surfaced by: stale diagram audit — Verify: comment matches AWAY_AFTER_MS

### Design phase (autoplan), Step 0 + passes

**Step 0.** Initial design completeness 4/10: screens and flow are named, but no per-screen hierarchy, states, orientation, subtitle look or copy. A 10 for this plan: every screen with first/second/third, a state × screen matrix with copy and actions, orientation per screen, consent/ending/delete copy, subtitle and theatre layout rules, and DESIGN.md components that the shotgun runs vary only in layout. No DESIGN.md yet (the plan's step 0 creates it); calibrated against `design/our-cinema-sketch.html` (6 landscape scenes; ink #0c1317, rose #f28ea4, paper #f2e3c4) and `spike/style.css` (tungsten #f3b45c, Caprasimo + Familjen Grotesk, `.ticket-card`). Focus: all 7 dimensions (autoplan override). Mockups: designer available (`DESIGN_READY`) but not generated in this review: the plan runs `/design-consultation` then `/design-shotgun live` per hero screen with the owner's picks; generating now, before the design system, duplicates that and would block an automated review on the owner's choices (taste D-T1).

**Dual voices.** Claude design subagent: completed (23 findings: 5 critical, 10 high, 8 medium). Codex: not installed → unavailable. Factual correction: finding 5 ("cookie does not carry into the home-screen app") is already handled by the per-person manifest `start_url` = `/join/<token>` (S10 passed on the owner's iPhone, `data/spike-log.jsonl`); the guided way-in sequence is still accepted.
```
DESIGN OUTSIDE VOICES — LITMUS SCORECARD:
  Check                                    Claude            Codex  Consensus
  1. Brand unmistakable in first screen?   NOT SPEC'D        N/A    N/A
  2. One strong visual anchor?             partly (ticket, curtain) N/A N/A
  3. Scannable by headlines only?          NOT SPEC'D        N/A    N/A
  4. Each section has one job?             no: theatre overloaded N/A N/A
  5. Cards actually necessary?             yes: ticket/stub ARE the interaction N/A N/A
  6. Motion improves hierarchy?            yes: curtain (needs reduced-motion) N/A N/A
  7. Premium without decorative shadows?   NOT SPEC'D        N/A    N/A
  Hard rejections triggered:               none              N/A    N/A
```

**Pass 1 Information Architecture: 3/10 → 8/10.** Gaps: no hierarchy per screen, theatre priorities unset (finding 3), orientation unspecified (finding 2), ticket "lock screen" undefined (19). Fixed by the screen decisions below (hierarchy per screen, orientation map, theatre defaults). Remaining to 10: confirmed only once the shotgun picks exist.
```
  Way in ─▶ Home (1 partner presence + Let's watch, 2 wall, 3 Play a game/settings)
  Invite ─▶ Lobby (1 who's here + doors, 2 Film Match or fast-path film, 3 skip-games request)
  Ticket (1 the ticket, 2 your consent chip + partner's, 3 leave) ─▶ Curtain (turn phone)
  Theatre (1 film, 2 subtitles, 3 partner bubble; controls on tap) ⇄ Pause (1 both faces, 2 why + ready, 3 mic state)
  Credits (1 reel, 2 "Another night?", 3 stub to wall) ─▶ Home
```
**Pass 2 Interaction States: 2/10 → 8/10.** Missing: film-preparing wait (1), theatre/pause states (4), invite decline/timeout (6), skip agreement (7), empty wall/reel/deck (9, 11, 16), duel tie/leave (17), reaction refused (18), delete notice (10). Fixed by the state matrix below.
**Pass 3 Journey & Emotional Arc: 5/10 → 9/10.** Arc anticipation → play → ritual → together → keepsake existed (CEO Section 11); breaks fixed: a no is gentle (invite decline, consent), ending has "Another night?" (9), deletion is neutral with undo (10), first empty wall is a promise not a zero (11).
```
  STEP | USER DOES                | USER FEELS             | PLAN SPECIFIES
  1    | gets "Anas wants to watch"| wanted                | push copy with inviter's name, both directions
  2    | swipes / or sees his pick | playful / cared for    | Film Match or fast path with poster + "pick something else"
  3    | duel or skip             | competitive, light     | best of 3, graceful loser copy, skip needs both taps
  4    | ticket, consent, curtain | anticipation           | per-person consent copy; "turn your phone" curtain
  5    | watches, reacts, pauses  | together               | theatre defaults; pause = both faces, mic never forced
  6    | credits, "Another night?"| warm, wants more       | her tap records askedAgain
  7    | (5 years) the wall       | memory                 | stubs + stats, never sad when empty
```
**Pass 4 AI Slop Risk: 5/10 → 7/10.** Classifier: OPERATE (app UI) for settings/home chrome, EXPERIENCE for theatre/curtain/ticket. No hard rejection in the text. Risks: a patchwork of five separately picked shotgun winners (20), and `/design-consultation` replacing the approved sketch's identity. Fixed: DESIGN.md defines components before any shotgun, and shotgun varies layout only. Taste D-T2: the sketch's palette and fonts are the starting identity, not hard-locked (the owner wants creative, non-generic UI; the consultation may refine them, and the owner approves). Remaining: judged on real mockups.
**Pass 5 Design System Alignment: 3/10 → 7/10.** No DESIGN.md yet (by plan). Fixed: DESIGN.md must include a component list (ticket stub, face bubble, primary/quiet buttons, state banner, toast, sheet menu, chip, empty state), type scale incl. subtitle style, truncation rules, orientation per screen, motion tokens incl. reduced motion. Remaining: becomes 10 when DESIGN.md exists and screens cite its tokens.
**Pass 6 Responsive & Accessibility: 3/10 → 8/10.** Gaps: orientation (2), safe areas, reduced motion for the curtain, VoiceOver labels for faces/reactions, contrast over bright film frames, subtitle size (12, 21). Fixed below. Remaining: verified by `design:accessibility-review` on built screens.
**Pass 7 Unresolved decisions:** all 23 voice findings resolved by auto-decision below (P5 structural / taste D-T1..D-T4 listed for the final gate); none left open.

#### Design: NOT in scope
- Mockup generation during this automated review (D-T1): runs per hero screen in implementation via `/design-shotgun live`.
- Haptics (partial on iOS web): not relied on.
- Camera games, stub-to-Photos, Us track toggle UI: deferred (TODOS.md).

#### Design: What already exists
`design/our-cinema-sketch.html` (6 scenes: ticket/curtain, Film Match, duel, theatre, pause, credits), `spike/style.css` tokens (ink, tungsten, rose, Caprasimo, Familjen Grotesk, `.ticket-card`, `.bubble`, `.restarting` overlay, `[hidden]` rule), the restart overlay and per-person manifest flow. All reused as inputs; none rebuilt.

#### Design: TODOS.md updates
No new TODO proposals: every design gap found is an in-scope decision above.

#### Design Review Completion Summary
```
  +====================================================================+
  |         DESIGN PLAN REVIEW — COMPLETION SUMMARY                    |
  +====================================================================+
  | System Audit         | no DESIGN.md yet (plan step 0); UI scope 11 screens |
  | Step 0               | 4/10 initial; all 7 dimensions              |
  | Pass 1  (Info Arch)  | 3/10 → 8/10 after fixes                     |
  | Pass 2  (States)     | 2/10 → 8/10 after fixes                     |
  | Pass 3  (Journey)    | 5/10 → 9/10 after fixes                     |
  | Pass 4  (AI Slop)    | 5/10 → 7/10 after fixes                     |
  | Pass 5  (Design Sys) | 3/10 → 7/10 after fixes                     |
  | Pass 6  (Responsive) | 3/10 → 8/10 after fixes                     |
  | Pass 7  (Decisions)  | 23 resolved, 0 deferred                     |
  +--------------------------------------------------------------------+
  | NOT in scope         | written (3 items)                           |
  | What already exists  | written                                     |
  | TODOS.md updates     | 0 items proposed                            |
  | Approved Mockups     | 0 generated, 0 approved (D-T1)              |
  | Decisions made       | 14 added to plan (audit rows 43-56)         |
  | Decisions deferred   | 0                                           |
  | Overall design score | 2/10 → 7/10                                 |
  +====================================================================+
```
Passes 4 and 5 stay at 7 until DESIGN.md and the shotgun picks exist; they are verified by `/design-review` on built screens (not a deferral: the design system is plan step 0).

#### Design: Unresolved Decisions
None. Taste decisions D-T1..D-T4 are auto-decided and listed for the final gate.

#### Design: Implementation Tasks
- [ ] **D1 (P1, human: ~1d / CC: ~30min)** — DESIGN.md — components, type scale incl. subtitles, truncation rules, orientation per screen, motion + reduced motion, state × screen matrix with copy — Surfaced by: Passes 1, 2, 5, 6 — Files: `DESIGN.md`, `web/tokens.css` — Verify: owner approves local preview; `/design-review` cites tokens
- [ ] **D2 (P1, human: ~1d / CC: ~45min)** — web — film-preparing state on the ticket + curtain wait + failure — Surfaced by: voice 1 — Verify: e2e curtain waits for prep; failure shown
- [ ] **D3 (P1, human: ~2d / CC: ~1h)** — web/theatre — defaults, controls on tap, bubble corners, safe areas, upright fallback, state banners, quality Auto/Data saver, own subtitle layer + offset + size — Surfaced by: voice 2, 3, 4, 12, 13 — Verify: e2e theatre controls + states; a11y review
- [ ] **D4 (P1, human: ~1d / CC: ~45min)** — web/way-in — guided sequence with Safari/in-app detection, install detection, notifications button, camera check — Surfaced by: voice 5 — Verify: manual on iPhone + e2e for each skip state
- [ ] **D5 (P2, human: ~1d / CC: ~45min)** — server/night + web — invite both directions, decline/timeout/remind, skip agreement, fast-path "pick something else" — Surfaced by: voice 6, 7 — Verify: unit night tests + e2e
- [ ] **D6 (P2, human: ~1d / CC: ~45min)** — web/credits + memories — "Another night?" sets askedAgain, empty reels, delete confirm + 30 s undo + notice, per-person consent copy/chip/hint — Surfaced by: voice 8, 9, 10 — Verify: unit + e2e
- [ ] **D7 (P2, human: ~4h / CC: ~20min)** — web — empty wall, presence states, Film Match/duel/reaction/ticket states, closed-page copy + Text Anas, owner controls apart — Surfaced by: voice 11, 15-19, 22 — Verify: e2e + `/qa worst-case`

<!-- autoplan-accepted:design -->
- Film preparing: when the chosen film is not prepared yet, the ticket screen shows "The projectionist is threading the reel" with the prep pipeline's progress; the curtain waits for "ready"; if prep fails both see "This reel won't thread" with "pick another film" (back to the fast-path picker/Film Match). Film Match posters and the fast-path picker mark films already prepared. Unit/e2e: curtain does not open before prep ready; failure state shown.
- Orientation (DESIGN.md records it per screen; iOS cannot lock it): Way in, Home, Invite/lobby, Film Match, duel games, Ticket, Settings, Credits are designed upright; Theatre is sideways; the curtain asks "turn your phone to open the curtain" and runs in either orientation; Theatre and Pause have an upright fallback (film on top, faces below).
- Theatre defaults: visible by default = film, subtitles, partner face bubble; own face = small hideable mirror; controls (whisper, mute, reactions, menu) appear on tap and hide after 3 s; subtitles stay clear of the bubble's corner and rise when controls show; the bubble can be dragged to the four corners, position remembered per person; all within safe areas; whisper is a large thumb target on the side away from the notch.
- State × screen matrix (copy + action, both phones), in DESIGN.md and built: waiting for both ready ("Getting ready… waiting for Jinane"); hold/buffering ("The film is catching up", no action); pause (who paused + "I'm ready"); away ("Jinane stepped away, the film waits for her", her last frame or initials in her face tile); left ("Jinane left the cinema", Leave/Wait); reconnecting mid-film ("Reconnecting…" banner, auto-retry, no page change); partner camera lost/off (initials tile + "camera off"); my camera/mic denied (inline fix steps); restart in progress (existing overlay, restyled); film ended → Credits. "I'm ready" when the other has left: shows "waiting for Jinane to come back".
- Way in is a guided sequence with skip/can't states: (1) open the link in Safari (in-app browsers and Chrome on iOS detected → "open in Safari" steps), (2) Add to Home Screen steps with the Share icon drawn, installed detected via display-mode standalone, (3) the installed app opens on her per-person `start_url` (existing), "Who are you?" + pair code framed as "show your ticket at the door" only if needed, (4) enable notifications button (tap required on iOS), (5) camera/mic check with mirror preview.
- Invite: works in both directions; push copy names the inviter ("Jinane wants to watch a film with you!"); doors = "now" or a chosen time today; the inviter sees "Invite sent · waiting for Jinane" with a 30 min timeout and "remind her"; she can answer "Not tonight 🌙" which shows a gentle "Not tonight. Another time ♥" to the inviter; opening the app with no push shows the pending invite on Home.
- Fast path and skip: a fast-path invite shows the chosen film's poster and offers "pick something else" (drops into Film Match); "skip the games" shows the partner's state ("Anas wants to skip · tap to agree"), can be withdrawn, and does nothing until both tap.
- Consent copy is per person (replaces the joint wording "keep our faces from tonight?"; the theatre menu chip reads "my face on/off"): "Keep my face at tonight's reactions?" with the partner's choice shown ("Anas said yes"); a visible on/off chip in the theatre menu; after a silent no, the first reaction offers once "Faces off tonight · turn on".
- Ending: Leave mid-film ends the screening for both (the other sees "Jinane left the cinema" with Wait/Leave; leaving too goes to Credits); empty reel ("No faces kept tonight" with the stub) and zero-reaction reel designed; after the reel: "Another night?" button for either person; her or his tap sets `askedAgain` on the night record (the owner can still set it from `npm run nights`). This replaces "set by the owner" in the Goal and in the CEO block: either person's tap on Credits is the primary source. Unit test: askedAgain set from the credits action.
- Delete UX: confirmation sheet, then a 30 s undo before files are deleted; the other person gets a toast/notice "Jinane cleared tonight's memories; the ticket stays on the wall"; "Remove from the wall" needs a confirmation and updates the counts; either person may do it (as decided in CEO), and the notice says who did.
- Home: empty wall = "Your first ticket goes here" with Let's watch as the primary action; ticketed-but-unscreened nights are not shown (and not counted); partner presence shows "here now" / "in the app" / "away" with a small dot and her name.
- Subtitles are drawn by our own layer (not native ::cue): DESIGN.md sets font, size scale (S/M/L setting in Settings), line background, position rules; subtitle offset steps of 0.1 s within ±5 s, per phone.
- Quality control on every device = "Auto / Data saver": Data saver loads the 720p rendition playlist directly (works with Safari's native HLS); the theatre shows a small "Data saver" or "Lower quality (network)" label when not on main.
- Pause never re-opens a mic the person muted; Pause shows each person's mic state clearly. This refines "mics open" on the Pause screen: mics open except for a person who muted themself.
- Cinema closed copy for her (replaces the one-line "Is Tailscale on on your phone?…" wording; still names both causes): "1. Open the Tailscale app and switch it on. 2. Still closed? Anas's laptop is asleep." with a one-tap "Text Anas" (`sms:` link) and a visible "checking again in 10 s"; the disk-full memories notice has separate copy for her (no action, no blame) and for the owner (what to free).
- Film Match states: deck empty/no films ready, no match after the deck (→ nominations, as today), missing poster → title card in DESIGN.md type, long titles truncated per DESIGN.md, "Only if we cuddle" counts as yes and shows 🫶 on the match card.
- Duel states: tie → "Again!" replay, start cue at a scheduled server time (existing), loser copy "Popcorn's on you", a player leaving mid-game ends the duel with "Jinane left the game".
- Reactions: the reaction floats up on both screens from the reactor's side; rate-limited taps still animate; the saving dot sits on the reactor's own mirror; a refused upload shows a small "not kept" chip, never a modal.
- Ticket screen is full-screen: shows the ticket, both consent chips, "Leave" (backing out after issue returns both to the lobby with a notice).
- DESIGN.md before any shotgun: component list (ticket stub, face bubble, primary/quiet buttons, state banner, toast, sheet menu, chip, empty state), type scale incl. subtitles, truncation/line-wrap rules for names and titles (ticket, stub, push copy), motion tokens; shotgun runs vary layout only.
- Motion & a11y: the 3.5 s curtain has a reduced-motion crossfade with the same timing; no reliance on haptics; VoiceOver labels on face tiles ("Jinane, camera on") and reaction buttons; a scrim under controls and subtitles keeps ≥ 4.5:1 contrast over bright frames; 44 px targets.
- Owner-only controls (Restart cinema) sit apart from shared controls, behind a confirmation, and are never rendered for her.

- Design run 2 (player controls, dares, voice findings), recorded in DESIGN.md and built:
- Theatre tiers (taste, provisional until the gate; refines gate d9): Tier 0 always present = partner bubble plus a ghosted whisper thumb target and a reaction pip on the thumb edge (one hold or tap, never two); Tier 1 on tap = player bar (time, play/pause, CC, quality, Film sound); Tier 2 sheet menu = Resync, Leave, my face on/off, subtitle offset ("this phone only"), owner controls apart behind a confirmation. Controls never auto-hide while a finger is down or a sheet is open.
- Theatre gesture map: tap on empty film toggles Tier 1; tap on the bubble does nothing; long-press-drag moves the bubble (snaps to corners, ~22% of the short side; own mirror ~12%; it moves clear of the time bar when controls show); double-tap does nothing; no gestures in the bottom 20 px or at the side edges (iOS). Never native fullscreen (`webkitEnterFullscreen` drops faces, subtitles and reactions): the immersive Theatre is the installed app; in a Safari tab it is a designed degraded mode with "open from your home screen".
- Film sound vs Mute me: Film sound = speaker icon on the player bar; Mute me = mic icon beside the own mirror (same place as on Pause); off states differ in shape, not only colour; the "use the side buttons for volume" hint shows once per device. Whisper while Film sound is off: the whisperer sees a "Jinane hears you" pulse, the partner sees the whisperer's bubble glow.
- Player feedback: during a pause the play button becomes "Ready · waiting for Jinane" (never a dead play icon). Every shared room action shows attributed copy on the other phone: "Anas jumped to 1:02:13", "Jinane is changing her picture quality · one moment", "Anas moved the film to 1:02:13 · tap I'm ready"; two seeks within 1 s: last one wins and is attributed. Quality labels are one set: "Auto", the real main label (e.g. "1080p"), "720p · data saver"; the badge shows only off main: "720p · data saver" (chosen) or "720p · weak network" (Auto). A film with no subtitles: the CC sheet shows "No subtitles for this film" and Off.
- Aspect ratio: faces and controls prefer the black-bar space when there is one; subtitles sit on the picture's lower edge, or in the bottom bar when it is at least two lines tall; safe areas specified for standalone and Safari-tab heights.
- Ticket screen order ("ticket" = the full-screen waiting view until the curtain, not an iOS lock screen): 1. the ticket (film, names, seat), 2. one primary "Take your seat" (the I'm-in tap that primes sound), 3. "Keep my face at tonight's reactions?" inline toggle with the partner's answer, 4. a thin prep strip with "pick another film" as a quiet link, 5. Leave as a quiet corner action; the turn-your-phone ask lives here, beside "Take your seat"; the curtain never waits for rotation and the Theatre re-lays out on rotation with a 200 ms crossfade. Partner-waiting state: "Waiting for Jinane to take her seat".
- Long prep wait: prep starts as soon as the film is known (fast-path invite sent, Film Match match, duel winner); the ticket shows an estimate from the pipeline ("about 6 min") and offers "say hi while the reel threads" (call view) or a practice duel; the fast-path picker marks "ready now" vs "needs ~N min".
- Leaving: the leaver sees "You stepped out" with Rejoin (primary) and "End the night" (confirmation; ends it for the partner too); the partner sees "Jinane left the cinema" with Wait / Leave; Credits open for both when the second person leaves or the night is ended.
- Home order: a pending invite card sits above everything and replaces Let's watch; otherwise presence, Let's watch (primary), then the wall with stats as its caption; Settings and Play a game quiet; tapping a stub opens its credits; "delete memories" and "Remove from the wall" live in a stub sheet (long-press or ⋯); the 30 s undo also shows on the stub ("Clearing in 24 s · Undo"); 30+ stubs group by month.
- Way in step 0 (outside the app): the owner sends a designed invitation (copy in Settings → Invite setup): install Tailscale, accept the invite, switch it on, then tap your ticket. Also designed: invalid or revoked ticket link, notifications denied (Settings app path, iOS cannot re-prompt), camera/mic denied in the installed app.
- State × screen matrix extended beyond Theatre/Pause to: Invite (both invite at once, invite expired after 30 min, doors countdown lobby with a reminder push at doors time), Film Match (waiting for the partner to finish swiping, partner dropped, posters loading), Duel (partner still loading at the start cue), Dare (draw reveal, what the winner sees, "No dares marked yet" shown to both), Theatre (first frame loading, partner camera connecting, both away, disk-full notice placement), Credits (reel assembling while frames are grabbed, failed frames, deep link to a night whose memories were deleted), Home (partner offline). Mid-film loss: "Reconnecting…" escalates inside the shell after 20 s to the cinema-closed copy (same wording as the offline page).
- Copy: per-person name variables everywhere (the invite works both ways); the cinema-closed page has an owner variant ("Your laptop is asleep or Tailscale is off on this phone", no sms link). Voice rule: cinema metaphor for ceremony and success; problem states lead in plain words with the metaphor as an optional subline ("This film couldn't be prepared · the reel won't thread").
- Dares UX: own toggle per night; "Dares are on tonight" shows only when both are on; the one who is on sees "Only on if you both turn it on", never who hasn't; the dare is an intermission view (taste, provisional until the gate): dare card, both faces large as on Pause, Done and Skip with equal weight, no timer, no "chicken" copy; the winner sees the same card. A dare edit that clears a mark shows a quiet badge on the partner's dares section ("Anas changed 1 dare · look again"), never a push. Dare text max 140 characters.
- "Another night?" becomes "Book the next one ♥" (taste, provisional until the gate): opens the doors picker (tomorrow, this weekend, soon); the partner gets "Jinane wants another night ♥"; the stub gets an "encore" mark; `askedAgain`/`askedAgainBy` are recorded as a side effect.
- Details: reactions float from the reactor's own tile (mine from my mirror, the partner's from their bubble); a snapshot has no visible capture effect except the saving dot; doors picker in 15-minute steps, today only; reduced motion covers the curtain, reaction floats, Film Match swipe and duel animations; DESIGN.md gives each generic component a cinema form as a brief for /design-consultation (taste: toast = marquee strip, sheet = projection-booth panel, chip = ticket punch, empty wall = empty frame with an outline stub).
- v1-spec.md check (P1): no UI string or control appears in two versions; the pairs quality, consent wording, Leave, askedAgain, Pause mics, Restart cinema placement, subtitle size, curtain test hook are each resolved to their latest decision.
<!-- /autoplan-accepted:design -->

### DX phase (autoplan, DX POLISH)

**Product type:** self-hosted app operated from the CLI (npm scripts + `ops/*.sh`); primary type CLI Tool. No prior DX review (`NO_PRIOR_DX_REVIEWS`). No README at the repo root; docs live in `ops/runbook.md`.
```
TARGET DEVELOPER PERSONA
========================
Who:       the owner-operator (Anas): builds with Claude, runs the laptop server in WSL2 on Windows
Context:   before a movie night, after a merge, or when something breaks mid-night
Tolerance: ~2 minutes to "both phones can open the cinema"; abandons to FaceTime if longer
Expects:   one command that restarts everything and says what is wrong in plain words
Secondary: an AI agent (Claude / qa-tester) that reads errors literally and cannot ask
```
**Empathy narrative (from this session's evidence).** "I open Ubuntu and type `npm start`, but it says EADDRINUSE and I don't know what is already running. Someone told me `npm run restart`; it opens a tab and says the server is running, but also that my iPhone is offline in Tailscale, so I switch that on. Tonight I want to know if the start was slow; I have no number, only the feeling it was 'a bit late'. If my laptop sleeps, Jinane sees a Safari error and texts me. When the camera call failed for days, I only learned why because Claude read coturn's log." (Observed: EADDRINUSE message `server/index.ts:397`, restart output, Tailscale warning, coturn exhaustion; predicted: the new commands.)

**Competitive benchmark** (owner clock: laptop on → cinema answering on both phones):
| Tool | Start → result | Time + evidence | DX choice | Source |
|---|---|---|---|---|
| Our Cinema today | `npm run restart` → "server running" + checks | ~30-60 s [estimated] | one command, checks docker/coturn/Jellyfin/Tailscale | `ops/test-setup.sh`, `ops/runbook.md:36-46` |
| Jellyfin (self-hosted) | `docker compose up` → web UI | ~1 min [reported, docs] | container restart, web dashboard | jellyfin.org docs (in-distribution) |
| Plex Media Server | app/service autostart → web UI | automatic [reported] | runs as a service, no command | plex.tv docs (in-distribution) |
Limitation: peers' times are not measured on this laptop; compared on DX choice. Target (auto-decided): **Champion, < 2 min**, already met for the daily start; the gap is diagnosis (what is wrong) and night metrics, not start time.

**Magical moment:** after a night, `npm run nights` shows "start 1.8 s · 0 holds · drift p95 120 ms · she asked for another night ♥". Vehicle: the CLI in this plan (existing pattern of `npm run tickets`).

**Developer journey map**
```
STAGE        | DEVELOPER DOES                         | FRICTION POINTS                         | STATUS
1 Discover   | opens ops/runbook.md                   | no README at repo root                   | fixed (README pointer)
2 Install    | (done: ops/setup.sh)                   | none new                                 | ok
3 Hello World| npm run restart, opens both phones     | laptop sleep during the night            | fixed (restart tip + keep-awake)
4 Real usage | Wave 0 numbers, npm run nights, /lab/  | manual counting; CLI shape unspecified    | fixed (template, spikelog, CLI spec)
5 Debug      | server log, /lab/sync, sw kill switch  | silent push/frame/metrics failures; no codes | fixed (codes, logs, kill files)
6 Upgrade    | git pull + npm run restart; old URLs   | route drift between agents; SW cache      | fixed (route table, redirects, versioned SW)
```
**First-time developer confusion report**
```
Persona: owner-operator, first night on the real screens
T+0:00  npm run restart → "server running", "iPhone offline in Tailscale" → switches Tailscale on (ok)
T+0:30  sends the invite; screen says "Invite sent" → her notifications were off (CAP4, fixed)
T+5:00  film not prepared → "threading the reel" forever when ffmpeg hangs (CAP6-6, fixed: 120 s stall bound)
T+2:00h after the night: wants the delay number → npm run nights (spec'd: list, one night, --json)
T+2:05h laptop slept mid-night → she saw "cinema closed"; the unreachable report has a reason code (fixed)
```

**DX dual voices.** Claude DX subagent: completed (Overall 6/10; 1 Critical, 9 High, 10 Medium). Codex: not installed → unavailable.
```
DX DUAL VOICES — CONSENSUS TABLE:
  Dimension                           Claude     Codex  Consensus
  1. Getting started < 5 min?          yes (7/10) N/A    N/A
  2. API/CLI naming guessable?         partly (6) N/A    N/A
  3. Error messages actionable?        no (4, CAP4) N/A  N/A
  4. Docs findable & complete?         partly (6) N/A    N/A
  5. Upgrade path safe?                partly     N/A    N/A
  6. Dev environment friction-free?    mostly     N/A    N/A
Single-voice critical flagged: CAP4 invite push shown as sent (verified: server/night/night.ts:265-273 discards the notify result).
```
**ERROR PATH MATRIX (agent-ready-v1)**
```
Path                     | Class      | what | fix | recovery | code | context | trace | redaction | channel | Cap
invite push (ring)       | dependency | fail | fail| fail     | fail | fail    | N/A   | pass      | fail    | CAP4:channel → fixed
POST /api/reactions 4xx  | validation | pass | pass| fail     | fail | fail    | N/A   | pass      | partial | CAP6:recovery → fixed
npm run nights           | usage      | fail | fail| fail     | fail | N/A     | N/A   | pass      | fail    | CAP6:fix → fixed
frame grab (unexpected)  | crash      | fail | N/A | fail     | fail | fail    | fail  | pass      | silent  | CAP6:trace → fixed
```

**Passes (before → after):** 1 Getting started 7 → 8 (README pointer, keep-awake tip, acceptance template). 2 API/CLI 6 → 8 (nights CLI spec, test-hook namespace, push URL, route table). 3 Errors 4 → 8 (CAP4 + CAP6-1..9 fixed in plan). 4 Docs 6 → 8 (route table, protocol delta, runbook codes + nights example). 5 Upgrade 6 → 8 (redirects, versioned SW, kill-switch files). 6 Dev environment 7 → 8 (constants module, DATA_DIR-derived paths, e2e helpers). 7 Community: N/A for a private two-person app, 5 → 5 (no change; not a gap for this product). 8 DX measurement 6 → 9 (metrics log, `npm run nights`, `npm run spikelog`, dropped-event count).

```
+====================================================================+
|              DX PLAN REVIEW — SCORECARD                             |
+====================================================================+
| Getting Started      | 8/10   | —      | first review |
| API/CLI/SDK          | 8/10   | —      |        |
| Error Messages       | 8/10   | —      |        |
| Documentation        | 8/10   | —      |        |
| Upgrade Path         | 8/10   | —      |        |
| Dev Environment      | 8/10   | —      |        |
| Community            | 5/10   | —      | N/A for a private app |
| DX Measurement       | 9/10   | —      |        |
| TTHW                 | ~1 min [estimated] (target < 2 min) |
| Competitive Rank     | Champion (daily start)               |
| Magical Moment       | designed via npm run nights          |
| Product Type         | CLI-operated self-hosted app         |
| Mode                 | POLISH                               |
| Overall DX           | 6/10 → 8/10                          |
| Zero Friction: covered · Learn by Doing: covered (templates) · Fight Uncertainty: covered (codes) |
| Opinionated + Escape Hatches: covered (constants, overrides) · Code in Context: covered |
| Magical Moments: covered · Agents Are Users: covered (--json, exit codes, no prompts) |
+====================================================================+
```
```
DX IMPLEMENTATION CHECKLIST
[ ] Daily start < 2 min with npm run restart (keep-awake tip printed)
[ ] README.md at the root points to ops/runbook.md and the route table
[ ] npm run nights: list / <id> / --json / asked-again <id> [--unset], exit codes, no prompts
[ ] npm run spikelog computes % main rendition and holds for Wave 0
[ ] Every new error path meets the agent-ready contract (codes in runbook#reaction-errors)
[ ] Invite UI reflects the real push outcome
[ ] Route table in plan + runbook; redirects for old paths
[ ] Protocol delta section for shared/night-protocol.ts
[ ] ops/sw-kill.js + npm run sw:kill / sw:restore
[ ] Timings in one constants module; SW timeout and openAt lead tunable in data/config.json
[ ] data/metrics and data/nights derive from DATA_DIR; MEMORIES_MIN_FREE_BYTES override
```
**NOT in scope (DX):** CHANGELOG/semver (private app, git log suffices); community channels (two users); a web dashboard for metrics (CLI chosen in CEO).
**What already exists (DX):** `ops/test-setup.sh` checks, `npm run stop/restart/tickets`, the EADDRINUSE message (`server/index.ts:397`), `ops/runbook.md` everyday table, `ops/keep-awake.sh`, `e2e/seats.ts` helpers, `notify.ts` NotifyResult.
**TODOS.md (DX):** none proposed; all findings are in-scope fixes.
**Unresolved (DX):** none; taste DX-T1 (config-tunable timings) listed for the gate.

#### DX: Implementation Tasks
- [ ] **X1 (P1, human: ~4h / CC: ~20min)** — server/night + web — invite reports the real push outcome (sent/removed/failed), retry ≤ 3 — Surfaced by: CAP4 — Verify: unit (no subscription → not "sent") + e2e
- [ ] **X2 (P1, human: ~4h / CC: ~30min)** — server/memories — problem+json codes, idempotency key, server rate limit 429 — Surfaced by: CAP6-1, CAP6-2 — Verify: unit per code, duplicate upload stored once
- [ ] **X3 (P1, human: ~3h / CC: ~20min)** — server/prep + web — prep stall bound (120 s) and owner failure detail — Surfaced by: CAP6-5, CAP6-6 — Verify: unit with frozen progress
- [ ] **X4 (P1, human: ~4h / CC: ~30min)** — cli — `npm run nights` shape, exit codes, `asked-again` — Surfaced by: H2, CAP6-3 — Verify: unit fixtures for each exit path
- [ ] **X5 (P1, human: ~1h / CC: ~10min)** — docs — route table (plan + runbook) and protocol delta — Surfaced by: H1, M6 — Verify: e2e paths match the table
- [ ] **X6 (P2, human: ~4h / CC: ~30min)** — server — best-effort metrics writes + dropped count; frame-grab failure log; delete undo persisted across restart — Surfaced by: CAP6-4, CAP6-7, CAP6-8 — Verify: unit throwing writer, failing ffmpeg, restart mid-undo
- [ ] **X7 (P2, human: ~3h / CC: ~20min)** — web/sw.js — 5xx page, slow-server wait, reason codes, bounded report store — Surfaced by: CAP6-9 — Verify: own-server e2e with 500 and with delay
- [ ] **X8 (P2, human: ~3h / CC: ~20min)** — ops/docs — README pointer, acceptance template, `npm run spikelog`, `ops/sw-kill.js` + scripts, restart keep-awake tip, runbook codes + nights example — Surfaced by: M1, M4, M7, journey — Verify: commands run on the laptop
- [ ] **X9 (P3, human: ~2h / CC: ~15min)** — server/web — constants module (config overrides for SW timeout + openAt lead), DATA_DIR-derived paths, MEMORIES_MIN_FREE_BYTES, test-hook namespace behind e2e flag, push URL to new lobby, owner "back to lobby" — Surfaced by: M2, M3, M5, M8, M9, M10 — Verify: unit + existing e2e

<!-- autoplan-accepted:dx -->
- Invite push outcome (refines the design block's "Invite sent · waiting for Jinane" line, which now shows only on a delivered push): `ring()` returns/broadcasts the NotifyResult; the inviter sees "Invite sent" only when sent > 0; sent = 0 with removed > 0 → "Jinane's notifications are off, so she won't get a ping. Text her or open the app together."; failed > 0 → "Couldn't reach her phone's notifications · tap to retry" (≤ 3 retries); the pending invite still shows on her Home; unit/e2e: no subscription → never shown as sent.
- `POST /api/reactions` errors are `application/problem+json` with stable codes: REACTION_NOT_JPEG 400, REACTION_TOO_LARGE 413, REACTION_NO_CONSENT 403, MEMORIES_DELETED 410, MEMORIES_DISK_FULL 507 (body has freeBytes, floorBytes), REACTION_RATE_LIMITED 429 (Retry-After); the client maps codes to copy; codes documented at `ops/runbook.md#reaction-errors`; the 10 s snapshot limit is enforced by the server (429, never 2xx for a dropped snapshot) and mirrored by the client.
- Reaction uploads carry a client-generated reaction id; the server dedupes on (nightId, personId, reactionId); on timeout the client retries once with the same id; "not kept" only on a definitive refusal.
- Film prep: no progress for 120 s → "This reel won't thread"; "pick another film" is available the whole time the reel is threading; owner-only detail (filmId, stage, ffmpeg exit code, prep log path) and runbook `#reel-wont-thread`; unit test with a frozen progress feed.
- `npm run nights`: list all nights; `npm run nights -- <nightId>` one night; `--json` machine output; `npm run nights -- asked-again <nightId> [--unset]` non-interactive idempotent write; honours DATA_DIR; never prompts; no data → exit 0 "No nights yet: run a screening first."; malformed line → stderr file:line warning, skipped (exit 1 only with `--strict`); unknown night id → exit 1 "night <id> not found; list ids with `npm run nights`"; unwritable night.json → exit 1 with path and errno; output includes the dropped-events count; no tokens in output or night records.
- Route table (plan + `ops/runbook.md`), Wave 1 deliverable with the web/lib extraction: screen → path → owner-only → old path redirecting to it (e.g. `/` Home, `/night` lobby, `/theatre`, `/credits/<nightId>`, `/settings`, `/offline.html`, `/lab/*`); the new invite push URL targets the new lobby path.
- Protocol delta section listing every `shared/night-protocol.ts` / `shared/protocol.ts` change (openAt/curtainUntil, per-person consent, skip agree/withdraw, invite decline, prep progress/failed/stalled, memories-deleted notice, invite push outcome).
- Metrics writes are best-effort: try/catch around the append, first failure per night logged with path and errno, dropped events counted and shown in `npm run nights`; unit test: a throwing writer does not stop `startScreening` or playback.
- Frame-grab failure logs `frame-grab-failed` (nightId, filmId, film time, ffmpeg exit code, last stderr lines) and the reel shows the "no faces kept" tile for that moment; unit test for the failure branch.
- Delete undo survives restarts: `pendingDeleteAt` persisted on night.json, finished on boot when past due; files deleted first, then `memoriesDeletedAt` set (idempotent, retryable); a failed notification never undoes the delete and is shown on the other person's next Home load; unit tests for restart mid-undo and partial unlink.
- Service worker (refines the cinema-closed fallback: on the 4 s timeout the fetch keeps going instead of giving up; network errors still go straight to the closed page): a 5xx on navigation shows a "The cinema is having trouble" variant with the same retry; on the 4 s timeout the page says "The cinema is slow, still trying…" while the fetch continues and swaps in when it answers; `unreachable` reports carry a reason code (timeout | network | http-5xx), are stored in the worker's IndexedDB (last 50), sent once and cleared after a 2xx.
- Owner disk-full notice carries numbers and the command ("12.3 GB free, needs 20 GB: free space in media/ or wait for the 14-day cleanup").
- Ops/docs: README.md at the root pointing to `ops/runbook.md` and the route table; `docs/acceptance/real-film.md` template committed (source height, Mbps, GPU, direct/relay, 10 subtitle rows with delta, % main, holds, pass/fail); `npm run spikelog` computes % main rendition and holds from `data/spike-log.jsonl`; `ops/sw-kill.js` + `npm run sw:kill` / `sw:restore`; `npm run restart` prints the keep-awake tip; runbook shows an example `npm run nights` output with targets.
- Escape hatches: timings in one constants module (openAt lead, SW timeout, retry, snapshot limit, undo, invite timeout); SW timeout and openAt lead overridable in `data/config.json`; `data/metrics` and `data/nights` derive from DATA_DIR; `MEMORIES_MIN_FREE_BYTES` override defaulting to the prep floor; owner sheet menu offers "back to lobby" without a restart.
- Test hooks live under one `window.__ourCinemaTest` namespace, only when the e2e flag is set (replaces the bare `window.__curtainStartServerMs` global in the CEO block).

- DX run 2 (agent-ready errors for the new paths), in the spec, the runbook and tests:
- Service worker fallback status (CAP4, C1): navigation fallbacks answer `new Response(body, {status: 503, headers: {"X-Our-Cinema-Offline": "network|timeout|http-5xx", "Cache-Control": "no-store"}})`; the "having trouble" variant keeps the server's original 5xx status; never a 200 for a failed navigation. The SW e2e asserts the 503 and the header.
- WebSocket rejection frame (H2): every new client message (`seek-request`, preference set, `dare-done`, `dare-skip`, dare marks, consent, skip agree/withdraw, `client-playing`, `face-visible`) that the server refuses gets `{type: "rejected", for: <msgType>, code, detail}` with stable codes listed in the protocol delta (e.g. `SEEK_OUT_OF_RANGE` with the valid range, `NOT_LOSER`, `WRONG_STATE`, `UNKNOWN_LANGUAGE`, `NOT_IN_NIGHT`); the client shows a quiet chip, never waits forever; one unit test per message's rejection. Identity is never taken from a message body: `face-visible` carries no `personId` (the server uses the socket's person). Units are suffixed everywhere in new fields (`positionS`, `clientTsMs`, `openAtMs`, `curtainUntilMs`), the existing `openAt`/`curtainUntil` names are kept as aliases only if renaming breaks e2e.
- `npm run nights -- asked-again` over HTTP (H1): URL from `PORT` then `config.publicUrl` (same rule as `server/tickets.ts:17-18`), `--url` override; auth with the owner token read from `DATA_DIR/identity.json`, sent in a header, never in argv or the URL; server down → exit 3 "cinema server not running at <url>; start it with `npm run restart`, then re-run"; HTTP error → exit 1 with status and problem `code`; idempotent, safe to retry; `--by <name>` records `askedAgainBy` (default: the owner). This replaces the "unwritable night.json → exit 1 with path and errno" line for this subcommand.
- `POST /api/reactions` additions (H3, H4): `MEMORIES_DELETE_PENDING 409` (body has `pendingDeleteAt`) during the undo window, 410 only after `memoriesDeletedAt`; `REACTION_NO_NIGHT 409`; `REACTION_UNAUTHORIZED 401` as problem+json (today auth failures are bare, `server/index.ts:242`); unexpected failure → `REACTION_STORE_FAILED 500` with a short `traceId`, the stack logged under that id (today a bare 500, `server/index.ts:248`); problem `type` = the runbook anchor URL; check order: streaming size cap (413) first, then auth → current night → dedupe → pending/deleted → consent → rate limit → type 400 → disk 507.
- `POST /api/unreachable` (H5): codes `UNREACHABLE_BAD_REASON 400`, `UNREACHABLE_TOO_LARGE 413`, `UNAUTHORIZED 401` (problem+json); the worker clears its queue on 2xx or any 4xx except 429, keeps it on 5xx/network, gives up after 5 attempts.
- Config validation (H6): one precedence rule, env > `data/config.json` > `server/constants.ts`, for every override (incl. `MEMORIES_MIN_FREE_BYTES`); validated at boot; a bad value exits non-zero with key, value, allowed range, default and file path; `npm run restart` prints the effective overrides and their source.
- 5xx correlation (H7): the server sets `X-Request-Id` on every 5xx and logs the stack under it; the owner variant of "having trouble" shows the id with runbook `#cinema-having-trouble` (her variant never does); `unreachable` reports carry the id.
- Small CLIs (H8): `npm run spikelog` behaves like nights (no samples → exit 0 "No samples yet: play on /lab/sync.html first", `--json`, `--strict`, malformed line → stderr file:line); `npm run sw:kill` writes a flag under DATA_DIR, is idempotent and prints "kill switch ON: open the app once on each phone, then run `npm run sw:restore`"; `npm run restart` prints a loud banner while the flag is on.
- Frame grab failure (H9): a distinct "this frame couldn't be grabbed" tile (not the "no faces kept" tile); `npm run nights` counts `frame-grab-failed`; `npm run nights -- regrab <nightId>` retries while the prepared film still exists, else says "film cleaned up after 14 days; frame cannot be regrabbed".
- v1-spec.md check made mechanical (H10): every "replaces"/"refines" sentence deletes its superseded text in v1-spec.md; the spec step greps v1-spec.md for dead terms ("Auto / Data saver", "Data saver 720p", "/theatre", "set by the owner", "__curtainStartServerMs", "swaps in", "lock screen", "keep our faces", "unwritable night.json", "clips, us.json" as v1 delete scope, per-night `unreachable`) and fails on any hit; `unreachable` goes to `data/metrics/unreachable.jsonl` only.
- CLI polish (M1-M3): runbook uses `npm run -s nights -- --json` (npm's header breaks pipes) and the JSON has `schemaVersion`; unknown flag/subcommand → exit 2 with usage; missing DATA_DIR → exit 1 with the path (distinct from "No nights yet", exit 0); a night with dropped events shows "incomplete (N events dropped)" and `--strict` exits non-zero.
- Prep and disk (M4, M5): owner "retry prep" action and `npm run prep -- retry <filmId>`; runbook `#reel-wont-thread` gives that command; the disk-full owner notice names `du -sh media/* data/films/* | sort -h` and the prep cache path.
- Docs and tests (M7): runbook has a sample problem+json body per code, a curl for `/api/reactions`, an annotated `data/config.json` with every key and default, and a JSON example of each new protocol message; unit test: every error code has an existing runbook anchor.
- Test controls (M8, M9): the e2e flag is a server env var `OUR_CINEMA_E2E=1` (set by the e2e server, never by `npm start`), which turns on `window.__ourCinemaTest` through `/config.js`; with that flag only, `OUR_CINEMA_TIME_SCALE` shortens the long timers (30 min invite expiry, 30 min away rule, 120 s prep stall, 30 s undo) so they get e2e coverage.
- Worktree builders (M10): the runbook documents running a worktree with its own `PORT` and `DATA_DIR`, and seeding it by copying `identity.json` (and `config.json`) from the main `data/`; target: a builder reaches two seats on `/night` in under 5 minutes.
- Offline page (M11, M12): polls every 10 s for 5 minutes, then every 60 s; `ownerPhone` is never baked into the public `/offline.html`: the app stores it in the worker's IndexedDB after login and the page reads it from there (hidden when absent).
- Wave 0 aid (M13, optional): the bench logs `cuechange` time vs `cue.startTime`; the screen recording stays the pass/fail check.
<!-- /autoplan-accepted:dx -->

### Eng phase (autoplan), final gate review

**Step 0 Scope Challenge.** Complexity: > 8 new files and 2 new services (memories, metrics) → structure gate auto-decided `Original arrangement` (P2 never reduce; P5); smaller arrangements merged unrelated owners. Scope accepted as-is. Code read: `server/night/night.ts` (730 lines; prepare/prepStatus at :97-99, startScreening at :102, ids at :152), `server/room/room.ts` (pure state machine), `server/index.ts` (swFile :89, static spike serving :228, session save :387), `server/http-util.ts` (readBody → utf8 string :65), `spike/night.js` (page jump :119), `spike/sync.js` (tap unlocks sound :344), `spike/sw.js` (no fetch handler). Step 0 findings: E1 split ownership of night.json; E2 room purity; E3 client JS not typechecked (`tsconfig.json` include excludes spike/web); E4 hand-synced route table; E5 night.ts growth; E6 ffmpeg contention.

**Eng dual voices.** Claude eng subagent: completed (1 Critical, 5 High, 7 Medium, 2 Low). Codex: not installed → unavailable.
```
ENG DUAL VOICES — CONSENSUS TABLE:
  Dimension                           Claude          Codex  Consensus
  1. Architecture sound?               no: page split  N/A    N/A
  2. Test coverage sufficient?         gaps (iPhone, restart) N/A N/A
  3. Perf risks + budget/bench named?  partly (ffmpeg) N/A    N/A
  4. Security threats covered?         mostly (binary body, read route) N/A N/A
  5. Error paths handled?              mostly          N/A    N/A
  6. Deployment risk manageable?       yes (SW kill switch) N/A N/A
Single-voice critical flagged: night split into pages (verified spike/night.js:119, spike/sync.js:344).
```

#### Section 1: Architecture
```
  PHONE                                                          LAPTOP
  ┌───────────────────────────────────────────────┐   WSS        ┌───────────────────────────────────────────┐
  │ /night shell (one document, views):           │◀───────────▶│ server/index.ts  routes table (single src)│
  │  lobby→match→duel→ticket→curtain→theatre      │             │  ├─ night/ (state machine, authority on   │
  │  ⇄pause→credits; ONE ws, ONE call, ONE <video>│             │  │   the current night) + night/invite.ts, │
  │ /home /way-in /settings /offline.html         │   HTTPS     │  │   night/consent.ts (new files)          │
  │ web/lib (ws, clock, player, call) @ts-check   │────────────▶│  ├─ room/ (pure; emits events via deps)   │
  │ web/sw.js (push + navigate fallback)          │             │  ├─ nights/store.ts  ONLY writer of        │
  └───────────────────────────────────────────────┘             │  │   data/nights/<id>/night.json (atomic)  │
                                                                │  ├─ memories/ (uploads, media read, undo) │
  npm run nights ── owner-only HTTP ───────────────────────────▶│  ├─ metrics/ (async append data/metrics/) │
                                                                │  └─ prep/ + frame-grab queue (conc. 1)    │
                                                                └───────────────────────────────────────────┘
  Couplings: night → room startScreening(filmId,nightId); room → night onScreeningEnded(reason) [new];
  room/night → metrics via injected onEvent; memories → nights/store; CLI → HTTP (never the file).
```
Design-twice (new boundary `nights/store`): Shape A (chosen): one store module owns night.json with named operations (createAtTicket, markScreened, setConsent, setAskedAgain, scheduleDelete, markMemoriesDeleted, remove), atomic tmp+rename, re-read-and-patch. Shape B: each caller (night, memories, CLI) patches the JSON itself. A hides the file format and write policy behind ~7 calls; B leaks storage (red flag 2) and splits ownership (red flag 5). Red flags screened: shallow module (none), leakage (fixed by A), temporal decomposition (none), pass-through (none), split ownership (fixed: store + CLI via HTTP), two ways (one client stack via web/lib), importable internals (web/lib exports only its index), hand-synced list (route table derived from `server/routes.ts`, runbook checked by a test).
Findings: [CRITICAL] (9/10) spike/night.js:119 `if (s.state === "curtain") setTimeout(goToScreen, 1500);` + spike/sync.js:344 `film.muted = false; // the tap unlocks sound on iOS` — page-per-screen tears down ws/call/video and loses the sound unlock → one-page night shell (accepted, eng block). [HIGH] (9/10) server/index.ts:387 `const session = room.exportSession();` — night state not persisted → night.json persistence + restore (accepted). [MEDIUM] (8/10) room→night end callback missing → onScreeningEnded (accepted). E1/E2/E4 accepted.
Dispositions: all accepted (audit rows 69-74).

#### Section 2: Code quality
[HIGH] (9/10) server/http-util.ts:65 `readBody(...): Promise<string | null>` used for JPEG would corrupt bytes → readBuffer (accepted). [MEDIUM] (8/10) server/night/night.ts:152 `Math.random().toString(36).slice(2, 10)` ids → crypto ids + regex (accepted). [MEDIUM] (7/10) night.ts at 730 lines → new features in night/invite.ts, night/consent.ts (accepted, E5). [MEDIUM] (8/10) client JS untyped (tsconfig include) → web/lib `// @ts-check` with JSDoc types from shared/, `tsconfig.web.json` (allowJs, checkJs, lib dom) in `make check` (accepted, E3). Stale comment room.ts "silent > 4 s" (CEO T12). Dispositions: all accepted.

#### Section 3: Test review
Framework: Vitest (unit, `vitest.config.ts`) + Playwright (e2e, two seats). 
```
CODE PATHS                                              USER FLOWS
[+] server/nights/store.ts                              [+] One night end-to-end on real screens
  ├── createAtTicket/markScreened  [GAP] unit             ├── [GAP][→E2E] invite→match→duel→ticket→curtain→theatre→credits
  ├── atomic patch, two writers    [GAP] unit (race)      ├── [GAP][→E2E] fast path invite→film playing (< 60 s taps)
  └── restore on boot              [GAP] unit             └── [GAP][→E2E] curtain with +800 ms skew (assert offset ≈ −800)
[+] server/memories                                     [+] Memories
  ├── check order 1-8              [GAP] unit table       ├── [GAP][→E2E] react → reel shows both / one-sided frame
  ├── readBuffer 413 streaming     [GAP] unit             ├── [GAP] unit upload during pendingDelete → refused 410
  ├── dedupe retry → 2xx           [GAP] unit             ├── [GAP] unit consent off while in flight → 403 on receipt
  ├── media read route ../         [GAP] unit             └── [GAP][→E2E] delete + 30 s undo + restart mid-undo (unit)
  └── frame-grab queue/timeout     [GAP] unit (fake ff)  [+] Restart cinema
[+] server/metrics + CLI                                  ├── [GAP] unit restart mid-screening: reactions + consent + credits
  ├── each event, async append     [GAP] unit             └── [GAP] unit restart during curtain
  ├── client telemetry validation  [GAP] unit           [+] Invite
  └── nights CLI exits/--json      [GAP] unit             ├── [GAP] unit no subscription → not "sent"
[+] room onScreeningEnded(reason)  [GAP] unit per reason  └── [GAP][→E2E] decline "Not tonight"
[+] web/sw.js navigate/5xx/15 s    [GAP] unit + own-server e2e
[+] routes.ts ↔ runbook table      [GAP] unit
[+] existing: room/night/prep/notify ★★★ (708 unit, 10 e2e) — must stay green (regression)
iPhone-only (manual, her checks S13+): installed-app offline page; curtain→sound without tap; canvas JPEG
snapshot in the installed app; Data saver 720p via native HLS; camera not re-prompted.
COVERAGE: 0/27 new paths tested (plan stage)  |  QUALITY target ★★★ per path  |  GAPS: 27 (6 E2E, 0 eval)
```
REGRESSION RULE: the web/lib extraction and the one-page night shell put the existing sync/call/night behavior at risk; regression contract (accepted): the 10 existing e2e specs keep passing unchanged in meaning (rewritten only for new paths/selectors), plus unit suites untouched. Test plan artifact: `~/.gstack/projects/watchTogether/libebcnofne-feature-v1-plan-eng-review-test-plan-20261202-200000.md`. No LLM/eval scope.

#### Section 4: Performance
[MEDIUM] (8/10) frame grab ffmpeg alongside prep → queue concurrency 1, 10 s kill, seek in the segment holding t (accepted). [MEDIUM] (7/10) disk floor per upload → statfs cached 5 s (accepted). [LOW] metrics appends async, never block the 250 ms night tick / 500 ms room tick (accepted). Hot path budgets: start delay ≤ 3 s and curtain-to-first-frame ≤ 3 s, measured by `npm run nights`; drift ~3k lines per film (fine). No N+1 (no database).

#### Eng: Failure modes
```
  PATH                     | FAILURE                         | TEST | HANDLED | USER SEES
  night shell              | sound locked after curtain      | iPhone S13 | tap primes video at ticket | film plays with sound
  restart mid-screening    | night state lost                | unit | night.json restore | night continues
  night.json               | concurrent writers              | unit race | single store + HTTP CLI | nothing
  upload                   | binary corruption               | unit round-trip | readBuffer | nothing
  upload retry             | 429 on already-kept snapshot    | unit | dedupe before rate limit | "kept"
  SW, laptop asleep        | stuck on "slow"                 | e2e own server | 15 s → closed copy | Tailscale/laptop steps
  SW install               | precache 302/401                | e2e | public self-contained offline assets | offline page works
  frame grab               | ffmpeg hangs                    | unit fake | 10 s kill, card | plain card
  room end                 | night never ends                | unit per reason | onScreeningEnded | credits
```
0 critical gaps (every row has a test and handling, none silent).

#### Eng: Worktree parallelization
| Step | Modules touched | Depends on |
|---|---|---|
| A web/lib + night shell + routes | web/, spike/, server/index.ts, server/routes | — |
| B nights store + night persistence + onScreeningEnded | server/nights, server/night, server/room | — |
| C metrics + client telemetry + CLI | server/metrics, shared/, package.json | B |
| D memories (upload, read, undo, frame grab) | server/memories, server/prep | B |
| E web/sw.js + offline + unreachable | web/sw.js, server/index.ts | A |
Lanes: Lane 1: A → E (shared server/index.ts). Lane 2: B → C, then D (shared server/nights). Execution: launch Lane 1 + Lane 2; merge B before C/D; merge A before E. Conflict flags: server/index.ts (A, E, and route registration from C/D) → route registrations go through `server/routes.ts`, edited by the main agent only (per the repo's git workflow: main agent owns shared files).

#### Eng: NOT in scope
Native iOS app (Capacitor plan B); cloud move (trigger defined); Us track + whisper (v1.1); camera games, stub-to-Photos (TODOS.md); a database (JSON files per night are read and written whole).
#### Eng: What already exists
Night prep wiring (`night.ts:97-99`, ticket prepState), clock offset in both benches, room left/rejoin and away rules, `saveJsonAtomic`-style atomic writes, `accessFor`, NotifyResult, `safeJoin`, e2e two-seat harness with own-port servers. All reused.
#### Eng: TODOS.md
No new TODOs: every eng finding is in-scope work; deferred items from CEO/Design/DX are already in TODOS.md (stub-to-Photos, camera games, Us track, whisper clips).

#### Eng: Implementation Tasks
- [ ] **N1 (P1, human: ~3d / CC: ~1.5h)** — web — one-page night shell (views, one ws/call/video, ticket-tap sound priming), routes.ts single source — Surfaced by: Section 1 CRITICAL — Verify: e2e whole night + iPhone S13 sound check
- [ ] **N2 (P1, human: ~1d / CC: ~45min)** — server/nights — store module (single writer, atomic patch), night state persistence + restore, crypto ids — Surfaced by: E1, HIGH #2/#5 — Verify: unit race + restart mid-screening
- [ ] **N3 (P1, human: ~4h / CC: ~20min)** — server/http-util + memories — readBuffer streaming limit, check order 1-8, media read route — Surfaced by: HIGH #3/#4, MEDIUM #11 — Verify: unit round-trip, order table, `../`
- [ ] **N4 (P1, human: ~4h / CC: ~20min)** — server/room + night — onScreeningEnded(reason), Leave semantics, askedAgainBy — Surfaced by: MEDIUM #9/#12 — Verify: unit per reason
- [ ] **N5 (P2, human: ~4h / CC: ~30min)** — web/sw.js — poll-and-reload slow page, 15 s → closed, fetch(request), public self-contained offline assets, hash cache version, POST /api/unreachable — Surfaced by: HIGH #6 — Verify: own-server e2e (5xx, delay, down)
- [ ] **N6 (P2, human: ~4h / CC: ~30min)** — shared + metrics — client telemetry messages, offset conversion, validation; unreachable log + lost-night heuristic — Surfaced by: MEDIUM #7/#8 — Verify: unit
- [ ] **N7 (P2, human: ~3h / CC: ~20min)** — tooling — tsconfig.web.json checkJs in make check; night/invite.ts + night/consent.ts split; statfs cache; frame-grab queue — Surfaced by: E3, E5, perf — Verify: make check green
- [ ] **N8 (P2, manual)** — acceptance — iPhone checks S13+ added to her checklist — Surfaced by: test gaps — Verify: results recorded

#### Eng: Reality rows
REALITY: premise-table finding unverified=2 (her iPhone behavior for sound unlock and installed-app SW are manual S13 checks; real-film subtitles still Wave 0) — spike/sync.js:344
REALITY: already-done pass no hit: web/, server/nights, server/memories, server/metrics absent on main 6e88eaa — server/index.ts:40
REALITY: surface-check pass existing: readBody server/http-util.ts:65, swFile server/index.ts:89, startScreening server/night/night.ts:102, CURTAIN_MS server/night/night.ts:71; new routes/commands marked new — server/http-util.ts:65
REALITY: binding-decisions pass design-doc R1-R10 kept (seek-only sync, one prep path, mic layer); autoplan CEO/Design/DX blocks honored with stated replacements — server/room/room.ts:20
REALITY: numbers pass CURTAIN_MS 5000 [measured: server/night/night.ts:71]; AWAY_AFTER_MS 10000 [measured: server/room/room.ts:25]; night tick 250 ms [estimated: server/night/night.ts:1]; 15 s SW switch [estimated: docs/plans/v1-real-app.md:1] — server/night/night.ts:71
REALITY: deferred-asks pass no linked issue — docs/plans/v1-real-app.md:1
REALITY: pr-count pass no ship-policy; lanes merge locally with --no-ff, owner pushes — CLAUDE.md:3

#### Eng Completion summary
- Step 0: Scope Challenge — scope accepted as-is (structure: original arrangement)
- Reality rows: 7/7 applicable rows emitted, 2 unverified premises
- Architecture Review: 5 issues found (1 critical, 2 high)
- Code Quality Review: 4 issues found
- Test Review: diagram produced, 27 gaps identified (all planned tests)
- Performance Review: 3 issues found
- NOT in scope: written
- What already exists: written
- TODOS.md updates: 0 new items (4 carried from earlier phases)
- Failure modes: 0 critical gaps flagged
- Unresolved decisions: 0 in this review
- Outside voice: codex unavailable (not installed); native Claude subagent completed
- Parallelization: 2 lanes, 2 parallel / 3 sequential steps
- Lake Score: N/A (no coverage-scored questions)

<!-- autoplan-accepted:eng -->
- One-page night shell (replaces `/theatre` and `/credits/<nightId>` as separate pages in the DX route table): `/night` is one document with views lobby → Film Match → duel → ticket → curtain → theatre ⇄ pause → credits, owning one WebSocket, one call and one `<video>`; separate pages only for Way in, Home, Settings, `/offline.html` and `/lab/*`; the ticket "I'm in"/consent tap creates and primes the video (muted play then pause) so sound is unlocked before the curtain; `/credits/<nightId>` remains a deep link into the shell for past nights. iPhone check: curtain → film with sound, no extra tap. Regression contract: the existing 10 e2e specs keep their meaning (selectors/paths updated only).
- Night state persistence: night.json holds state, filmId, per-person consent, skip agreement; on boot, a saved session whose nightId has `screenedAt` and no end restores the night to screening; the night machine is the authority on the current night and the room's nightId is a copy; unit tests for restart mid-screening (reactions accepted, consent kept, credits reachable) and restart during the curtain.
- `server/nights/store.ts` is the only writer of night.json (named operations, atomic tmp+rename, re-read and patch per write); `npm run nights -- asked-again` writes through an owner-only HTTP endpoint, never the file (replaces a direct file write in the DX block); unit test with two racing writers; night ids from the crypto random helper, validated by `^[a-z0-9]{8,16}$`; practice duels never write night.json or metrics.
- Uploads use a new `readBuffer(req, limit)` (Buffer, 512 KB enforced while streaming, 413 early), require `Content-Type: image/jpeg`; check order: auth → current night → dedupe (existing reactionId returns the original 2xx) → deleted 410 (uploads during `pendingDeleteAt` are refused too) → consent 403 (checked on receipt) → rate limit 429 → size/type 413/400 → disk 507; unit tests: byte round-trip, order table, retry-after-timeout 2xx, upload during pending delete, consent switched off in flight.
- Media read route `GET /api/nights/<id>/media/<file>`: person auth, both segments validated (server-generated names), `safeJoin`, `Cache-Control: private, no-store`, 404 after `memoriesDeletedAt`; unit test with `../` in both segments.
- Room → night callback `onScreeningEnded(reason)` (film-ended, both-left, away-30min); Leave semantics (replaces "Leave ends the screening for both" in the design block): a person who leaves can rejoin (room left/rejoin); the partner sees "Jinane left the cinema" with Wait/Leave; the night ends and Credits open when both have left, the film ends or the 30-min away rule fires; unit test per reason.
- `askedAgain` records `askedAgainBy` and `askedAgainAt`; the success measure counts a night when `askedAgainBy` is the partner (replaces "either person's tap counts" in the design block); `npm run nights` shows who asked.
- Service worker details (replaces "swaps in when it answers" in the DX block): the "slow, still trying" page polls and reloads itself (a resolved response cannot be swapped); after 15 s with no answer it switches to the closed copy (both causes, Text Anas); `fetch(event.request)` so navigation redirects work; `/offline.html` and its assets are public in `accessFor`, self-contained (self-hosted or inline fonts, no Google Fonts) and never a token-bearing response; cache version = hash of the offline assets injected when `/sw.js` is served; reports go to `POST /api/unreachable` (auth, body cap, validated reason codes).
- Client telemetry in the protocol delta: `client-playing{clientTs}`, `face-visible{personId}`, `camera-state`, drift reports; the server converts client times with the known clock offset, validates ranges and drops events from people not in the current night.
- `unreachable` reports go to `data/metrics/unreachable.jsonl`; a lost night = ≥ 1 unreachable report followed by no ticket within 2 h; `npm run nights` prints the monthly lost-night count (feeds the cloud-move trigger).
- Frame grab: queue with concurrency 1 and a 10 s kill timeout, seek inside the segment holding t, film time computed/clamped by the server from the room anchor (0..duration), grab only when a side has no snapshot.
- Clock-skew e2e asserts the measured offset on the skewed seat is about −800 ms (so the skew really reaches the clock code).
- Minimal landing for `/` from Order step 2 (lobby shell with "Let's watch") until the Home wall exists; route test asserts it.
- `data/config.json` gains optional `ownerPhone` for the "Text Anas" `sms:` link (hidden when unset).
- Metrics appends are async (`fs.appendFile`) and never block the 250 ms night tick or the 500 ms room tick; disk floor via `statfs` cached 5 s.
- Code structure: `server/routes.ts` is the single route table (runbook table checked by a unit test); room emits metrics events through an injected `onEvent` (stays pure); new night features live in `server/night/invite.ts` and `server/night/consent.ts`; `web/lib` uses `// @ts-check` with JSDoc types from `shared/`, checked by `tsconfig.web.json` (allowJs, checkJs, lib dom) inside `make check`; client-side constants are served from `server/constants.ts` as `/config.js` (no hand-synced copy).
- Her iPhone checks add S13+: installed-app offline page and recovery; curtain → sound without a tap; canvas JPEG snapshot in the installed app; Data saver 720p via native HLS; camera not re-prompted.

- Eng run 2 (final amended plan), in v1-spec.md, code and tests:
- Conflict table (C1): v1-spec.md opens with a table topic → winning rule → removed wording, and these winners: `face-visible` has no personId (the observer reports seeing the partner); upload check order = the single order below; during the undo window uploads get `MEMORIES_DELETE_PENDING 409`, 410 only after `memoriesDeletedAt`; `askedAgain` is set by either person's "Book the next one ♥" tap (or the owner CLI with `--by`, or by the owner in first-night.md for night one), recorded with `askedAgainBy`, and the success measure counts only `askedAgainBy` = partner; quality labels = "Auto", the real main label, "720p · data saver"; Leave = rejoin model ("You stepped out" with Rejoin / End the night); `unreachable` lives only in `data/metrics/unreachable.jsonl`; client timestamps are `serverTsMs`; routes = the `/night` shell with `/credits/<nightId>` as a deep link into it, no `/theatre` page. The dead-term grep also covers `face-visible{personId`, `clientTs}`, "ends the screening for both", "Auto / Data saver", "/theatre".
- Crash-safe state (C2; today `server/index.ts:388` writes `session.json` only inside `restartServer()` and `:273` deletes it at boot): while a film is loaded the room session is checkpointed atomically (tmp+rename) every 5 s and on every state change, and is no longer deleted on load; boot reconcile: night.json says screening + session exists → resume paused at the session position; night.json says screening + no session → Pause at the last metrics position, or Credits when none; restart during `dare` → ticket; restart during the curtain → ticket view with "Take your seat" again. night.json persistence is new work (night state is in memory today). Unit tests for each reconcile case; e2e T2 below.
- Live reactions (H1): new WebSocket message `reaction{kind, reactionId}`; the server stamps night, person and film time (room anchor), broadcasts the float and keeps a reaction record; the snapshot upload goes to `POST /api/reactions/<reactionId>` and resolves its night from that record (not "current night"), so late retries after the night ends still dedupe; `REACTION_NO_NIGHT` applies only to an unknown reactionId.
- Upload check order (M1, the only version): auth (header only) → reaction record exists and belongs to this person → dedupe (original 2xx) → pending 409 / deleted 410 → consent 403 → rate limit 429 (refusals never use the 10 s window) → `Content-Type` 400 → streaming `readBuffer` cap 413 → JPEG magic bytes 400 → disk 507 → atomic write. No body byte is read before the checks that need no body. Media served with `Content-Type: image/jpeg`, `X-Content-Type-Options: nosniff`, `private, no-store`; both media path segments regex-validated as well as `safeJoin`; `data/nights` created 0700, files 0600.
- Service worker kill switch (H2): `sw:kill` serves a passthrough worker that keeps the push and notification-click handlers, has no fetch handler, and calls `skipWaiting` + `clients.claim`; full unregister is a documented last resort, with the runbook step "re-enable notifications inside the installed app" (iOS needs a tap).
- Client times (H3): the server has no client clock offset; clients send `serverTsMs` computed from their own offset, plus `offsetMs` and `rttMs` for audit; the server clamps to [receipt − 10 s, receipt] and logs each clamp; the clock-skew e2e also checks one metrics timestamp. v1-spec.md names the one clock-offset algorithm kept (`spike/spike.js:88` best-RTT sample) and the extraction removes the other.
- Order step 2 split (H4): 2a = merge into the one-page shell on the existing bench UI, the 10 e2e specs green, plus the soak test T1; 2b = the real First Night screens on that shell. Step 1 stays a no-behavior-change extraction.
- Sound unlock (H5): inside the "Take your seat" tap the shell's single `<video>` plays a short silent clip unmuted, then pauses; the element is kept and only `src` changes; the theatre always has a designed "Tap for sound" fallback, logged as a `sound-tap-needed` metrics event.
- Quality switch order (H6): send `resync{reason:"quality"}` first; switch the source when the resulting `prepare` arrives, load at `positionS` and ack (stale acks already guarded by `prepareId`); no drift reports while the source is switching.
- Frame grabs (H7): a delete cancels queued grabs for its night; the writer re-checks `pendingDeleteAt`/`memoriesDeletedAt` before the atomic rename; at most one grab per side per 10 s, queue capped at 20 with dropped grabs logged; ffmpeg reads the media playlist (`-ss t -i main.m3u8`), not a hand-picked fMP4 segment.
- Metrics writes (M2): one append queue per file (ordered, async, never blocking the ticks); `unattached.jsonl` rotated at 10 MB and its size shown by `npm run nights`.
- One owner of night state (M3): the room never resets the night; `onScreeningEnded(reason)` is the only link (the current `night.reset()` inside the room's send wrapper, `server/index.ts:284`, is removed); owner "back to lobby" is a named reason with a test; "Remove from the wall" during a live night or its Credits is refused 409.
- Dare text safety (M4): `web/lib` renders user text with `textContent` only (a grep check in `make check` fails on `innerHTML` in web/); `rejected.detail` never echoes dare text; a unit test with a fake logger asserts dare payloads never reach logs or the spike log.
- WebSocket Origin check (M5): upgrade allowed only from `publicUrl` and localhost origins; unit test.
- Fonts (M6): Caprasimo and Familjen Grotesk (OFL) self-hosted for the whole app, not only `/offline.html`; no Google Fonts requests.
- Best-effort storage (M7): the worker's IndexedDB queue and `ownerPhone` are best-effort (iOS may evict); documented in the runbook.
- Tests added: T1 soak e2e (shell with call + video + WebSocket up 20-30 min, one mid-film reconnect, no growth in listeners/timers); T2 SIGKILL during screening, curtain and dare then restart; T3 late curtain phone (message held ~2 s) skips ahead, both within 300 ms; T4 delete while a grab is queued/running, and upload with an old reactionId after the night ends; T5 two seeks within 1 s, a seek during hold, a quality switch during preparing; T6 S13+ as a short manual iPhone checklist run before any merge touching theatre, shell or service-worker code; T7 guards: `OUR_CINEMA_E2E`/`OUR_CINEMA_TIME_SCALE` ignored unless set by the e2e server, `/config.js` exposes no owner-only values, the time scale never touches room sync timing; subtitle layer unit tests (cue timing with offset, parse failure, missing language → Off).
- First Night scope stays exactly Order steps 2a-2b; every design-run item not tagged [First Night] in v1-spec.md moves after it.
<!-- /autoplan-accepted:eng -->

### CEO phase, run 2 (revision after the final gate: owner chose "add both, re-review")

**0A.** Player controls: the real need is control and trust while watching (which language, why the picture changed, how loud). Verified premises: iOS Safari ignores `volume` set from a page and Web Audio gain on media elements has been unreliable since iOS 13 (WebKit bugs 241657, 151589; Apple forum 116406), so iPhone volume = hardware buttons + a mute toggle; two renditions exist (`server/prep/ffmpeg.ts:27-28`, master playlist RESOLUTION `server/prep/playlist.ts:73`); subtitles are served per language (`server/library/routes.ts:10`). Spicy dares: the requested "loser sends nudes" mechanic is not built (it would pressure consent and make the app carry intimate images); the accepted variant is consent-first (own lists, both opt in per night, skip anytime, no capture/transmission/storage of images).
**0B.** Reuse: subtitle files and our own subtitle layer (design block), renditions + Data saver logic (design block), room seek/pause messages (`server/room/room.ts`), duel result from the night machine (`server/night/night.ts`), Settings screen. New: player bar component, dare lists store `data/dares/<personId>.json`.
**0C.** Dream state unchanged; the player bar closes the gap "feels like a real streaming app".
**0G cherry-picks (run 2):** CEO2-E9 player controls (accepted, owner request); CEO2-E10 consent-first spicy dares (accepted, owner request; "send nudes" mechanic declined by the assistant, explained to the owner before the gate answer); CEO2-E11 remember each person's subtitle language, size and quality choice across nights (accepted, S, in blast radius); CEO2-E12 AirPlay/Chromecast to a TV (deferred: outside blast radius, needs native or Remote Playback API testing on iOS).
**0I.** Hour 1: player bar spec in DESIGN.md components. Hours 2-3: quality switch on native HLS (reload rendition playlist at current time, re-ack the room); subtitle track switching on our own layer. Hours 4-5: dares lists + per-night opt-in in the night state; loser draw after a duel. Effort: human ~3 days / CC ~1.5 h.


**Spec review loop (run 2):** 3 launches (cap): 6/10 → 7/10 → 8/10; 25 issues found, 22 confirmed fixed by a later pass, the last 3 fixed inline (audit rows 82-86).

#### CEO dual voices (run 2)
Native CEO voice on snapshot `a0464c02…5b9b` (input hash confirmed). Codex not installed: outside voice unavailable ("Outside voice unavailable: codex CLI not found. Fix: install codex. OUTSIDE_VOICE_UNAVAILABLE"), tag `[subagent-only]`.

| # | Native finding | Severity | Decision | Principle |
|---|---|---|---|---|
| F1 | v1 = one great First Night; tag every line on/off its path | HIGH | Accepted via the canonical spec's [First Night] / [after First Night] tags | P1, P5 |
| F2 | Plan is an append-log of "replaces X"; builders will implement superseded lines | CRITICAL | Accepted: `docs/plans/v1-spec.md` canonical spec before Order step 1, builders use it only | P5 |
| F3 | Her iPhone is the long pole with no date | CRITICAL | Partly accepted: her iOS version and Tailscale by message in step 0, S1-S12 at first chance by video call; stays the First Night entry gate (gate d1: her phone is not available now) | P6 |
| F4 | Wave 0 skips film + cameras together over the upload | HIGH | Accepted: run with the call up, once via TURN, upload vs Mbps, 2/3 threshold → owner decision | P1 |
| F5 | First Night gate depends on later steps (metrics, S13 items, askedAgain) | HIGH | Accepted: minimal metrics log in step 2, S13+ split, owner writes askedAgain for night one | P5 |
| F6 | Tailscale every night is assumed acceptable | MEDIUM | Accepted: debrief question + cloud trigger | P1 |
| F7 | Dares are an untested premise | MEDIUM | Kept (owner request); step 4 is already re-ordered from her feedback and no protocol change happens before step 4 | taste, owner request |
| F8 | First Night date missing | HIGH | Accepted: owner sets the date in step 0 | P6 |
| F9 | Intimate data on a laptop | MEDIUM | Accepted: gitignore test, BitLocker recorded, consent copy says faces stay on the laptop | P1 |
| F10 | Full design pass on every screen doubles cycle time | MEDIUM | Declined: the owner asked for the design skills on every screen (memory "UI must be creative, use UI skills"); gate d3 already limits shotgun to hero screens | taste, owner preference |
| F11 | SyncPlay + FaceTime baseline unnamed | MEDIUM | Accepted: documented First Night fallback + debrief benchmark | P3 |
| F12 | Always-on box middle option | MEDIUM | Accepted: weighed after Wave 0 numbers | P1 |
| F13 | Design consultation before any user signal | MEDIUM | Declined: owner preference for a designed, non-generic UI; the sketch stays the starting identity (gate d7) | taste, owner preference |
| F14 | Friction is the competitor | HIGH | Accepted: post-First-Night backlog ranked by friction removed | P1 |

```
CEO DUAL VOICES — CONSENSUS TABLE (run 2):
  Dimension                            Claude  Codex  Consensus
  1. Premises valid?                    partly  —      N/A
  2. Right problem to solve?            yes     —      N/A
  3. Scope calibration correct?         no      —      N/A
  4. Alternatives sufficiently explored? no     —      N/A
  5. Competitive/market risks covered?  partly  —      N/A
  6. 6-month trajectory sound?          at risk —      N/A
Outside voice unavailable: Consensus N/A. Single-voice criticals: F2, F3 (both acted on).
```

#### Sections 1-11 (run 2, delta: player controls, spicy dares, voice findings)
- **1. Architecture:** two new protocol messages groups (`seek-request`, dares) and one new night state `dare` between `duel` and `ticket` (`shared/night-protocol.ts:13`). Quality switch reuses `resync` (`server/room/room.ts:260`), so no new sync path. Dares store `data/dares/<personId>.json` is a new store with one writer. Decided: all in the plan (audit 82-86).
- **2. Error & Rescue:** new rows below (registry delta). Seek during a pause would have been ignored today (`room.ts:260` only re-prepares when playing/hold/preparing): fixed by the pause rule.
- **3. Security & threat model:** dare lists are intimate text: visible only to the two people, never in logs/metrics, access-checked by person token; `data/` is gitignored (`.gitignore:3`), BitLocker recorded. No new upload surface (dares carry no images).
- **4. Data flow & edge cases:** covered by spec reviews: empty filtered list, tie/no-winner (`shared/night-protocol.ts:53`, `"no-winner"` :64), fast path, practice duel, edit clears mark, restart during `dare`, missing subtitle language, 720p not yet encoded.
- **5. Code quality:** the player bar lives in `web/lib/` beside the existing player loader; no duplicate player. Nothing else flagged.
- **6. Tests:** unit tests listed per rule (seek-request per room state, preferences, dare draw cases, restart in dare); e2e: CC switch, quality switch in sync, seek moves both, seek in pause stays paused, play in pause only marks ready.
- **7. Performance:** a quality switch costs both phones a 1-3 s re-prepare (accepted, rare action). Wave 0 now measures film + call upload together (F4).
- **8. Observability:** `resync{reason}` split so quality switches never count as manual resyncs; `seek-request` logged as its own event; dares never logged.
- **9. Deployment & rollout:** unchanged; dares ship behind a per-night double opt-in, off by default.
- **10. Long-term trajectory:** the canonical spec stops plan drift for builders (F2); cloud trigger now includes her friction and an always-on middle option (F6, F12).
- **11. Design & UX:** new components for DESIGN.md: player bar, CC sheet, quality sheet, Film sound toggle, dare card (draw / Done / Skip), dare list editor with "I'd do this" marks. Copy: "Film sound" vs "Mute me", "No dares marked yet". Design phase rerun covers them.

**Error & Rescue Registry (delta):**
| Failure | User sees | Rescue |
|---|---|---|
| Seek requested during a pause | position moves, still paused, both "I'm ready" | room clears both ready flags |
| Quality switch on one phone | "Getting ready" 1-3 s on both | `resync{reason:"quality"}` |
| 720p not yet encoded / main ≤ 720p | no 720p choice | picker hides it |
| Remembered subtitle language missing | subtitles Off for that film | saved choice kept |
| Server restart during a dare | ticket issued | dare counted as skipped |
| No dare marked OK | "No dares marked yet" | straight to the ticket |

**Failure Modes Registry (delta):** stale dare consent after an edit (mark cleared on edit); quality switches counted as failures (reason split); the First Night unmeasured (metrics log moved to step 2); film + call saturating the home upload (Wave 0 load run); builders implementing superseded lines (canonical spec).

**NOT in scope (run 2):** AirPlay/Chromecast to a TV (TODOS.md); any image capture or sending for dares ("loser sends nudes" not built); a per-phone catch-up path for quality switches (resync instead); Web Audio volume on iPhone unless S4 passes cleanly.

**What already exists (run 2):** renditions main ≤ 1080 and 720p (`server/prep/ffmpeg.ts:27-28`), RESOLUTION in the master (`server/prep/playlist.ts:73`), subtitles per language (`server/library/routes.ts:10`), `ready`/`resync` in the room (`server/room/room.ts:244`, `:260`), duel winner (`shared/night-protocol.ts:53`), Jellyfin (SyncPlay fallback) in `ops/compose.yaml`.

**Dream state delta:** the player now matches a real streaming app (CC, quality, volume) and the night can carry a playful, consent-first consequence; the gap left is the cloud/always-on host and TV casting.

**CEO Completion Summary (run 2):** mode SELECTIVE EXPANSION; spec review 3 passes (8/10); native voice 14 findings: 10 accepted, 1 partly (F3), 1 kept as owner request (F7), 2 declined for owner preference (F10, F13); outside voice unavailable; new obligations appended to the CEO block; audit rows 76-96.

#### Reality rows (run 2)
REALITY: premise-table finding unverified=2 (iPhone volume via Web Audio depends on S4 on her phone; her iOS version unknown until asked in step 0) — docs/plans/v1-real-app.md:1
REALITY: already-done pass no hit: no player bar, `seek-request`, `data/dares/` or `dare` night state on main 6e88eaa — shared/night-protocol.ts:13
REALITY: surface-check pass existing: renditions `server/prep/ffmpeg.ts:27`, RESOLUTION `server/prep/playlist.ts:73`, subs route `server/library/routes.ts:10`, room `resync` `server/room/room.ts:260`, `ready` `server/room/room.ts:244`, duel `winner` `shared/night-protocol.ts:53`; new names (`seek-request`, `dare-done`, `dare-skip`, `docs/plans/v1-spec.md`) marked as new — server/room/room.ts:260
REALITY: binding-decisions pass gate decisions d1 (her checks = First Night gate), d3 (shotgun on hero screens), d7 (sketch = starting identity) kept; design doc R1-R10 kept — .gstack/tmp/autoplan/gate.json:1
REALITY: numbers pass MAIN_MAX_HEIGHT 1080 [measured: server/prep/ffmpeg.ts:27]; LOW_MAX_HEIGHT 720 [measured: server/prep/ffmpeg.ts:28]; HOLD below 2 s buffered [measured: server/room/room.ts:9]; quality re-prepare 1-3 s [estimated: docs/plans/v1-real-app.md:1]; upload threshold two thirds [estimated: docs/plans/v1-real-app.md:1] — server/prep/ffmpeg.ts:27
REALITY: deferred-asks pass no linked issue — docs/plans/v1-real-app.md:1
REALITY: pr-count pass no ship-policy; one PR per wave, owner pushes and merges locally with --no-ff — CLAUDE.md:3


#### Implementation Tasks (CEO run 2; replaces the run-1 list, T1-T12 carried and updated)
- [ ] **T1 (P1, human: ~1d / CC: owner-led)** — acceptance — Wave 0 real-film acceptance + Assignment results, plus the load run with the camera call (once via TURN), upload vs Mbps, BitLocker status
  - Surfaced by: 0A premise; run 2 voice F4/F9
  - Files: docs/acceptance/real-film.md, spike/sync.js
- [ ] **T2 (P1, human: ~3d / CC: ~1h)** — design — /design-consultation -> DESIGN.md + web/tokens.css (incl. player bar, CC/quality sheets, Film sound toggle, dare card and list editor)
  - Surfaced by: plan section 1; run 2 Section 11
  - Files: DESIGN.md, web/tokens.css
- [ ] **T3 (P1, human: ~2d / CC: ~45min)** — web/lib — Extract client logic; benches to /lab/ importing it; old-path redirects; test-setup and e2e updated
  - Surfaced by: Section 1 A2, Section 5 Q1
  - Files: web/lib, spike, server/index.ts, ops/test-setup.sh, e2e
- [ ] **T4 (P1, human: ~1w / CC: ~3h)** — web — First Night screens: Theatre with the player bar (CC, quality, volume/Film sound, time bar), Pause, Way in, Ticket + Curtain (openAt), minimal Invite with fast path
  - Surfaced by: CEO voice F2/F3; run 2 E9
  - Files: web
- [ ] **T5 (P1, human: ~1d / CC: ~1h)** — server — Night record + screenedAt + askedAgain; startScreening(filmId, nightId) persisted
  - Surfaced by: spec review 2 C1-C2
  - Files: server/night/night.ts, server/room/room.ts
- [ ] **T6 (P1, human: ~1d / CC: ~1h)** — server — Minimal per-night metrics log in data/metrics in Order step 2 (success-criteria events, resync reason, seek-request); npm run nights in step 5
  - Surfaced by: E4; run 2 voice F5; spec review 3
  - Files: server/room, server/night, package.json
- [ ] **T7 (P1, human: manual / CC: manual)** — milestone — Her iPhone checks (S1-S12 + First Night part of S13+) + First Night, docs/acceptance/first-night.md with askedAgain, Tailscale friction and the fallback comparison
  - Surfaced by: CEO voice F1/F2; run 2 voice F5/F6/F11
  - Files: docs/acceptance/first-night.md
- [ ] **T8 (P2, human: ~1w / CC: ~3h)** — web — Film Match, duel, Home wall + stats, Credits reel
  - Surfaced by: plan section 2
  - Files: web
- [ ] **T9 (P2, human: ~3d / CC: ~1.5h)** — server/memories — Reactions, consent on ticket screen, snapshots, frame grab, delete/remove, guards, disk floor
  - Surfaced by: section 3; A1; D1; Section 3 upload limits
  - Files: server/memories
- [ ] **T10 (P2, human: ~1d / CC: ~45min)** — web/sw.js — Take over /sw.js keeping push; navigation fallback; offline copy; unreachable reports
  - Surfaced by: E2; spec review 3 C1; CEO voice F8
  - Files: web/sw.js, server/index.ts
- [ ] **T11 (P2, human: ~2h / CC: ~15min)** — ops — Runbook: sw kill switch, npm run nights, memories notice, cloud trigger (incl. Tailscale friction, always-on box), First Night fallback (SyncPlay + FaceTime)
  - Surfaced by: Section 8 O1; Section 9 R1; run 2 voice F6/F11/F12
  - Files: ops/runbook.md
- [ ] **T12 (P3, human: ~15min / CC: ~5min)** — server/room — Fix stale 'silent > 4 s' comment
  - Surfaced by: stale diagram audit
  - Files: server/room/room.ts
- [ ] **T13 (P1, human: ~4h / CC: ~30min)** — docs — Write the canonical build spec docs/plans/v1-spec.md (one version per topic, tagged [First Night]/[after First Night]); every Constraints bullet maps to a line
  - Surfaced by: run 2 voice F2
  - Files: docs/plans/v1-spec.md
- [ ] **T14 (P1, human: ~10min / CC: manual)** — milestone — Step 0: owner sets the First Night date; asks Jinane her iOS version and Tailscale install
  - Surfaced by: run 2 voice F3/F8
  - Files: docs/acceptance/first-night.md
- [ ] **T15 (P1, human: ~1d / CC: ~45min)** — server/room — seek-request{positionS} (pause rule: stays paused, clears ready), resync{reason}, play button = ready during pause; unit test per room state
  - Surfaced by: run 2 spec reviews 1-3
  - Files: server/room/room.ts, shared/protocol.ts, server/room/messages.ts
- [ ] **T16 (P2, human: ~4h / CC: ~20min)** — server — Per-person subtitle preferences (language, size) on the server; quality per device in local storage; missing language → Off
  - Surfaced by: run 2 E11; spec review 3
  - Files: server, web/lib
- [ ] **T17 (P2, human: ~2d / CC: ~1.5h)** — server/night — Spicy dares: dares store, per-night double opt-in, `dare` night state, draw rules, dare-done/skip, restart rule, minimal Settings page with the list editor
  - Surfaced by: run 2 E10; spec reviews 1-3
  - Files: server/night, shared/night-protocol.ts, web
- [ ] **T18 (P2, human: ~30min / CC: ~5min)** — test — Unit test that .gitignore covers data/; consent copy says faces stay on Anas's laptop
  - Surfaced by: run 2 voice F9
  - Files: test, .gitignore


### Design phase, run 2 (player controls, spicy dares, CEO run-2 changes)

**Step 0.** UI scope: Theatre player bar (CC, quality, Film sound/volume, time bar), dare view and dare list editor, Ticket screen, Home, Way in, Credits. DESIGN.md does not exist yet (Order step 0 `/design-consultation`); the approved sketch `design/our-cinema-sketch.html` is the starting identity (gate d7). Initial rating for the run-2 surfaces: 6/10: behaviour is specified in depth, but hierarchy, gestures and waiting states for the new surfaces are not. Mockups: none generated (gate d6: mockups during the build, with the owner's picks). Focus: all 7 passes (autoplan P1).

**Voices.** Native design subagent completed on snapshot `fc1350ff…d9962` (input hash confirmed), 40 findings in 5 groups. Codex outside voice unavailable (CLI not installed) → `[subagent-only]`.

```
DESIGN OUTSIDE VOICES — LITMUS SCORECARD (run 2):
  Check                                    Claude  Codex  Consensus
  1. Brand unmistakable in first screen?   yes*    —      N/A
  2. One strong visual anchor?             yes (ticket, film)  —  N/A
  3. Scannable by headlines only?          no (Ticket, Home)   —  N/A
  4. Each section has one job?             no (Ticket: 8 jobs) —  N/A
  5. Cards actually necessary?             at risk (generic component list) — N/A
  6. Motion improves hierarchy?            yes (curtain)       —  N/A
  7. Premium without decorative shadows?   not spec'd          —  N/A
  Hard rejections triggered:               none                —  N/A
  * once DESIGN.md exists; outside voice unavailable: Consensus N/A.
```

**Pass 1, Information architecture: 5 → 8.** Theatre crowded one tap-to-reveal layer (H1) → three tiers (taste, gate). Gesture map (H2), Ticket order with "Take your seat" (H3), Home order (H4), Film sound vs Mute me placement and icons (H5): auto-fixed (P5, structural). Remaining: tier 0 is a taste call at the gate.
**Pass 2, Interaction states: 5 → 8.** Tailscale step 0 before Way in (S1, critical), long prep wait (S2), leaver's own state (S3, critical), extended State × screen matrix (S4), owner variant of cinema closed (S5), dare edit badge (S6), mid-film 20 s escalation: auto-fixed. Remaining: copy for each state is written in DESIGN.md, not yet here.
**Pass 3, Journey & emotional arc: 6 → 8.** Breaks at setup, threading wait and ending addressed (S1, S2, J3). Rotation moved to the Ticket screen (J2), attributed room actions (J6), play-in-pause feedback (J7), dares visibility rule (J5): auto-fixed. "Book the next one" (J3) and the intermission dare view (J4): taste, gate.

| Step | User does | User feels | Plan specifies |
|---|---|---|---|
| 0 | Gets Anas's invitation, installs Tailscale | unsure | designed step-0 invitation (S1) |
| 1 | Taps her ticket, adds to Home Screen | curious | guided Way in |
| 2 | Gets the push, opens the lobby | anticipation | invite card on top of Home (H4) |
| 3 | Swipes, duels, maybe a dare | playful | Match/duel states, intermission dare (J4) |
| 4 | Ticket, "Take your seat", turns the phone | ceremony | Ticket order (H3), rotation here (J2) |
| 5 | Curtain opens together | peak | openAt curtain, sound primed |
| 6 | Watches, whispers, reacts | close | Theatre tiers (H1), attribution (J6) |
| 7 | Pause = big faces | warm | Pause mic states |
| 8 | Credits reel, books the next one | glow | "Book the next one ♥" (J3) |

**Pass 4, AI slop risk: 7 → 8.** No hard rejection. Generic component list (P3) → cinema forms as a brief for /design-consultation (taste); copy voice rule (P2); never native fullscreen (P5). Classifier: EXPERIENCE (Theatre, curtain) + OPERATE (Settings, dare editor).
**Pass 5, Design system alignment: 6 → 7.** No DESIGN.md yet, so tokens cannot be cited; component list extended (player bar, CC/quality sheets, Film sound toggle, dare card, dare editor, ticket, stub sheet). Stays below 8 until `/design-consultation` writes DESIGN.md (Order step 0).
**Pass 6, Responsive & accessibility: 6 → 8.** Aspect ratio and black bars (P4), safe areas standalone vs Safari tab, off states by shape not colour, reduced motion for all animations, 44 px targets kept, VoiceOver labels kept.
**Pass 7, Unresolved decisions:** 3 taste decisions to the gate (Theatre tier 0, "Book the next one", intermission dare view); 1 taste brief (cinema component forms) to /design-consultation; superseded UI pairs (P1) resolved by the v1-spec.md check.

**Design: NOT in scope (run 2):** loser choosing "dare after the film" (complexity, one dare moment is enough); native fullscreen; mockups during this review (gate d6).
**Design: What already exists:** the sketch's tungsten + rose on ink palette and Caprasimo + Familjen Grotesk (`design/our-cinema-sketch.html`), the existing restart overlay, bench controls in `spike/sync.js`.
**Design: TODOS.md updates:** none (all accepted items are in scope).

#### Design Review Completion Summary (run 2)
```
  | System Audit         | no DESIGN.md yet, UI scope: Theatre, Ticket, Home, Way in, Credits, dares |
  | Step 0               | 6/10, all 7 passes                          |
  | Pass 1  (Info Arch)  | 5/10 → 8/10                                 |
  | Pass 2  (States)     | 5/10 → 8/10                                 |
  | Pass 3  (Journey)    | 6/10 → 8/10                                 |
  | Pass 4  (AI Slop)    | 7/10 → 8/10                                 |
  | Pass 5  (Design Sys) | 6/10 → 7/10 (DESIGN.md pending)             |
  | Pass 6  (Responsive) | 6/10 → 8/10                                 |
  | Pass 7  (Decisions)  | 18 resolved, 3 taste to the gate             |
  | Approved Mockups     | 0 generated (gate d6)                       |
  | Overall design score | 5/10 → 7/10                                 |
```
#### Design: Unresolved Decisions (run 2)
- Theatre tier 0 (ghosted whisper + reaction pip always present) vs controls only on tap (gate d9): taste.
- "Book the next one ♥" vs a plain "Another night?" button: taste.
- Dare as an intermission view (faces large) vs a simple card: taste.

#### Design: Implementation Tasks (run 2; run-1 D1-D7 carried, new D8-D14)
- [ ] **D8 (P1, human: ~1d / CC: ~30min)** — design — DESIGN.md: Theatre tiers, gesture map, Ticket order, Home order, State × screen matrix (all screens), copy voice rule, aspect-ratio and safe-area rules, cinema component forms. Verify: owner reviews local preview.
- [ ] **D9 (P1, human: ~2h / CC: ~10min)** — copy — designed Tailscale step-0 invitation in Settings → Invite setup; owner variant of cinema closed. Verify: ux-copy pass.
- [ ] **D10 (P1, human: ~1d / CC: ~40min)** — web — attributed room-action copy, play-in-pause "Ready" state, quality badge set, "No subtitles" CC state. Verify: e2e two seats.
- [ ] **D11 (P1, human: ~1d / CC: ~40min)** — server+web — prep starts when the film is known (fast-path invite, match, winner); ETA on the ticket; "ready now / needs ~N min" in the picker. Verify: unit + e2e.
- [ ] **D12 (P1, human: ~4h / CC: ~20min)** — web — leaver "You stepped out" (Rejoin / End the night) and in-shell 20 s escalation to closed copy. Verify: e2e.
- [ ] **D13 (P2, human: ~4h / CC: ~20min)** — web — dares visibility rule, edit badge, 140-char limit, intermission view. Verify: unit + e2e.
- [ ] **D14 (P2, human: ~4h / CC: ~20min)** — web — Home stub sheet, undo on the stub, month grouping. Verify: e2e.


### DX phase, run 2 (new paths from player controls, dares, CEO and Design run 2)

**Step 0.** Product type: CLI-operated self-hosted app with an HTTP API and a WebSocket protocol (unchanged). Mode: DX POLISH (unchanged). Personas: primary owner-operator (run 1, audit row 58); secondary, added in run 2: builder subagent working in a git worktree from `docs/plans/v1-spec.md` (evidence: CLAUDE.md worktree/subagent workflow). TTHW: owner daily start ~1 min [estimated] (target < 2 min, kept); builder fresh worktree → two seats on `/night` ~10-15 min [estimated], target Competitive < 5 min (documented PORT + DATA_DIR + identity copy). Magical moment unchanged: `npm run nights` after the night. Benchmark: not re-run (run 1 benchmark stands; no new public surface).

**Developer empathy (builder subagent, run 2).** "I get one task from v1-spec.md: add `seek-request`. I start the server in my worktree and port 8080 is taken by the owner's cinema. I don't know how to get tickets without touching his `data/`. When my seek past the end is sent, nothing happens: no error frame, the UI spins. The spec still says 'Data saver 720p' in one place and '720p · data saver' in another; I pick the wrong one." All four fixed below.

**Journey map (run 2 delta)**
```
STAGE        | DEVELOPER DOES                              | FRICTION                         | STATUS
1 Discover   | reads v1-spec.md                             | superseded lines survive         | fixed (mechanical dead-term grep, H10)
2 Install    | worktree: PORT + DATA_DIR + identity copy    | port clash, no tickets           | fixed (runbook, M10)
3 Hello World| two seats on /night, OUR_CINEMA_E2E=1         | flag mechanism unspecified       | fixed (M8)
4 Real Usage | new WS messages, reactions, asked-again CLI  | silent drops, stale error spec   | fixed (H1-H4)
5 Debug      | 5xx in the app, offline page, frame grabs    | no correlation id, 200 fallback  | fixed (C1, H7, H9)
6 Upgrade    | config overrides, sw:kill                    | invalid values, forgotten flag   | fixed (H6, H8)
```

**Dual voices.** Claude DX subagent: completed on snapshot `74e74b1b…0cc4` (input hash confirmed; resumed once after a usage-limit stop, same input): 1 Critical, 10 High, 13 Medium. Codex: not installed → unavailable.
```
DX DUAL VOICES — CONSENSUS TABLE (run 2):
  Dimension                           Claude       Codex  Consensus
  1. Getting started < 5 min?          no for builders (6) N/A  N/A
  2. API/CLI naming guessable?         partly (6)   N/A    N/A
  3. Error messages actionable?        no (4, CAP4) N/A    N/A
  4. Docs findable & complete?         partly (6)   N/A    N/A
  5. Upgrade path safe?                partly       N/A    N/A
  6. Dev environment friction-free?    no (worktrees) N/A  N/A
Single-voice critical: CAP4 SW fallback returns 200 (verified: plan gives no status; caches.match returns the precached 200).
```
**ERROR PATH MATRIX (agent-ready-v1, run 2)**
```
Path                       | Class      | what | fix | recovery | code | context | trace | redaction | channel | Cap
SW navigation fallback     | dependency | pass | pass| pass     | pass | pass    | fail  | pass      | fail    | CAP4:channel → fixed (503 + header), trace → fixed (X-Request-Id)
WS new messages            | validation | fail | fail| fail     | fail | N/A     | N/A   | pass      | fail    | CAP6:code → fixed (rejected frame)
asked-again over HTTP      | usage      | fail | fail| fail     | fail | fail    | N/A   | risk      | pass    | CAP6:fix → fixed (URL, token header, exit 3)
POST /api/reactions 500    | crash      | pass | N/A | fail     | fail | fail    | fail  | pass      | partial | CAP6:trace → fixed (REACTION_STORE_FAILED + traceId)
```

**Passes (before → after):** 1 Getting started 6 → 8 (worktree story, e2e flag). 2 API/CLI 6 → 8 (rejection frame, units, asked-again HTTP, usage exit 2). 3 Errors 4 → 8 (C1, H1-H9). 4 Docs 6 → 8 (examples per code and message, anchor test, mechanical spec check). 5 Upgrade 7 → 8 (config precedence + validation, sw:kill banner). 6 Dev environment 6 → 8 (time scale, worktrees). 7 Community 5 (N/A for a private app). 8 Measurement 8 → 9 (incomplete nights flagged, frame-grab counts).

#### DX Review Scorecard (run 2)
```
| Getting Started      | 8/10   | 8/10 (run 1) | =   |
| API/CLI/SDK          | 8/10   | 8/10         | =   |
| Error Messages       | 8/10   | 8/10         | =   (new paths were 4, fixed) |
| Documentation        | 8/10   | 8/10         | =   |
| Upgrade Path         | 8/10   | 8/10         | =   |
| Dev Environment      | 8/10   | 8/10         | =   |
| Community            | 5/10   | 5/10         | N/A private app |
| DX Measurement       | 9/10   | 9/10         | =   |
| TTHW                 | owner ~1 min (< 2 min); builder ~10-15 min → < 5 min target |
| Competitive Rank     | Champion (owner), Competitive target (builder) |
| Magical Moment       | designed via npm run nights          |
| Product Type         | CLI-operated self-hosted app         |
| Mode                 | POLISH                               |
| Overall DX (run 2)   | 4/10 → 8/10 (new surface)            |
```
**DX Implementation Checklist (run 2 additions)**
```
[ ] SW fallback answers 503 + X-Our-Cinema-Offline; e2e asserts it
[ ] WS "rejected" frame with stable codes; one unit test per new message
[ ] asked-again CLI: URL rule, token header, exit 3 when the server is down, --by
[ ] Reaction codes: DELETE_PENDING 409, NO_NIGHT 409, UNAUTHORIZED 401, STORE_FAILED 500 + traceId; order with size cap first
[ ] /api/unreachable codes + bounded retries
[ ] Config precedence env > config.json > constants, validated at boot, printed by npm run restart
[ ] X-Request-Id on 5xx, shown on the owner's "having trouble" page
[ ] spikelog / sw:kill / sw:restore contracts; restart banner while the kill flag is on
[ ] Distinct frame-grab failure tile; regrab command
[ ] v1-spec.md dead-term grep passes
[ ] Runbook: -s for --json, examples per code and message, annotated config.json, worktree setup
[ ] OUR_CINEMA_E2E and OUR_CINEMA_TIME_SCALE
```
**DX: NOT in scope (run 2):** a published SDK or public docs site (private app); a hosted sandbox.
**DX: What already exists:** `server/tickets.ts:17-18` URL rule, `npm run tickets`, `/test-setup`, problem+json codes for reactions (run 1).

#### DX: Implementation Tasks (run 2; run-1 X1-X9 carried, new X10-X17)
- [ ] **X10 (P1, human: ~2h / CC: ~10min)** — web/sw.js — 503 + header on navigation fallbacks; e2e assertion.
- [ ] **X11 (P1, human: ~1d / CC: ~40min)** — protocol — `rejected` frame, codes, unit suffixes, no personId in face-visible; one test per message.
- [ ] **X12 (P1, human: ~4h / CC: ~20min)** — cli — asked-again over HTTP (URL rule, token header, exit codes, --by).
- [ ] **X13 (P1, human: ~4h / CC: ~20min)** — server — reaction and unreachable codes, traceId, X-Request-Id on 5xx, check order.
- [ ] **X14 (P2, human: ~4h / CC: ~20min)** — server — config precedence + boot validation + effective-config print.
- [ ] **X15 (P2, human: ~4h / CC: ~20min)** — cli — spikelog/sw:kill/sw:restore contracts, restart banner, prep retry, regrab, usage exit 2, schemaVersion, incomplete nights.
- [ ] **X16 (P2, human: ~3h / CC: ~15min)** — docs — runbook examples, anchors test, worktree setup, `-s` for JSON.
- [ ] **X17 (P2, human: ~3h / CC: ~15min)** — test — OUR_CINEMA_E2E flag, OUR_CINEMA_TIME_SCALE, long-timer e2e.


### Eng phase, run 2 (final amended plan after CEO, Design and DX run 2)

**Step 0, scope challenge.** Scope accepted as-is (override P2: never reduce). Complexity: well above 8 files / 2 new services (web shell, nights store, metrics writer, dares store, frame-grab queue, service worker); the arrangement is kept, with Order step 2 split into 2a/2b (H4) to cut the shell risk. Search: unavailable in this run (in-distribution knowledge; iOS facts carried from CEO run 2 searches).

**What already exists:** `prepareId` stale-ack guard and `ready`/`resync` (`server/room/room.ts:244`, `:260`); renditions and RESOLUTION (`server/prep/ffmpeg.ts:27`, `server/prep/playlist.ts:73`); session save only on owner restart (`server/index.ts:388`); best-RTT clock offset (`spike/spike.js:88`); `readBody` (`server/http-util.ts`); identity files 0600.

**Dual voices.** Claude eng subagent: completed on snapshot `aa99f428…c8ea` (input hash confirmed): 2 Critical, 7 High, 7 Medium, 7 test gaps. Codex: not installed → unavailable.
```
ENG DUAL VOICES — CONSENSUS TABLE (run 2):
  Dimension                           Claude          Codex  Consensus
  1. Architecture sound?               yes, with C1/C2 N/A   N/A
  2. Test coverage sufficient?         no (T1-T7)     N/A    N/A
  3. Perf risks + budget/bench named?  partly (H7, M2) N/A   N/A
  4. Security threats covered?         partly (M4, M5, face-visible) N/A N/A
  5. Error paths handled?              mostly (H1, H2) N/A   N/A
  6. Deployment risk manageable?       yes with C2 fix N/A   N/A
Single-voice criticals: C1 contradictions (verified in the packet), C2 session only on owner restart (verified server/index.ts:273, :388).
```

#### Section 1: Architecture (run 2)
```
 phones ──ws──▶ server/index.ts ──▶ room (pure, onEvent) ──▶ metrics queue ─▶ data/metrics/*.jsonl
   │  reaction{kind,id}  │               │ checkpoint 5 s ─▶ data/session.json (C2)
   │                     ├──▶ night machine ──▶ nights store (only writer) ─▶ data/nights/<id>/night.json
   │                     │        │ onScreeningEnded(reason) ◀── room   (no more reset in send wrapper)
   │                     │        └─▶ dares store ─▶ data/dares/<personId>.json
   ├─POST /api/reactions/<reactionId> ─▶ checks (M1) ─▶ atomic JPEG ─▶ frame-grab queue (cap 20, cancel on delete)
   └─ /sw.js (push + navigate-only fetch, 503 fallback; kill = passthrough worker)
```
Second shape considered: night state owned by the room (one machine for room + night). Rejected: the room is pure and well tested; the night machine already owns lobby → credits; one owner per state with a single callback (M3) hides more behind less. Red flags fixed: split ownership (`night.reset()` in the send wrapper, M3), two ways to do one task (two clock-offset implementations, H3/H4), information leakage (`personId` in `face-visible`, C1).

#### Section 2: Code quality (run 2)
`innerHTML` in `spike/night.js` must not reach `web/lib` (M4 grep check); metrics appends need one queue per file (M2); the 9 contradiction pairs (C1) are resolved by the conflict table.

#### Section 3: Test review (run 2)
```
CODE PATHS                                              USER FLOWS
[+] room seek-request / resync{reason}                   [+] Theatre player bar
  ├── [GAP] seek in playing/hold/preparing/paused (unit)   ├── [GAP][→E2E] CC switch, quality switch, seek both phones
  └── [GAP] two seeks < 1 s, quality during preparing (T5) └── [GAP][→E2E] play during pause = ready only
[+] boot reconcile (C2)                                  [+] Crash mid-night
  ├── [GAP] session + screening → paused                   └── [GAP][→E2E] SIGKILL in screening/curtain/dare (T2)
  └── [GAP] no session + screening → Pause/Credits
[+] reaction ws + POST /api/reactions/<id>               [+] Reactions → reel
  ├── [GAP] order table (M1), late retry dedupe (H1)       └── [GAP][→E2E] delete during queued grab (T4)
  └── [GAP] grab cancel on delete, queue cap (H7)
[+] dares store + draw                                   [+] Dare night
  ├── [GAP] draw cases, edit clears mark, restart in dare  └── [GAP][→E2E] duel → dare → ticket, skip, mode off
  └── [GAP] no dare text in logs (M4)
[+] sw.js                                                [+] Cinema closed
  ├── [GAP] 503 + header, passthrough kill worker (H2)     └── [GAP][→E2E] own-port server stop/restart
[+] shell (2a)                                           [+] Long night
  └── [GAP] listener/timer growth                          └── [GAP][→E2E] 20-30 min soak with reconnect (T1)
[+] subtitles layer: [GAP] offset timing, parse failure, missing language → Off
[+] curtain late phone: [GAP][→E2E] held message skips ahead (T3)
[+] iPhone-only (T6): manual S13+ checklist before theatre/shell/SW merges
COVERAGE (new run-2 paths): 0/22 tested today (all proposed) | all gaps have a planned test above
```
Test plan artifact: `~/.gstack/projects/watchTogether/libebcnofne-feature-v1-plan-eng-review-test-plan-20261203-090000.md`.

#### Section 4: Performance (run 2)
Frame-grab queue unbounded for non-consenting taps → capped at 20, one per side per 10 s (H7). Metrics append order (M2). Shell memory over a 2-3 h night → soak test T1 with listener/timer counts (budget: no growth after the first 5 min). Checkpoint every 5 s is one small JSON write (~1 KB, 0.2 writes/s).

#### Eng: Failure modes (run 2)
| Path | Failure | Test | Handling | Silent? |
|---|---|---|---|---|
| crash mid-screening | session lost | T2 | checkpoint + reconcile | no (Pause/Credits) |
| sound unlock | iOS refuses unmuted play | S13 manual | "Tap for sound" + metric | no |
| kill switch | push dropped | runbook | passthrough worker | no |
| late reaction retry | night reset | T4 | reaction record | no |
| frame grab during delete | frame written after delete | T4 | cancel + re-check | no |
| dare text in logs | privacy leak | M4 unit | no echo, grep check | test catches |
| cross-site ws | hijack | M5 unit | Origin allowlist | no |
No critical gaps remain (every row has a test or handling and a visible outcome).

#### Eng: NOT in scope (run 2)
Codex outside voice (not installed); a native iOS app or TestFlight (no Mac); per-phone quality catch-up path (resync instead).

#### Eng: Worktree parallelization (run 2)
| Step | Modules touched | Depends on |
|---|---|---|
| spec + conflict table | docs/plans | — |
| extraction (1) | web/lib, spike | spec |
| shell 2a | web, spike, e2e | 1 |
| server: checkpoint/reconcile, nights store, metrics queue | server/room, server/night, server/nights | spec |
| First Night screens 2b | web | 2a, design tokens |
| dares + memories (4) | server/night, server/memories, web | 2b, First Night |
Lanes: A = web (1 → 2a → 2b), B = server (checkpoint, store, metrics, reactions ws) in parallel; merge B before 2b's e2e. Conflict flags: `shared/protocol.ts` and `shared/night-protocol.ts` are touched by both lanes: protocol changes land first, in lane B, and lane A rebases.

#### Eng: Implementation Tasks (run 2; run-1 list carried)
- [ ] **E1 (P1, human: ~2h / CC: ~15min)** — docs — conflict table + extended dead-term grep in v1-spec.md.
- [ ] **E2 (P1, human: ~1d / CC: ~45min)** — server — session checkpoint every 5 s + boot reconcile (C2); remove `night.reset()` from the send wrapper; T2 e2e.
- [ ] **E3 (P1, human: ~1d / CC: ~40min)** — protocol+server — `reaction` ws message, reaction records, `POST /api/reactions/<id>` with the M1 order.
- [ ] **E4 (P1, human: ~4h / CC: ~20min)** — web/lib — `serverTsMs` from the client offset, one offset algorithm; skew e2e checks a metrics timestamp.
- [ ] **E5 (P1, human: ~1d / CC: ~45min)** — web — shell 2a on bench UI + soak e2e T1.
- [ ] **E6 (P1, human: ~3h / CC: ~15min)** — web — unmuted silent-clip unlock + "Tap for sound" fallback + metric.
- [ ] **E7 (P1, human: ~2h / CC: ~10min)** — web — quality switch sends resync first, source switch on prepare.
- [ ] **E8 (P2, human: ~4h / CC: ~20min)** — server — frame-grab cancel/re-check/cap, playlist input.
- [ ] **E9 (P2, human: ~3h / CC: ~15min)** — sw — passthrough kill worker + runbook re-enable notifications.
- [ ] **E10 (P2, human: ~3h / CC: ~15min)** — server — metrics append queue + unattached rotation; Origin allowlist; media headers and file modes.
- [ ] **E11 (P2, human: ~2h / CC: ~10min)** — web — textContent-only check, self-hosted fonts, dare logging test.
- [ ] **E12 (P2, human: ~4h / CC: ~20min)** — test — T3, T4, T5, T7, subtitle unit tests; T6 manual checklist in the runbook.

#### Eng Completion summary (run 2)
- Step 0: Scope Challenge — scope accepted as-is (step 2 split 2a/2b, no feature cut)
- Reality rows: 7/7 applicable rows emitted, 2 unverified premises
- Architecture Review: 5 issues found (C2, H1, H4, M3, M5)
- Code Quality Review: 3 issues found (C1, M2, M4)
- Test Review: diagram produced, 22 gaps identified (all with planned tests)
- Performance Review: 2 issues found (H7, M2)
- NOT in scope: written · What already exists: written
- TODOS.md updates: 0 items (no new deferrals in run 2 beyond cast to TV, already listed)
- Failure modes: 0 critical gaps flagged
- Unresolved decisions: 0 in this review (3 design taste calls wait at the gate)
- Outside voice: codex, unavailable (CLI not installed)
- Parallelization: 2 lanes, 2 parallel / 4 sequential steps
- Lake Score: N/A (auto-decided under /autoplan)

#### Eng: Reality rows (run 2)
REALITY: premise-table finding unverified=2 (iOS unmuted silent-clip unlock and push survival under the passthrough worker are manual S13 checks) — server/index.ts:388
REALITY: already-done pass no hit: no session checkpoint, reaction ws message, Origin check or append queue on main 6e88eaa — server/index.ts:273
REALITY: surface-check pass existing: SESSION_FILE written only in restartServer `server/index.ts:388`, deleted at boot `:273`, `night.reset()` in the room send wrapper `:284`, client-only clock offset `spike/spike.js:88`, `resync` `server/room/room.ts:260`; new names (`reaction`, `serverTsMs`, `sound-tap-needed`, `/api/reactions/<id>`) marked as new — server/index.ts:284
REALITY: binding-decisions pass CEO/Design/DX run-2 accepted blocks honored; taste items d-tier0, book-next, intermission left to the gate; design doc R1-R10 kept — docs/plans/v1-real-app.md:1
REALITY: numbers pass checkpoint every 5 s [estimated: docs/plans/v1-real-app.md:1]; grab queue cap 20 [estimated: docs/plans/v1-real-app.md:1]; clamp 10 s [estimated: docs/plans/v1-real-app.md:1]; unattached rotation 10 MB [estimated: docs/plans/v1-real-app.md:1]; HOLD 2 s [measured: server/room/room.ts:9] — server/room/room.ts:9
REALITY: deferred-asks pass no linked issue — docs/plans/v1-real-app.md:1
REALITY: pr-count pass no ship-policy; one PR per lane step, owner pushes and merges locally with --no-ff — CLAUDE.md:3

<!-- AUTONOMOUS DECISION LOG -->
## Decision Audit Trail

| # | Phase | Decision | Classification | Principle | Rationale | Rejected |
|---|-------|----------|----------------|-----------|-----------|----------|
| 1 | CEO | Mode SELECTIVE EXPANSION | Mechanical | autoplan override | autoplan fixes the CEO mode | other modes |
| 2 | CEO | Add Wave 0 real-film acceptance | Mechanical | P1 | owner's stated bar untested; cheap, blocks only theatre | building UI on an unproven subtitle path |
| 3 | CEO | Add Cinema closed offline page | Mechanical | P1, P2 | laptop sleeps; sw.js already exists | Safari error page |
| 4 | CEO | Doors time proposal | Mechanical | P4 | already in screen 3 | duplicate |
| 5 | CEO | Add /owner/nights metrics view (renamed from /lab/nights after spec review) | Mechanical | P1 | "the delay" is unmeasured | logs only |
| 6 | CEO | Add wall stats | Mechanical | P2 | inside Home, <1 day | — |
| 7 | CEO | Defer stub-to-Photos | Taste (T2) | P3 | not core to a night | include now |
| 8 | CEO | Defer camera games | Mechanical | P3 | outside blast radius, >1 day | include now |
| 9 | CEO | Synced curtain opening | Mechanical | P2 | reuses clock offset, <1 day | state-change timing |
| 10 | CEO | Keep whisper clips, sequenced last | Taste (T1) | P1 | in approved design; isolated so it can be cut | defer to TODOS |
| 11 | CEO | Correct disk-guard wording; refuse visibly | Mechanical | P1 | `retention.ts:21` is a free-space floor; no silent drop | silent drop |
| 12 | CEO | Spec review 1 (score 6/10): server-side per-night metrics log | Mechanical | P1 | no existing log carries a night id | read "existing logs" |
| 13 | CEO | Night record at ticket issue; delete semantics | Mechanical | P1, P5 | wall/stats/rewatch need it regardless of consent | night only inside memories |
| 14 | CEO | sw.js fetch-handler spec for offline page | Mechanical | P1 | sw.js has no fetch handler on purpose | unspecified |
| 15 | CEO | Curtain openAt = now+1.5 s, late phone skips ahead; skewed-clock e2e | Mechanical | P1 | same-host e2e can't catch offset bugs | 300 ms e2e without skew |
| 16 | CEO | Wave 0 thresholds from design doc (90% main rendition, ≤2 holds, subs ≤300 ms) | Mechanical | P1 | "sharp"/"holds counted" had no pass rule | recorded only |
| 17 | CEO | Snapshot size/rate/one-sided consent; us.json source of truth | Mechanical | P5 | removes implementer questions | unspecified |
| 18 | CEO | Rename /lab/nights → /owner/nights | Mechanical | P5 | /lab benches get removed | ambiguous namespace |
| 19 | CEO | Spec review 2 (6/10): screenedAt on night.json; wall counts it | Mechanical | P1 | nothing recorded "reached screening" | count tickets |
| 20 | CEO | startScreening(filmId, nightId), persisted; unattached metrics file | Mechanical | P1 | room had no night id | drop events |
| 21 | CEO | Consent default = no; switchable from theatre menu | Mechanical | P1 | timed curtain step needs a default | block the curtain |
| 22 | CEO | Curtain keeps 5 s: openAt +1.5 s, animation 3.5 s, theatre at curtainUntil | Mechanical | P5 | matches night.ts CURTAIN_MS | change server timing |
| 23 | CEO | sw.js: navigations only; correct paths (/films/, /vendor/) | Mechanical | P5 | /prepared/ route does not exist | path blacklist |
| 24 | CEO | Wave 0 measurement method (videoHeight samples, 10-line subtitle check) | Mechanical | P1 | gate must be repeatable; Safari has no hls.js levels | unmeasured gate |
| 25 | CEO | Offline e2e on its own server/port; __curtainStartServerMs hook | Mechanical | P5 | shared e2e server must keep running | stop shared server |
| 26 | CEO | Spec review 3 (7/10, cap reached): web/sw.js takes over /sw.js keeping push handlers | Mechanical | P1 | a second worker at scope / would break push | separate worker |
| 27 | CEO | curtain-open event; metrics moved to data/metrics/ | Mechanical | P1 | second delay unmeasurable; wall removal would wipe metrics | metrics in night folder |
| 28 | CEO | Wave 0 on /sync.html with a >720p film | Mechanical | P5 | /lab/ not yet built; 720p film can't show rendition | /lab/sync.html |
| 29 | CEO | Consent asked on the ticket screen; frame grabbed server-side; films watched = distinct films | Mechanical | P5 | curtain is fixed 5 s; iPhone frame copy unreliable; undefined stat | ask at curtain |
| 30 | CEO | Voice F1: her iPhone checks = First Night entry gate (not Wave 0) + Assignment results in Wave 0 | Taste (T3) | P6 | owner can't use her phone now; S1/S2 passed on his iPhone | her checks in Wave 0 |
| 31 | CEO | Voice F2: First Night milestone, re-order rest from her feedback | Taste (T4) | P1, P6 | observe before building memories | build all screens first |
| 32 | CEO | Voice F3: fast path (pre-chosen film invite, skip the games) + e2e | Mechanical | P1 | in design doc; friction vs FaceTime | full ritual only |
| 33 | CEO | Voice F4: full shotgun only on 5 hero screens | Taste (T5) | P3, P6 | ~60 skill passes delay the first night; all screens still get design skills | shotgun everywhere |
| 34 | CEO | Voice F5: Us track + whisper clips → v1.1 (reverses row 10) | Taste (T6) | P3 | payoff months away; audio consent gap | keep in v1 |
| 35 | CEO | Voice F6: success-criteria events + askedAgain | Mechanical | P1 | goal must be measurable | aesthetic goal only |
| 36 | CEO | Voice F7: cloud-move trigger | Mechanical | P1 | vague trigger | "after v1 works" |
| 37 | CEO | Voice F8: offline copy names Tailscale + laptop; iOS version recorded | Mechanical | P1 | unstated premises | — |
| 38 | CEO | Voice F9: npm run nights CLI instead of /owner/nights; keep /lab/sync | Mechanical | P3, P5 | two users, owner lives in the terminal | owner web page |
| 39 | CEO | Sections: A1 server binds reactions to current night; S upload limits; D1 deleted flag | Mechanical | P1 | intimate data; async upload vs delete | client-chosen night id |
| 40 | CEO | Sections: A2 redirects for old bench paths; Q1 benches import web/lib | Mechanical | P1, P4 | installed apps and /test-setup open /sync.html; no duplicate client | break old paths |
| 41 | CEO | Sections: O1 runbook entries; R1 service worker kill switch | Mechanical | P1 | operability of a new worker | none |
| 42 | CEO | Close verification: Credits Us toggle → v1.1, theatre menu consent switch, unit list, delete wording, Wave 0 gate wording aligned | Mechanical | P5 | consistency after voice decisions | stale text |
| 43 | Design | No mockups during the automated review (shotgun per hero screen later, owner picks) | Taste (D-T1) | P4, P6 | duplicates plan step; owner's choices | generate 3 variants per screen now |
| 44 | Design | Voice F5 corrected: start_url already re-identifies the installed app; guided way-in kept | Mechanical | P5 | manifest start_url = /join/<token> | treat as bug |
| 45 | Design | Film-preparing state on ticket; curtain waits | Mechanical | P1, P5 | prep can take minutes | no state |
| 46 | Design | Orientation map; upright night screens, sideways theatre, "turn your phone" curtain | Taste (D-T3) | P5 | iOS can't lock orientation | all landscape like the sketch |
| 47 | Design | Theatre defaults (film, subs, bubble; controls on tap 3 s) | Taste (D-T4) | P5 | one sideways phone screen | everything visible |
| 48 | Design | State × screen matrix with copy and actions | Mechanical | P1, P5 | missing states | implementer guesses |
| 49 | Design | Invite both directions, decline/timeout, skip agreement, fast-path "pick something else" | Mechanical | P1 | missing states | one-way invite |
| 50 | Design | Per-person consent copy + chip + one-time hint | Mechanical | P5 | accidental silent no | joint question |
| 51 | Design | "Another night?" on Credits sets askedAgain (either person) | Mechanical | P1 | the success measure becomes the closing moment | owner-only CLI flag |
| 52 | Design | Delete: confirm + 30 s undo + neutral notice | Mechanical | P5 | emotionally loaded action | instant delete |
| 53 | Design | Empty wall, presence states, subtitles own layer + size + offset rules, quality = Auto/Data saver | Mechanical | P5 | dead control on iOS; a11y | native ::cue, hls.js-only quality |
| 54 | Design | Pause never re-opens a muted mic; closed-page copy for her + Text Anas | Mechanical | P5 | trust, jargon | — |
| 55 | Design | Film Match/duel/reaction/ticket states; DESIGN.md components before shotgun; motion & a11y; owner controls apart | Mechanical | P5, P1 | patchwork risk, a11y | defer to /qa |
| 56 | Design | Sketch palette/fonts = starting identity, not hard-locked | Taste (D-T2) | P1 | owner wants creative non-generic; consultation proposes, owner approves | lock as inputs |
| 57 | Design | Close verification: design block states its replacements (askedAgain source, pause mic rule, per-person consent wording, closed-page copy) | Mechanical | P5 | earlier blocks are immutable | silent contradiction |
| 58 | DX | Persona owner-operator, CLI-operated app, target Champion < 2 min, DX POLISH | Mechanical | P6 | evidence: runbook, session history | other personas |
| 59 | DX | CAP4: invite shows the real push outcome (verified night.ts:265-273) | Mechanical | P1 | failure signalled as success | silent catch |
| 60 | DX | problem+json codes, idempotency key, server-side rate limit | Mechanical | P1 | agent-ready errors; unknown outcome | bare statuses |
| 61 | DX | Prep stall bound 120 s + owner failure detail | Mechanical | P1 | unbounded wait | wait forever |
| 62 | DX | npm run nights command shape and exit codes | Mechanical | P5 | agents can't prompt | unspecified |
| 63 | DX | Route table + protocol delta | Mechanical | P5 | parallel agents would drift | per-screen invention |
| 64 | DX | Best-effort metrics, frame-grab log, persisted undo, SW 5xx/slow + reason codes | Mechanical | P1 | silent/partial failures | unspecified |
| 65 | DX | README pointer, acceptance template, spikelog, sw-kill files, keep-awake tip | Mechanical | P5 | manual steps under pressure | prose only |
| 66 | DX | Timing constants module with config overrides (SW timeout, openAt lead) | Taste (DX-T1) | P5 | field tuning after the First Night | hard-coded |
| 67 | DX | Test hooks under window.__ourCinemaTest behind e2e flag (replaces bare global) | Mechanical | P5 | test hook leaked into prod | bare global |
| 68 | DX | Close verification: DX block states its refinements (invite-sent line, SW timeout behavior) | Mechanical | P5 | earlier blocks are immutable | silent refinement |
| 69 | Eng | Structure gate: original arrangement | Mechanical | P2, P5 | never reduce; smaller merged unrelated owners | smaller arrangement |
| 70 | Eng | One-page night shell (verified night.js:119, sync.js:344) | Mechanical | P1, P5 | page changes drop ws/call/video and the sound unlock; likely the owner's "delay" | page per screen |
| 71 | Eng | Night state persisted + restore; nights/store single writer; CLI via HTTP | Mechanical | P1 | restart loses the night; lost updates | in-memory night; file writes from CLI |
| 72 | Eng | readBuffer + check order + media read route + crypto ids | Mechanical | P1 | binary corruption; retry 429; path safety | readBody string |
| 73 | Eng | onScreeningEnded + Leave semantics + askedAgainBy | Mechanical | P1, P5 | contradiction; success measure meaning | either-person tap |
| 74 | Eng | SW details, client telemetry, unreachable log, frame-grab queue, typed web/lib, routes.ts, constants via /config.js | Mechanical | P1, P5 | hidden complexity; hand-synced lists | prose only |
| 75 | Eng | Close verification: SW slow-page replacement stated explicitly | Mechanical | P5 | earlier blocks are immutable | silent contradiction |
| 76 | CEO run 2 | Mode SELECTIVE EXPANSION for the revision | Mechanical | autoplan override | rerun after gate p1d | — |
| 77 | CEO run 2 | CEO2-E9 player controls accepted (owner request) | User request | — | gate D1 answer "add both, re-review" | — |
| 78 | CEO run 2 | CEO2-E10 consent-first spicy dares accepted; "send nudes" mechanic not built | User request + assistant boundary | P1 | consent pressure and intimate-image handling; explained before the answer | build as asked |
| 79 | CEO run 2 | CEO2-E11 remember subtitle/quality choices per person | Mechanical | P2 | in blast radius, < 1 day | per device |
| 80 | CEO run 2 | CEO2-E12 AirPlay/Chromecast deferred | Mechanical | P3 | outside blast radius | include now |
| 81 | CEO run 2 | Self-check: dares are a duel consequence mode; quality picker replaces Auto/Data saver explicitly | Mechanical | P5 | consistency | silent contradiction |
| 82 | CEO run 2 | Spec review 1 (6/10): seek-request message, play=ready in pause, quality local catch-up, 720p only when present, Film sound vs Mute me, prefs per person/per device, S4 fallback | Mechanical | P1, P5 | blocks implementer | unspecified |
| 83 | CEO run 2 | Spec review 1: dares lists = "dares I'd like my partner to do", marks cleared on edit, no-draw cases, snapshots blocked during a dare, editor in step 4, protocol delta | Mechanical | P1 | consent integrity, consistency | private lists, stale marks |
| 84 | CEO run 2 | Spec review 2 (7/10): quality switch = resync for both (no new catch-up path; HOLD rule makes solo catch-up infeasible), seek in pause stays paused and clears ready, Film sound off wins over ducking | Mechanical | P5, P3 | verified room.ts:260 and HOLD < 2 s | per-phone grace path |
| 85 | CEO run 2 | Spec review 2: dare is a shell view duel → dare → ticket ended by dare-done/dare-skip; snapshot block dropped (no theatre during a dare); minimal Settings page with dares in step 4; E11 = subtitles per person, quality per device | Mechanical | P5 | consistency | snapshot error code |
| 86 | CEO run 2 | Spec review 3 (8/10, cap reached, fixed inline): server `dare` night state saved in night.json, restart in dare issues the ticket, prep starts at duel winner; resync reason (quality vs manual), seek-request event, seek on release; missing subtitle language → Off for that film | Mechanical | P1, P5 | success-metric integrity | counting quality switches as manual resyncs |
| 87 | CEO run 2 | Voice F2: canonical spec `docs/plans/v1-spec.md` before step 1, builders use it only | Mechanical | P5 | single-voice critical | keep stacked "replaces" lines |
| 88 | CEO run 2 | Voice F3: her iOS + Tailscale by message in step 0, S1-S12 at first chance by video call; stays First Night gate | Mechanical | P6 | gate d1 kept | block all work on her checks |
| 89 | CEO run 2 | Voice F4: Wave 0 with the call up, once via TURN, upload vs Mbps, 2/3 → owner decision | Mechanical | P1 | real load untested | film alone |
| 90 | CEO run 2 | Voice F5: minimal metrics log in step 2, S13+ split, owner writes askedAgain for night one | Mechanical | P5 | gate depended on later steps | metrics in step 5 |
| 91 | CEO run 2 | Voice F6/F12: cloud trigger adds her Tailscale friction; always-on box weighed after Wave 0 | Mechanical | P1 | lagging trigger | wait for lost nights |
| 92 | CEO run 2 | Voice F8: owner sets a First Night date in step 0 | Mechanical | P6 | owner owns the calendar | no date |
| 93 | CEO run 2 | Voice F9: gitignore test, BitLocker recorded, consent copy "faces stay on Anas's laptop" | Mechanical | P1 | intimate data | none |
| 94 | CEO run 2 | Voice F11/F14: SyncPlay + FaceTime fallback in runbook, debrief benchmark, backlog by friction removed | Mechanical | P3 | cheap insurance | none |
| 95 | CEO run 2 | Voice F7: dares kept in step 4 (owner request), re-ordered with step 4 from her feedback | Taste | owner request | already conditional on feedback | cut until feedback |
| 96 | CEO run 2 | Voice F10/F13: full design passes and design consultation kept | Taste | owner preference | memory "UI must be creative, use UI skills"; gates d3, d7 | thin DESIGN.md, fewer passes |
| 97 | Design run 2 | Structural: Theatre gesture map, Ticket order + "Take your seat", Home order, Film sound/Mute me icons and places, no native fullscreen, aspect-ratio rules | Mechanical | P5 | structural | leave to implementer |
| 98 | Design run 2 | States: Tailscale step 0 outside the app, leaver state, long prep wait (earlier start, ETA, say hi), extended State × screen matrix, 20 s in-shell escalation, owner closed copy | Mechanical | P1, P5 | critical gaps S1, S3 | Safari error on first open |
| 99 | Design run 2 | Journey: rotation on the Ticket screen, attributed room actions, play-in-pause Ready state, dares visibility rule, dare edit badge | Mechanical | P5 | consent + clarity | unexplained jumps |
| 100 | Design run 2 | Theatre tier 0 (ghosted whisper + reaction pip) refining gate d9 | Taste | P5 | whisper/reactions one action away | controls only on tap |
| 101 | Design run 2 | "Book the next one ♥" replaces a plain "Another night?" | Taste | P1 | action with a result | survey-like button |
| 102 | Design run 2 | Dare as an intermission view, Done/Skip equal weight | Taste | P5 | tone before the curtain | simple card / after the film |
| 103 | Design run 2 | Cinema forms of generic components as a brief for /design-consultation | Taste | P1 | anti-slop | stock toast/sheet/chip |
| 104 | DX run 2 | CAP4: SW navigation fallback answers 503 + X-Our-Cinema-Offline, never 200 | Mechanical | P1 | agent-ready channel | 200 fallback |
| 105 | DX run 2 | WS `rejected` frame with stable codes for every new client message; identity from the socket; unit suffixes | Mechanical | P1, P5 | silent drops | none |
| 106 | DX run 2 | asked-again CLI over HTTP: URL rule from tickets.ts, token in header, exit 3 when down, --by | Mechanical | P1 | stale file-write error spec | direct file write |
| 107 | DX run 2 | Reaction/unreachable codes, traceId, X-Request-Id, size cap first in the check order | Mechanical | P1 | verified bare 401/500 at server/index.ts:242,248 | bare statuses |
| 108 | DX run 2 | Config precedence env > config.json > constants, validated at boot | Mechanical | P5 | one rule | two mechanisms |
| 109 | DX run 2 | Small CLI contracts, frame-grab failure tile + regrab, prep retry, docs examples, e2e flag + time scale, worktree setup, offline polling backoff, ownerPhone kept off the public page | Mechanical | P1, P5 | DX POLISH | leave unspecified |
| 110 | DX run 2 | v1-spec.md check made mechanical (dead-term grep) | Mechanical | P5 | subagents implement from v1-spec.md only | manual review |
| 111 | Eng run 2 | C1 conflict table with named winners; dead-term grep extended | Mechanical | P5 | builders implement from v1-spec.md | stacked contradictions |
| 112 | Eng run 2 | C2 session checkpoint every 5 s + boot reconcile; night.reset removed from the send wrapper | Mechanical | P1 | verified server/index.ts:273, :284, :388 | restart-only session |
| 113 | Eng run 2 | H1 `reaction` ws message + `POST /api/reactions/<reactionId>`; M1 single check order | Mechanical | P5 | live float + late retry | current-night upload |
| 114 | Eng run 2 | H2 passthrough kill worker keeps push | Mechanical | P1 | iOS re-enable needs a tap | unregister |
| 115 | Eng run 2 | H3 clients send serverTsMs; one offset algorithm | Mechanical | P5 | server has no client offset | server conversion |
| 116 | Eng run 2 | H4 Order step 2 split into 2a shell on bench UI + soak, 2b real screens | Mechanical | P5 | rewrite risk | one big step |
| 117 | Eng run 2 | H5 unmuted silent clip + "Tap for sound" fallback; H6 resync before source switch; H7 grab cancel/cap/playlist input | Mechanical | P1 | iOS + race safety | muted prime |
| 118 | Eng run 2 | M2-M7 append queue, one night-state owner, dare XSS/log guard, Origin allowlist, self-hosted fonts, best-effort IndexedDB; tests T1-T7 | Mechanical | P1, P5 | completeness | leave unspecified |
