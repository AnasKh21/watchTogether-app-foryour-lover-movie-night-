# Our Cinema v1: build spec

This is the one current version of the v1 plan for Our Cinema, the private two-person watch-together app. Each topic appears once, in its final form, under the Order step that builds it. Builders and subagents implement from this file only. History, reasons and review notes stay in the plan's Review record. If this file is silent or wrong on a point, fix this file first, then build.

Source: docs/plans/v1-real-app.md @ 85a275b; this file wins over the plan for builders.

Reading notes:
- Owner = Anas (builds and runs the laptop server). Partner = Jinane. Copy uses per-person name variables; names in quotes below are examples.
- Gate taste decisions d11-d16 are approved with option a and are written in below as settled rules.
- A name marked † is needed by the plan but not named by it; this spec sets it. Rename only by editing this spec.
- [First Night] = Order steps 0-3. [after First Night] = steps 4-6.

## Conflict table

The plan stacked several versions of some topics. This table names the winner. The "removed wording" column quotes the losing text; it appears nowhere else in this file.

| # | Topic | Winning rule (as written in this spec) | Removed wording |
|---|---|---|---|
| C1 | face-visible identity | `face-visible` has no personId. The observer reports that it now sees the partner's face; the server takes identity from the socket. | "`face-visible{personId}`" |
| C2 | Upload check order | One order only: auth (header) → reaction record exists and is this person's → dedupe (original 2xx) → pending 409 / deleted 410 → consent 403 → rate limit 429 → Content-Type 400 → streaming cap 413 → JPEG magic bytes 400 → disk 507 → atomic write. | "streaming size cap (413) first, then auth → current night → …"; "auth → current night → dedupe … → size/type 413/400 → disk 507" |
| C3 | Uploads during the undo window | `MEMORIES_DELETE_PENDING` 409 while `pendingDeleteAt` is set; `MEMORIES_DELETED` 410 only after `memoriesDeletedAt`. | "deleted 410 (uploads during `pendingDeleteAt` are refused too)" |
| C4 | Who sets askedAgain | Either person's "Book the next one ♥" tap, or the owner CLI with `--by`, or the owner in first-night.md for night one. Always recorded with `askedAgainBy` and `askedAgainAt`. The success measure counts a night only when `askedAgainBy` is the partner. | "`askedAgain`, set by the owner"; "either person's tap counts"; "Another night?" button |
| C5 | Quality labels | Choices "Auto", the real main label (e.g. "1080p"), "720p · data saver". Badge only off main: "720p · data saver" (chosen) or "720p · weak network" (Auto dropped to it). | "Auto / Data saver"; "Data saver" label; "Lower quality (network)" |
| C6 | Leave | Rejoin model. The leaver sees "You stepped out" with Rejoin (primary) and End the night (confirmation, ends it for both). The partner sees "Jinane left the cinema" with Wait / Leave. The night ends when both have left, the film ends, the 30-min away rule fires, someone confirms End the night, or the owner goes back to the lobby. | "Leave mid-film ends the screening for both" |
| C7 | Where unreachable reports go | Only `data/metrics/unreachable.jsonl`. Never in a per-night metrics file. `npm run nights` prints a monthly lost-night count. | per-night `unreachable` event; per-night "unreachable count" |
| C8 | Client timestamps | Clients send `serverTsMs` from their own clock offset, plus `offsetMs` and `rttMs`. The server clamps and never converts. | "`client-playing{clientTs}`"; "`clientTsMs`"; "the server converts client times with the known clock offset" |
| C9 | Routes for the night | One `/night` shell. `/credits/<nightId>` is a deep link into it. There is no separate theatre page. | "`/theatre`" page; `/credits/<nightId>` as a separate page |
| C10 | Sound unlock | Inside the "Take your seat" tap the single `<video>` plays a short silent clip unmuted, then pauses. The theatre always has a designed "Tap for sound" fallback, logged as `sound-tap-needed`. | "muted play then pause" |
| C11 | Quality switch order | Send `resync{reason:"quality"}` first. Switch the source when the resulting `prepare` arrives. During a pause the phone only switches its own source. | "Switching quality sends `resync` after the phone switches its source" |
| C12 | Consent copy | Per person: "Keep my face at tonight's reactions?" with the partner's answer shown. Theatre chip: "my face on/off". | "keep our faces from tonight?"; "keep-our-faces on/off" |
| C13 | Pause and mics | Pause opens mics except for a person who muted themself. Pause never re-opens a muted mic and shows each person's mic state. | "mics open" (unconditional) |
| C14 | Restart cinema placement | Owner-only, set apart from shared controls, behind a confirmation, never rendered for her. Same for "back to lobby". | "Restart cinema for the owner" inside the shared tucked-away menu |
| C15 | Subtitle size | Set from the CC sheet or Settings. One per-person server preference. | "S/M/L setting in Settings" (Settings only) |
| C16 | Test hooks | Under `window.__ourCinemaTest` only, present only when the server runs with `OUR_CINEMA_E2E=1`. | "`window.__curtainStartServerMs`" |
| C17 | SW navigation fallback status | 503 with `X-Our-Cinema-Offline: network|timeout|http-5xx` and `Cache-Control: no-store`. The "having trouble" variant keeps the server's own 5xx status. Never 200. | fallback status unspecified |
| C18 | SW slow page | On the 4 s timeout the page shows "The cinema is slow, still trying…", polls and reloads itself when the server answers. After 15 s with no answer it shows the closed copy. | "the fetch continues and swaps in when it answers"; "falling back to the precached offline page" on timeout |
| C19 | SW kill switch | `npm run sw:kill` serves a passthrough worker that keeps push and notification-click, has no fetch handler, and calls `skipWaiting` + `clients.claim`. Full unregister is a documented last resort. | "a `web/sw.js` that unregisters itself" |
| C20 | asked-again CLI write path | Over HTTP to an owner-only endpoint. The CLI never writes the file. | "unwritable night.json → exit 1 with path and errno"; direct file write |
| C21 | Order step 2 | 2a = one-page shell on the existing bench UI + the 10 e2e specs green + soak test. 2b = real First Night screens on that shell. | single step 2 |
| C22 | Reaction upload path | `reaction{kind, reactionId}` over WebSocket first; the snapshot goes to `POST /api/reactions/<reactionId>`, whose night comes from the reaction record. `REACTION_NO_NIGHT` only for an unknown reactionId. | `POST /api/reactions` bound to "current night" |
| C23 | Ticket screen wording | "ticket" = the full-screen waiting view until the curtain. | "the issued ticket as the lock screen" |
| C24 | Rotation ask | Lives on the Ticket screen beside "Take your seat". The curtain never waits for rotation. | "the curtain asks 'turn your phone to open the curtain'" |
| C25 | v1 delete scope | "Delete tonight's memories" removes snapshots and film frames, keeps the stub. Whisper clips and `us.json` are v1.1. | "removes snapshots, frames, clips, us.json" |
| C26 | Theatre control layers (d11) | Tier 0 always present (bubble, faint whisper target, reaction pip). Tier 1 on tap (player bar). Tier 2 sheet menu. Tier 1 hides after 3 s, never while a finger is down or a sheet is open. | "controls (whisper, mute, reactions, menu) appear on tap and hide after 3 s" |
| C27 | Subtitle offset location | Tier 2 sheet, "this phone only". The CC sheet holds languages, Off and size. | "CC button … with size S/M/L and the offset" |
| C28 | Prep failure copy | Plain words first: "This film couldn't be prepared · the reel won't thread". Same for a 120 s stall. | "This reel won't thread" as the lead line |
| C29 | Frame grab failure tile | Distinct "this frame couldn't be grabbed" tile. | "the reel shows the 'no faces kept' tile for that moment" |
| C30 | Offline page polling | Every 10 s for 5 minutes, then every 60 s. | "retries every 10 s" (forever) |
| C31 | unreachable queue | Cleared on 2xx or any 4xx except 429; kept on 5xx or network error; dropped after 5 attempts; last 50 kept. | "sent once and cleared after a 2xx" |
| C32 | Invite "sent" state | "Invite sent · waiting for Jinane" only when the push really went out (sent > 0). | shown on every invite |
| C33 | Prep start | Prep starts as soon as the film is known: fast-path invite sent, single Film Match match, or duel winner. | "Film prep starts as soon as the duel has a winner" (only) |
| C34 | `/` path | `/` is Home (minimal landing from step 2b, the wall from step 4). The old bench index moves to `/lab/`. No redirect from `/`. | "`/` redirect (302) to … `/lab/`" |
| C35 | Disk-full notice copy | Two copies: hers (no action, no blame) and the owner's (numbers + command). | single "memories paused, disk full" notice |
| C36 | Night restart after a crash | Session checkpoint every 5 s and on state change; boot reconcile table in Step 2b. | "a saved session … restores the night to screening"; session written only inside `restartServer()` |
| C37 | Invite expiry with doors later | The 30 min timeout counts from sending, for an unanswered invite. Once accepted, the lobby counts down to doors. | (unstated) |
| C38 | Two pickers | Invite doors picker: now or today, 15-minute steps. "Book the next one ♥" picker: tomorrow, this weekend, soon. | "doors picker … today only" read as the only picker |
| C39 | Settings and Home sockets | A socket opened by Home or Settings connects with a role † that takes no seat in the room. Only the `/night` shell takes a seat. | (unstated; every socket joined the room) |
| C40 | First Night reactions | First Night theatre has the reaction pip with live floats. Snapshots, consent, reel and wall come in step 4. | reactions only as part of step 4 |
| C41 | End of film before Credits exist | In 2b the night ends on a minimal end view in the shell ("Back home"). Credits take its place in step 4. | Credits on night one |
| C42 | Consent on the Ticket before memories exist | Ticket order items 1, 2, 4, 5 ship in 2b; item 3 (consent toggle) ships with memories in step 4. | consent toggle in First Night ticket |
| C43 | Tailscale invitation for night one | Copy is written in 2b and kept in `ops/runbook.md` for night one. Settings → Invite setup shows it from step 5. | invitation only in Settings → Invite setup |
| C44 | Dare placement in the Order (d14) | Dares, their minimal Settings page and the dare list editor stay in Order step 4. | (taste, confirmed) |
| C45 | Design passes (d15) | Full design passes on every screen. Shotgun only on hero screens. | thin passes for non-hero screens |

## Order of work

### Step 0

Working rules for every step:
- [First Night] Work goes through `feature/*` or `fix/*` branches, merged into `main` with `--no-ff`. Commits and PRs carry no Co-Authored-By and no "Generated with" lines.
- [First Night] Visuals are reviewed as local HTML files opened from the `\\wsl.localhost` path. Hosted artifact links do not open in the owner's browser.
- [First Night] The laptop is the server. Everything stays private to the tailnet. No cloud.
- [First Night] The owner granted autonomy for recommended decisions. Taste-heavy calls stay reversible and are listed for him.
- [First Night] Gate per merge: `make check` + `npm run e2e` + the qa-tester agent, and `/build-check` READY_FOR_SHIP.
- [First Night] Builders and subagents implement only from this spec. First Night scope is exactly Order steps 2a and 2b. Anything not tagged [First Night] waits until after the First Night.
- [First Night] Design process for every screen (d15): hero screens (Theatre, Pause, Ticket + Curtain, Home wall, Credits) go through `/design-shotgun live` (2-5 coded variants, layout only; the owner picks one), then `/design-html` + `frontend-design`. Other screens are built from DESIGN.md with `frontend-design`. Every screen then gets `/design-review`, `design:ux-copy` and `design:accessibility-review`, plus `/qa worst-case` on long film titles and names.
- [First Night] T6: before any merge that touches theatre, shell or service-worker code, the owner runs the S13+ checklist (Step 3) on an iPhone as a short manual pass.

Owner start (see also "Owner-only steps"):
- [First Night] The owner sets a target date for the First Night in `docs/acceptance/first-night.md`. Work that does not fit before it moves after it.
- [First Night] The owner asks Jinane by message for her iOS version (Web Push needs iOS ≥ 16.4 in a home-screen app) and whether Tailscale is installed.
- [First Night] Her S1-S12 run happens at the first chance, by video call, on the `/lab` benches (on `/sync.html` until step 2a moves it). It does not wait for the real screens.

This spec:
- [First Night] `docs/plans/v1-spec.md` (this file) exists before step 1. Check: every Constraints bullet of the plan maps to a line here, and the dead-term grep over this file (outside the Conflict table) finds nothing.

Design system (owner reviews in a local HTML preview):
- [First Night] Run `/design-consultation` to produce `DESIGN.md` and `web/tokens.css` (CSS variables only; dark only, the cinema is dark). Starting identity: the approved sketch `design/our-cinema-sketch.html` (tungsten + rose on ink, Caprasimo + Familjen Grotesk). It must pass the workspace frontend-aesthetics rule (no generic, templated look).
- [First Night] DESIGN.md is written before any shotgun run and contains: the component list (ticket stub, face bubble, primary and quiet buttons, state banner, toast, sheet menu, chip, empty state); the type scale including subtitles; truncation and line-wrap rules for names and titles (ticket, stub, push copy); motion tokens.
- [First Night] DESIGN.md gives each generic component a cinema form as a taste brief: toast = marquee strip, sheet = projection-booth panel, chip = ticket punch, empty wall = empty frame with an outline stub.
- [First Night] DESIGN.md records orientation per screen (iOS cannot lock it): Way in, Home, Invite/lobby, Film Match, duel games, Ticket, Settings and Credits are upright. Theatre is sideways. Theatre and Pause have an upright fallback (film on top, faces below). The curtain runs in either orientation.
- [First Night] DESIGN.md holds the Theatre tiers, gesture map, Ticket order, Home order, aspect-ratio and safe-area rules, the copy voice rule and the full state × screen matrix (copy + action, both phones) as written in Steps 2b and 4.
- [First Night] Subtitle style lives in DESIGN.md: font, S/M/L size scale, line background, position rules.

Wave 0, real-film acceptance (owner, in parallel with the design system):
- [First Night] The owner copies one real film taller than 720p (1080p or more) with text subtitles (SRT sidecar or embedded text, not image subtitles) into `media/`. The app prepares it with the existing pipeline. If none is at hand, download Blender's *Tears of Steel* or *Sintel* (CC BY, 1080p, separate SRT files) into `media/` with its subtitles.
- [First Night] Play it 10 minutes on the owner's iPhone over 4G/5G with Wi-Fi off, and on the PC seat, using the bench `/sync.html`.
- [First Night] The bench samples `video.videoHeight` every 5 s (Safari plays HLS natively; main = source height, fallback = 720p) and logs it and each hold to `data/spike-log.jsonl`.
- [First Night] Optional aid: the bench also logs `cuechange` time vs `cue.startTime`. The screen recording stays the pass/fail check.
- [First Night] Subtitle check: screen-record the iPhone, pick 10 subtitle lines spread over the 10 minutes, compare each on-screen time with its cue start in the prepared `.vtt`. Pass: all 10 within 300 ms.
- [First Night] Pass also needs: main rendition in ≥ 90% of samples, ≤ 2 holds.
- [First Night] Real load: repeat the 10-minute run twice with the camera call up between the two seats, once normal and once forced through the TURN relay. Record total laptop upload (film + call) against the measured Mbps. If the peak is above two thirds of it, the owner decides before the First Night: cap the main bitrate, or the always-on box.
- [First Night] Also record (the design doc's Assignment): home upload speed (Mbps), laptop GPU, whether `tailscale status` shows the owner's phone direct or relay, whether BitLocker is on.
- [First Night] Results go to `docs/acceptance/real-film.md`. Commit its template first: source height, Mbps, GPU, direct/relay, BitLocker, 10 subtitle rows with delta, % main, holds, pass/fail.
- [First Night] Gate: a subtitle failure blocks Theatre screen work until fixed. A quality or holds failure does not block design work but must be fixed before the First Night.
- [First Night] `npm run spikelog` computes % main rendition and holds from `data/spike-log.jsonl`. It behaves like `nights`: no samples → exit 0 "No samples yet: play on /lab/sync.html first"; `--json`; `--strict`; a malformed line → stderr `file:line` warning, skipped. Unit test on a fixture.

### Step 1

No behavior change. The e2e suite stays green.
- [First Night] Move the client logic from `spike/*.js` into shared modules under `web/lib/`: WebSocket client, clock offset, player loader with hls.js fallback, call. No rewrite of the sync or call logic.
- [First Night] Keep one clock-offset algorithm: the best-RTT sample of 5 pings (`spike/spike.js:88`). The extraction removes any other.
- [First Night] `web/lib` uses `// @ts-check` with JSDoc types from `shared/`, checked by a new `tsconfig.web.json` (allowJs, checkJs, lib dom) inside `make check`.
- [First Night] The `/lab/` benches import `web/lib/` instead of keeping their own copy. One client stack.
- [First Night] `server/routes.ts` becomes the single route table. `ops/runbook.md` carries the same table (see "Routes"); a unit test checks the runbook table against `server/routes.ts`.
- [First Night] Root `README.md` points to `ops/runbook.md` and the route table.

### Step 2a

The one-page night shell, on the existing bench UI.
- [First Night] `/night` is one document. Its views: lobby → Film Match → duel → dare → ticket → curtain → theatre ⇄ pause → credits. It owns one WebSocket, one call and one `<video>`. The `<video>` element is kept for the whole night; only its `src` changes.
- [First Night] Separate pages exist only for Way in, Home, Settings, `/offline.html` and `/lab/*`.
- [First Night] The benches move under `/lab/`. Old paths keep working: `/sync.html` → 302 `/lab/sync.html`, `/night.html` → 302 `/night`. `ops/test-setup.sh` and the e2e specs change in the same commit, so installed home-screen apps and `/test-setup` keep working. A route test covers each redirect.
- [First Night] `/lab/sync.html` stays for good (device diagnosis; no Mac, no Web Inspector). Every other bench is removed once its real screen has e2e coverage.
- [First Night] Regression contract: the existing 10 e2e specs keep their meaning. Only selectors and paths change.
- [First Night] Sockets opened by Home or Settings connect with `role=home|settings` † and take no seat in the room and no night presence. Only the `/night` shell takes a seat. Unit test.
- [First Night] T1 soak e2e: the shell with call + video + WebSocket up for 20-30 minutes, one mid-film reconnect, no growth in listeners or timers.
- [First Night] All timings live in `server/constants.ts`. Client-side constants are served from it as `/config.js` (no hand-synced copy). `/config.js` exposes no owner-only values.
- [First Night] Config precedence for every override: env > `data/config.json` > `server/constants.ts`. Validated at boot. A bad value exits non-zero with key, value, allowed range, default and file path. `npm run restart` prints the effective overrides and their source, and the keep-awake tip.
- [First Night] `data/metrics` and `data/nights` derive from `DATA_DIR`.
- [First Night] Test controls: the server env var `OUR_CINEMA_E2E=1` (set by the e2e server, never by `npm start`) turns on `window.__ourCinemaTest` through `/config.js`. All test hooks live under that one namespace. With that flag only, `OUR_CINEMA_TIME_SCALE` shortens the long timers: 30 min invite expiry, 30 min away rule, 120 s prep stall, 30 s undo.
- [First Night] T7 guards: `OUR_CINEMA_E2E` and `OUR_CINEMA_TIME_SCALE` are ignored unless set by the e2e server; `/config.js` exposes no owner-only values; the time scale never touches room sync timing.
- [First Night] WebSocket upgrade is allowed only from `publicUrl` and localhost origins. Unit test.
- [First Night] `make check` fails on `innerHTML` in `web/` (grep check). All user text (names, titles, dares) is rendered with `textContent`.
- [First Night] Worktree builders: `ops/runbook.md` documents running a worktree with its own `PORT` and `DATA_DIR`, seeded by copying `identity.json` (and `config.json`) from the main `data/`. Target: two seats on `/night` in under 5 minutes.
- [First Night] The WebSocket rejection frame `{type:"rejected", for, code, detail}` exists from here for every new client message (codes in "Error codes"). The client shows a quiet chip and never waits forever. One unit test per message's rejection. `detail` never echoes dare text.

### Step 2b

The real First Night screens on the shell, plus the server work night one needs.

Night record and crash safety (server):
- [First Night] `server/nights/store.ts` is the only writer of `data/nights/<id>/night.json`: named operations, atomic tmp+rename, re-read and patch per write. Unit test with two racing writers.
- [First Night] Night ids come from the crypto random helper and are validated by `^[a-z0-9]{8,16}$` before any path is built. Unit test includes a `../` id.
- [First Night] `night.json` is written when the ticket is issued, whatever anyone consented to: film, date, both names, ticket, state, filmId, per-person consent, skip agreement. `screenedAt` is added when the curtain moves to screening. Night state was in memory only; this persistence is new work.
- [First Night] Practice duels never write `night.json` or metrics.
- [First Night] `night.json` and night records never hold tokens.
- [First Night] `data/nights` is created 0700, its files 0600.
- [First Night] One owner of night state: the night machine is the authority on the current night; the room's nightId is a copy. The room never resets the night. The only link is `onScreeningEnded(reason)` with reasons `film-ended`, `both-left`, `away-30min`, `ended-by-person` †, `back-to-lobby`. The `night.reset()` call inside the room's send wrapper (`server/index.ts:284`) is removed. Unit test per reason.
- [First Night] The room learns its night through `startScreening(filmId, nightId)`. `nightId` is kept in the saved session across a restart.
- [First Night] Session checkpoint: while a film is loaded, the room session is written atomically (tmp+rename) every 5 s and on every state change. It is no longer deleted at boot (`server/index.ts:273`) nor written only inside `restartServer()` (`:388`).
- [First Night] Boot reconcile: night.json says screening + session exists → resume paused at the session position. Night.json says screening + no session → Pause at the last metrics position, or the end view when there is none. Restart during the curtain → ticket view with "Take your seat" again. Unit test per case, including restart mid-screening (consent kept, end view reachable).
- [First Night] T2 e2e: SIGKILL during screening and during the curtain, then restart.

Minimal metrics log (server):
- [First Night] `data/metrics/<nightId>.jsonl`, outside the memories folder, written by the server, one JSON line per event with server time. No memories or wall action ever touches it.
- [First Night] Events: `ticket`, `curtain-open` (with `openAtMs`), `play-requested`, `playing-both`, `hold`, `away`, `return-to-face` (ms from her return to her face showing again), `reconnect`, `resync` (with `reason`), `seek-request`, `camera-connected`, `camera-lost`, `drift` (one sample per 5 s report, ms), `rendition` (one sample per 5 s report: the person and the picture height `videoHeight`), `sound-tap-needed`. Unit test per event.
- [First Night] The 5 s `report` message gains `videoHeight` (Safari plays HLS natively, so the picture height is the only sign of the rendition). Main rendition share per person = `rendition` samples at the main height ÷ all samples, read from the master playlist RESOLUTION; this is how the First Night measures "main rendition ≥ 90% of the time".
- [First Night] Start delay = `playing-both` − `play-requested`. Curtain-to-first-frame = first `playing-both` of the screening − `openAtMs`. Only `resync{reason:"manual"}` counts as a manual resync. Unit tests compute start delay, curtain-to-first-frame and drift p95 from a fixture.
- [First Night] The room emits events through an injected `onEvent` (the room stays pure). New instrumentation in `server/room` and `server/night`.
- [First Night] Screenings with no night (the `/lab/` bench) log to `data/metrics/unattached.jsonl`, rotated at 10 MB. Unit tests for the restart case and the unattached case.
- [First Night] Writes are best-effort and async: one ordered append queue per file (`fs.appendFile`), never blocking the 250 ms night tick or the 500 ms room tick. The first failure per night is logged with path and errno; dropped events are counted. Unit test: a throwing writer does not stop `startScreening` or playback.
- [First Night] Client telemetry (`client-playing`, `face-visible`, `camera-state`, `sound-tap-needed`) carries `serverTsMs`, `offsetMs`, `rttMs`. The server clamps `serverTsMs` to [receipt − 10 s, receipt] and logs each clamp. It validates ranges and drops events from people not in the current night (`NOT_IN_NIGHT`).
- [First Night] Night one is read from the raw JSONL. `npm run nights` comes in step 5.

Curtain and sound:
- [First Night] The curtain keeps `CURTAIN_MS` = 5000 (`server/night/night.ts`). When both have taken their seat, the server sends `openAtMs` = server now + 1500 ms and `curtainUntilMs` = `openAtMs` + 3500 ms. Each phone starts the 3.5 s opening animation at `openAtMs` on its corrected clock and goes to the theatre at `curtainUntilMs`. The bench's fixed 1500 ms `setTimeout` goes away.
- [First Night] A phone that gets the message after `openAtMs` starts at once, skipped ahead, so both finish together.
- [First Night] Each page records its opening start in server time at `window.__ourCinemaTest.curtainStartServerMs`.
- [First Night] Tests: unit test for `openAtMs`/`curtainUntilMs` in night.ts. E2e with one seat's clock skewed +800 ms (init script) asserts both start values within 300 ms, the measured offset on the skewed seat is about −800 ms, and one metrics timestamp is correct. T3: a late curtain phone (message held about 2 s) skips ahead; both within 300 ms.
- [First Night] The curtain has a reduced-motion crossfade with the same timing.
- [First Night] Sound unlock: inside the "Take your seat" tap, the shell's single `<video>` plays a short silent clip unmuted, then pauses. iPhone check: curtain → film with sound, no extra tap.
- [First Night] The theatre always has a designed "Tap for sound" fallback. Each use logs a `sound-tap-needed` metrics event.

Way in:
- [First Night] A guided sequence with skip and can't states: (1) open the link in Safari (in-app browsers and Chrome on iOS are detected → "open in Safari" steps); (2) Add to Home Screen steps with the Share icon drawn, installed detected via `display-mode: standalone`; (3) the installed app opens on her per-person `start_url` (existing); "Who are you?" + pair code framed as "show your ticket at the door", only if needed; (4) enable-notifications button (tap required on iOS); (5) camera/mic check with a mirror preview.
- [First Night] Designed states: invalid or revoked ticket link; notifications denied (path in the Settings app, iOS cannot re-prompt); camera/mic denied in the installed app.
- [First Night] Way in step 0 happens outside the app: the owner sends a designed invitation: install Tailscale, accept the invite, switch it on, then tap your ticket. The copy is written now and kept in `ops/runbook.md` for night one.

Landing:
- [First Night] `/` serves a minimal landing until the Home wall exists: the lobby entry with "Let's watch" and a pending invite card when there is one. Route test asserts it.

Invite and lobby (minimal, with the fast path):
- [First Night] Invite works in both directions. The push names the inviter: "Jinane wants to watch a film with you!". The invite push URL opens `/night`.
- [First Night] `ring()` returns and broadcasts the NotifyResult. The inviter sees "Invite sent · waiting for Jinane" only when `sent > 0`. `sent = 0` and `removed > 0` → "Jinane's notifications are off, so she won't get a ping. Text her or open the app together." `failed > 0` → "Couldn't reach her phone's notifications · tap to retry" (≤ 3 retries). The pending invite always shows on her landing. Unit/e2e: no subscription → never shown as sent.
- [First Night] The invite times out 30 minutes after sending if unanswered. The invitee can answer "Not tonight 🌙"; the inviter sees "Not tonight. Another time ♥". Designed states: both invite at once, invite expired after 30 min.
- [First Night] Fast path: an invite can carry a chosen film. It skips Film Match and the duel and goes straight to the ticket. The invite shows the film's poster and offers "pick something else", which opens the fast-path picker (Film Match from step 4).
- [First Night] "Skip the games" in the lobby: shows the partner's state ("Anas wants to skip · tap to agree"), can be withdrawn, and does nothing until both tap.
- [First Night] The fast-path picker marks films "ready now" vs "needs ~N min".
- [First Night] E2e: from invite to the film playing on both seats via the fast path.

Film preparing (ticket):
- [First Night] Prep starts as soon as the film is known: fast-path invite sent, a single Film Match match, or a duel winner.
- [First Night] When the film is not ready, the ticket shows "The projectionist is threading the reel" with progress and an estimate from the pipeline ("about 6 min"). It offers "say hi while the reel threads" (call view) or a practice duel. The curtain waits for ready.
- [First Night] Failure, or no progress for 120 s: both see "This film couldn't be prepared · the reel won't thread" with "pick another film". "Pick another film" is available the whole time the reel is threading.
- [First Night] The owner also sees detail: filmId, stage, ffmpeg exit code, prep log path, and runbook `#reel-wont-thread`.
- [First Night] Tests: the curtain does not open before prep is ready; failure state shown; unit test with a frozen progress feed.

Ticket:
- [First Night] The ticket is the full-screen waiting view until the curtain. Order: 1. the ticket (film, names, seat); 2. one primary "Take your seat" (the tap that primes sound); 3. the consent toggle (step 4); 4. a thin prep strip with "pick another film" as a quiet link; 5. Leave as a quiet corner action.
- [First Night] The turn-your-phone ask sits beside "Take your seat". The curtain never waits for rotation. The Theatre re-lays out on rotation with a 200 ms crossfade.
- [First Night] Partner waiting state: "Waiting for Jinane to take her seat". The curtain opens only when both have taken their seat.
- [First Night] Leave after the ticket is issued returns both to the lobby with a notice.

Theatre:
- [First Night] Visible by default: film, subtitles, partner face bubble. No debug numbers.
- [First Night] Tier 0, always present (d11): the partner bubble, a faint (ghosted) whisper thumb target and a reaction pip on the thumb edge. Each is one hold or one tap, never two. Whisper is a large thumb target on the side away from the notch.
- [First Night] Tier 1, on tap: the player bar (time bar, play/pause, CC, quality, Film sound). It hides after 3 s, never while a finger is down or a sheet is open.
- [First Night] Tier 2, the sheet menu: Resync, Leave, subtitle offset ("this phone only"), and owner controls (Restart cinema, back to lobby) set apart behind a confirmation and never rendered for her. "My face on/off" joins in step 4.
- [First Night] Own face: a small hideable mirror (about 12% of the short side). "Mute me" is a mic icon beside the own mirror, in the same place as on Pause.
- [First Night] Gesture map: tap on empty film toggles Tier 1. Tap on the bubble does nothing. Long-press-drag moves the bubble, which snaps to the four corners (about 22% of the short side); its corner is remembered per person; it moves clear of the time bar when controls show. Double-tap does nothing. No gestures in the bottom 20 px or at the side edges.
- [First Night] Never native fullscreen (`webkitEnterFullscreen` drops faces, subtitles and reactions). The immersive Theatre is the installed app. In a Safari tab it is a designed degraded mode with "open from your home screen".
- [First Night] Layout: everything within safe areas (standalone and Safari-tab heights specified). Faces and controls prefer the black-bar space when there is one. Subtitles sit on the picture's lower edge, or in the bottom bar when it is at least two lines tall. Subtitles stay clear of the bubble's corner and rise when controls show.
- [First Night] Upright fallback: film on top, faces below.

Player controls:
- [First Night] Play/pause goes through the room, never local. While playing the button sends `pause`. During a pause it sends `ready` and reads "Ready · waiting for Jinane" (never a dead play icon); the film resumes only when both are ready.
- [First Night] Time bar with elapsed and remaining. Seek is sent on release, not while dragging, as `seek-request{positionS}`. While playing, holding or preparing, the room re-prepares both phones at that position, so both jump together. During a pause the room moves the paused position, stays paused and clears both ready flags. Two seeks within 1 s: the last wins and is attributed.
- [First Night] CC button (subtitle icon) opens a sheet listing the film's languages read from `/films/<id>/subs/<lang>.vtt` (language names), plus Off, plus size S/M/L. A film with no subtitles shows "No subtitles for this film" and Off.
- [First Night] Subtitles are drawn by our own layer, not native `::cue`. Offset: steps of 0.1 s within ±5 s, per phone, in the Tier 2 sheet.
- [First Night] Subtitle language and size are per-person server preferences; the CC sheet and Settings write the same preference. A remembered language missing from a film falls back to Off for that film; the saved choice is kept.
- [First Night] Quality button shows the current rendition with its real label from the master playlist RESOLUTION. Choices: "Auto", the main label (e.g. "1080p"), "720p · data saver". The 720p choice is shown only once the 720p rendition exists and only when main is taller than 720p. "720p · data saver" loads the 720p rendition playlist directly (works with Safari's native HLS). Badge only off main: "720p · data saver" (chosen) or "720p · weak network" (Auto dropped to it).
- [First Night] Quality is remembered per device (local storage), so a 720p choice on cellular does not follow to another device.
- [First Night] Quality switch while playing, holding or preparing (d16): send `resync{reason:"quality"}` first; switch the source when the resulting `prepare` arrives, load at `positionS` and ack (stale acks are already guarded by `prepareId`). Both phones re-prepare at the current second (a brief "Getting ready" for both, about 1-3 s). No drift reports while the source is switching. There is no per-phone catch-up path. During a pause the phone only switches its own source.
- [First Night] Volume: on the PC a slider (`HTMLMediaElement.volume`). On iPhone a "Film sound" on/off toggle plus the hint "use the side buttons for volume", shown once per device (iOS ignores `volume` set from a page). A Web Audio gain slider only if her phone passes S4 without distortion; otherwise toggle + hint.
- [First Night] Film sound vs Mute me: Film sound = speaker icon on the player bar; Mute me = mic icon beside the own mirror. Off states differ in shape, not only colour. "Film sound" off always wins: the end of a whisper (ducking) never turns film sound back on.
- [First Night] Whisper while Film sound is off: the whisperer sees a "Jinane hears you" pulse; the partner sees the whisperer's bubble glow.
- [First Night] Attributed room actions on the other phone: "Anas jumped to 1:02:13", "Jinane is changing her picture quality · one moment", "Anas moved the film to 1:02:13 · tap I'm ready".
- [First Night] Metrics: a quality switch logs `resync{reason:"quality"}`; a seek logs a `seek-request` event; only the menu's Resync sends `resync{reason:"manual"}`.
- [First Night] Tests. E2e: CC switch changes the rendered cue language; quality switch keeps both phones in sync; seek from the bar moves both phones; seek during a pause stays paused; play during a pause only marks ready. Unit: `seek-request` in each room state; server preferences; subtitle layer (cue timing with offset, parse failure, missing language → Off). T5: two seeks within 1 s, a seek during hold, a quality switch during preparing.

Reactions, live only (snapshots come in step 4):
- [First Night] Reactions ♥ 😂 😭 from the reaction pip send `reaction{kind, reactionId}`. The server stamps night, person and film time (room anchor), keeps a reaction record and broadcasts the float. The float rises from the reactor's own tile on both screens (mine from my mirror, the partner's from their bubble).

Pause:
- [First Night] The film shrinks and both faces fill the screen. Mics open, except for a person who muted themself; Pause never re-opens a muted mic and shows each person's mic state clearly. "I'm ready" for each. It says why it paused (pause / away / left / hold).

Leaving and ending:
- [First Night] A person who leaves sees "You stepped out" with Rejoin (primary) and "End the night" (confirmation; ends it for the partner too). The partner sees "Jinane left the cinema" with Wait / Leave. The room's left/rejoin is used.
- [First Night] The night ends when both have left, the film ends, the 30-min away rule fires, someone confirms End the night, or the owner goes back to the lobby. Until Credits exist (step 4), the shell then shows a minimal end view with "Back home".
- [First Night] The owner sheet offers "back to lobby" without a restart, as the named reason `back-to-lobby`, with a test.

State × screen matrix (Theatre, Pause, Ticket, Invite), both phones:
- [First Night] Waiting for both ready: "Getting ready… waiting for Jinane".
- [First Night] Hold/buffering: "The film is catching up", no action.
- [First Night] Pause: who paused + "I'm ready".
- [First Night] Away: "Jinane stepped away, the film waits for her", with her last frame or initials in her face tile.
- [First Night] Left: as in Leaving above. "I'm ready" when the other has left shows "waiting for Jinane to come back".
- [First Night] Reconnecting mid-film: a "Reconnecting…" banner, auto-retry, no page change. After 20 s it escalates inside the shell to the cinema-closed copy (same wording as the offline page, Step 5).
- [First Night] Partner camera lost or off: initials tile + "camera off". Partner camera connecting. My camera/mic denied: inline fix steps.
- [First Night] First frame loading. Both away.
- [First Night] Restart in progress: the existing overlay, restyled.
- [First Night] Film ended → end view (Credits from step 4).

Copy, motion and access:
- [First Night] Per-person name variables everywhere (the invite works both ways).
- [First Night] Voice rule: cinema metaphor for ceremony and success. Problem states lead in plain words with the metaphor as an optional subline.
- [First Night] Reduced motion covers the curtain and reaction floats. No reliance on haptics.
- [First Night] VoiceOver labels on face tiles ("Jinane, camera on") and reaction buttons. A scrim under controls and subtitles keeps ≥ 4.5:1 contrast over bright frames. Targets ≥ 44 px.
- [First Night] Fonts: Caprasimo and Familjen Grotesk (OFL) self-hosted for the whole app. No Google Fonts requests.

Screen e2e (two browsers, `e2e/seats.ts`):
- [First Night] One spec per real screen flow: the whole night on the real screens, theatre controls, pause screen.

### Step 3 (First Night milestone)

- [First Night] Entry gate: her iPhone checks pass. S1-S12 on her iPhone (Safari tab and home-screen app), with pass/fail (design doc table), her iOS version (≥ 16.4) and whether `tailscale status` shows her phone direct or relay. S1 and S2 already passed on the owner's iPhone (`data/spike-log.jsonl`).
- [First Night] Plus the First Night part of S13+: curtain → sound without a tap; camera not re-prompted; the 720p rendition via native HLS; the iPhone film-sound fallback (S4 fails → toggle + hint).
- [First Night] Real push notifications on both iPhones from the home-screen app (iOS only delivers Web Push to installed apps).
- [First Night] Measure "the delay": tap Start/Ready to both films playing, and curtain opening to the first frame. Target ≤ 3 s on Wi-Fi.
- [First Night] `ops/runbook.md` gets a "First Night fallback" section: Jellyfin SyncPlay + FaceTime.
- [First Night] Then one real full-length night with Jinane.
- [First Night] Success criteria (design doc): a full-length film on her iPhone over her home Wi-Fi at the main rendition ≥ 90% of the time, ≤ 2 holds, zero manual resyncs; starts/resumes within 300 ms across phones; cameras connected the whole film; after a 30 s app switch the film is paused as away and her face is back within 5 s; she asks for another night. A night counts as asked again only when `askedAgainBy` is the partner.
- [First Night] Record in `docs/acceptance/first-night.md`: the metrics (from the raw JSONL), `askedAgain` (written there by the owner for night one), what she said, whether the Tailscale step bothered her, whether the cinema beat SyncPlay + FaceTime.
- [First Night] Re-order steps 4-5 from that debrief, ranking first what removes friction from a night (Tailscale, push, sound and camera prompts) before new features.

### Step 4

Film Match, nomination and duel screens, spicy dares, Home wall, Credits, reactions with snapshots (memories v1).

Invite, later parts:
- [after First Night] Doors: "now" or a chosen time today, in 15-minute steps. Accepted invites with a later time show a doors countdown lobby, and a reminder push goes out at doors time. The inviter can "remind her".
- [after First Night] Opening the app with no push shows the pending invite card on Home (above everything).

Film Match:
- [after First Night] Swipe deck with posters (Jellyfin/TMDB images): Not tonight / Yes / Only if we cuddle. "Only if we cuddle" counts as yes and shows 🫶 on the match card. Posters mark films already prepared.
- [after First Night] States: deck empty / no films ready; no match after the deck (→ nominations, as today); missing poster → title card in DESIGN.md type; long titles truncated per DESIGN.md; waiting for the partner to finish swiping; partner dropped; posters loading.
- [after First Night] "Pick something else" on a fast-path invite drops into Film Match.

Nomination and duel:
- [after First Night] Pick a nominee, then Quickdraw and Tug-of-War full screen. Tie → "Again!" replay. Start cue at a scheduled server time (existing). Loser copy "Popcorn's on you". A player leaving mid-game ends the duel with "Jinane left the game". Partner still loading at the start cue is designed.
- [after First Night] Reduced motion covers the Film Match swipe and duel animations.

Spicy dares (consent-first):
- [after First Night] A consequence mode for the duel, not a new game. Off by default. Each person has their own toggle per night in the lobby. The mode exists on a night only when both switched it on that night. "Dares are on tonight" shows only when both are on. The one who is on sees "Only on if you both turn it on", never who hasn't.
- [after First Night] Each person writes "dares I'd like my partner to do" (text only, max 140 characters). The partner sees that list and marks the ones they'd do ("I'd do this"). Editing a dare's text clears its mark. A cleared mark shows a quiet badge on the partner's dares section ("Anas changed 1 dare · look again"), never a push.
- [after First Night] Lists are stored per person in `data/dares/<personId>.json` and are readable only by their two owners. Dares never appear in logs, metrics or the spike log.
- [after First Night] The list editor lives in a minimal Settings page with only the dares section (d14). The rest of Settings follows in step 5.
- [after First Night] Draw: after a real night duel with a winner, the loser draws one dare at random from the winner's list among the dares the loser marked OK. No draw when the filtered list is empty ("No dares marked yet", shown to both), the duel ended tied or without a winner, the fast path or "skip the games" skipped the duel, or it is a practice duel.
- [after First Night] The dare is an intermission view in the shell between the duel result and the ticket (d13): the dare card, both faces large as on Pause, Done and Skip with equal weight, no timer, no "chicken" copy. The winner sees the same card. Draw reveal designed.
- [after First Night] The ticket is issued when the loser taps Done or Skip (`night-dare-done` / `night-dare-skip`), or when either switches the mode off. Any dare can be skipped with no penalty and no score effect. Either person can switch the mode off at any moment.
- [after First Night] Server: a new night state `dare` between `duel` and `ticket` in `shared/night-protocol.ts`. `night.json` saves both dares switches and the drawn dare's id. A restart during `dare` issues the ticket (the dare counts as skipped). Prep starts when the duel has a winner, so the dare does not delay the film.
- [after First Night] Dares happen before the theatre, so no snapshot can be taken during one. The app never takes, sends or stores photos or videos for dares. Dares are done live on the existing camera call or not at all. Nothing of the call is recorded.
- [after First Night] Tests. Unit: no draw unless both opted in tonight; the filter respects the loser's OK marks; edit clears the mark; no draw in each excluded case; skip has no effect on scores; ticket issued after done / skip / mode off; the `dare` state with both switches and the drawn id saved; restart during `dare` issues the ticket; prep starts on a winner; lists readable only by their two owners; a fake logger shows dare payloads never reach logs or the spike log. T2: SIGKILL during `dare`, then restart.

Consent:
- [after First Night] Each person opts in once per night on the Ticket (item 3): "Keep my face at tonight's reactions?" as an inline toggle with the partner's answer ("Anas said yes"). It never holds the 5 s curtain. No answer means no.
- [after First Night] The consent copy says faces stay on Anas's laptop, never online.
- [after First Night] Either person can switch it on or off later from the "my face on/off" chip in the Theatre sheet. It applies from then on. After a silent no, the first reaction offers once "Faces off tonight · turn on".
- [after First Night] Unit test: snapshots before opt-in are refused.

Snapshots:
- [after First Night] On a reaction tap, a phone that opted in snapshots its own camera at that film time (canvas JPEG, 640 px long side, quality 0.7) and uploads it to `POST /api/reactions/<reactionId>` (a client-generated id). The server resolves the night from the reaction record, so late retries after the night ends still dedupe on (nightId, personId, reactionId). On timeout the client retries once with the same id.
- [after First Night] At most one snapshot per person per 10 s, enforced by the server (429, never a 2xx for a dropped snapshot) and mirrored by the client. Faster taps still float but take no snapshot. Refused uploads do not use the 10 s window.
- [after First Night] The saving dot sits on the reactor's own mirror. A snapshot has no other visible capture effect. A definitive refusal shows a small "not kept" chip, never a modal.
- [after First Night] Upload checks in this order: auth (header only) → the reaction record exists and is this person's → dedupe (existing reactionId returns the original 2xx) → `MEMORIES_DELETE_PENDING` 409 / `MEMORIES_DELETED` 410 → consent 403 (checked on receipt) → rate limit 429 → `Content-Type: image/jpeg` 400 → streaming `readBuffer(req, limit)` cap of 512 KB, 413 early → JPEG magic bytes 400 → disk 507 → atomic write. No body byte is read before the checks that need no body.
- [after First Night] Errors are `application/problem+json` with stable codes (see "Error codes"). The client maps codes to copy.
- [after First Night] The client never sends a night id or a file name.
- [after First Night] Tests. Unit: byte round-trip; the order table; retry-after-timeout returns 2xx; upload during pending delete (409); upload after delete (410) in both completion orders; consent switched off in flight; no consent 403; rate limit; a `../` id. T4: upload with an old reactionId after the night ends.

Film frames (one-sided consent):
- [after First Night] If only one person consented, only that person's faces are kept. The reel shows the film frame on the other side, grabbed by the server with ffmpeg when the reaction arrives, into `data/nights/<id>/frames/` (survives the 14-day film cleanup). Grab only when a side has no snapshot.
- [after First Night] Grab queue: concurrency 1, 10 s kill timeout, at most one grab per side per 10 s, capped at 20 with dropped grabs logged. Film time computed and clamped by the server from the room anchor (0..duration). ffmpeg reads the media playlist (`-ss t -i main.m3u8`).
- [after First Night] A delete cancels queued grabs for its night. The writer re-checks `pendingDeleteAt` / `memoriesDeletedAt` before the atomic rename.
- [after First Night] A failure logs a `frame-grab-failed` metrics event (nightId, filmId, film time, ffmpeg exit code, last stderr lines). The reel shows a distinct "this frame couldn't be grabbed" tile.
- [after First Night] Tests. Unit: rate limit, consent filter, the frame-grab command, the failure branch. T4: delete while a grab is queued or running.

Media:
- [after First Night] `GET /api/nights/<id>/media/<file>`: person auth; both segments regex-validated (server-generated names) and `safeJoin`; `Content-Type: image/jpeg`, `X-Content-Type-Options: nosniff`, `Cache-Control: private, no-store`; 404 after `memoriesDeletedAt`. Unit test with `../` in both segments.

Disk floor:
- [after First Night] Memories respect a free-space floor: `MEMORIES_MIN_FREE_BYTES`, default = the prep floor (`server/prep/retention.ts` MIN_FREE_BYTES = 20 GiB). Free space via `statfs`, cached 5 s. Below it, uploads get `MEMORIES_DISK_FULL` 507, never dropped silently.
- [after First Night] Her notice says memories are paused tonight, asks nothing of her and blames no one. The owner's notice carries numbers and the command: "12.3 GB free, needs 20 GB: free space in media/ or wait for the 14-day cleanup", naming `du -sh media/* data/films/* | sort -h` and the prep cache path. Placement in the Theatre designed. Unit test with a fake disk.

Credits:
- [after First Night] Opens when the night ends (see Leaving). Reaction reel: both faces side by side at each reaction moment, then the ticket stub joins the wall.
- [after First Night] Designed: empty reel ("No faces kept tonight" with the stub), zero-reaction reel, reel assembling while frames are grabbed, failed frames, deep link to a night whose memories were deleted.
- [after First Night] `/credits/<nightId>` opens the shell on the credits view of a past night.
- [after First Night] After the reel, "Book the next one ♥" for either person (d12). It opens a picker (tomorrow, this weekend, soon). The partner gets "Jinane wants another night ♥". The stub gets an "encore" mark. `askedAgain`, `askedAgainBy` and `askedAgainAt` are recorded through the night store as a side effect. Unit test: askedAgain set from the credits action.

Home wall:
- [after First Night] Order: a pending invite card sits above everything and takes the place of Let's watch; otherwise partner presence, Let's watch (primary), then the wall with its stats as caption. Settings and Play a game are quiet.
- [after First Night] Presence: "here now" / "in the app" / "away", with a small dot and her name. Partner offline designed.
- [after First Night] The wall shows ticket stubs of nights with `screenedAt`. Ticketed-but-unscreened nights are not shown and not counted. Stats: nights together (screened nights), films watched (distinct films across screened nights). Unit tests for both counts and for "ticket without screening is not counted"; the home e2e shows the stats.
- [after First Night] Empty wall: "Your first ticket goes here" with Let's watch as the primary action. 30+ stubs group by month.
- [after First Night] Tapping a stub opens its credits. "Delete tonight's memories" and "Remove from the wall" live in a stub sheet (long-press or ⋯).

Delete:
- [after First Night] Either person may delete. "Delete tonight's memories": a confirmation sheet, then a 30 s undo before files are deleted. The undo shows on the stub too ("Clearing in 24 s · Undo"). It removes snapshots and film frames and keeps the stub.
- [after First Night] "Remove from the wall": a confirmation, then the night record goes too and the counts update. Refused with 409 `NIGHT_LIVE` † during a live night or its Credits.
- [after First Night] Neither action touches `data/metrics/`.
- [after First Night] The other person gets a notice that says who did it: "Jinane cleared tonight's memories; the ticket stays on the wall". A failed notification never undoes the delete and is shown on the other person's next Home load.
- [after First Night] The undo survives restarts: `pendingDeleteAt` is persisted on night.json and finished on boot when past due. Files are deleted first, then `memoriesDeletedAt` is set (idempotent, retryable). Later uploads are refused.
- [after First Night] Tests. Unit with files on disk: delete rows + files, notify, restart mid-undo, partial unlink. E2e: delete a night.

Memories tests:
- [after First Night] E2e: reactions → credits reel; consent off = no snapshot saved; delete a night; the home stats.
- [after First Night] S13+ v1 part on iPhone: canvas JPEG snapshot in the installed app.

### Step 5

Settings, Cinema closed, `npm run nights`, and the ops tools.

Settings:
- [after First Night] Full Settings page: names, invite setup (the designed Tailscale invitation, Step 2b copy), notifications, pair code, subtitle size (same preference as the CC sheet), dares section, and owner-only Restart cinema set apart behind a confirmation.

Cinema closed (service worker):
- [after First Night] `web/sw.js` is served at `/sw.js` instead of `spike/sw.js` (same scope `/`; the server's `swFile` points to it). It keeps the Web Push and notification-click handlers unchanged (unit test that both are still registered; existing notify tests stay green).
- [after First Night] Its fetch handler handles only navigations (`request.mode === "navigate"`), with `fetch(event.request)` so redirects work. Everything else passes through untouched: `/films/`, `/media/`, `/api/`, `/vendor/` and the WebSocket. Unit test that non-navigation requests (e.g. `/films/x/main.m3u8`, `/api/me`) are not handled.
- [after First Night] Network-first with a 4 s timeout. A network error goes straight to the closed page. On the timeout the page says "The cinema is slow, still trying…", polls and reloads itself when the server answers; after 15 s with no answer it shows the closed copy. A 5xx shows a "The cinema is having trouble" variant with the same retry.
- [after First Night] Fallback responses: `new Response(body, {status: 503, headers: {"X-Our-Cinema-Offline": "network|timeout|http-5xx", "Cache-Control": "no-store"}})`. The "having trouble" variant keeps the server's own 5xx status. Never a 200 for a failed navigation.
- [after First Night] The offline page and its assets are precached in a versioned cache (version = hash of the offline assets, injected when `/sw.js` is served; old versions deleted on activate). `/offline.html` and its assets are public in `accessFor`, self-contained (self-hosted or inline fonts) and never a token-bearing response.
- [after First Night] Her copy: "1. Open the Tailscale app and switch it on. 2. Still closed? Anas's laptop is asleep." with a one-tap "Text Anas" (`sms:` link) and a visible "checking again in 10 s". Owner variant: "Your laptop is asleep or Tailscale is off on this phone", no sms link.
- [after First Night] `ownerPhone` (optional, `data/config.json`) is never baked into `/offline.html`. The app stores it in the worker's IndexedDB after login and the page reads it from there. The link is hidden when it is absent.
- [after First Night] The page polls every 10 s for 5 minutes, then every 60 s, and reloads the app when the server answers.
- [after First Night] 5xx correlation: the server sets `X-Request-Id` on every 5xx and logs the stack under it. The owner variant of "having trouble" shows the id and runbook `#cinema-having-trouble`; her variant never does.
- [after First Night] `unreachable` reports: each closed or slow showing is recorded with a reason code (timeout | network | http-5xx) and the request id when there is one, in the worker's IndexedDB (last 50). After recovery they go to `POST /api/unreachable` (auth, body cap, validated reason codes). The worker clears the queue on 2xx or any 4xx except 429, keeps it on 5xx or network error, and gives up after 5 attempts.
- [after First Night] The server writes them to `data/metrics/unreachable.jsonl` only. A lost night = ≥ 1 unreachable report followed by no ticket within 2 h.
- [after First Night] The IndexedDB queue and `ownerPhone` are best-effort (iOS may evict). The runbook says so.
- [after First Night] SW e2e: starts its own server on its own port through a start/stop helper in `e2e/seats.ts` (the shared e2e server keeps running). Register the worker, load once, stop that server, reload → offline page shown with the 503 and the header, restart → the page recovers on its own.
- [after First Night] S13+ v1 part on iPhone: installed-app offline page and recovery.

Kill switch:
- [after First Night] `npm run sw:kill` writes a flag under `DATA_DIR`, is idempotent and prints "kill switch ON: open the app once on each phone, then run `npm run sw:restore`". While it is on, `/sw.js` is a passthrough worker: push and notification-click handlers, no fetch handler, `skipWaiting` + `clients.claim`. `npm run restart` prints a loud banner while the flag is on. `ops/sw-kill.js` implements it.
- [after First Night] Full unregister is a documented last resort, with the runbook step "re-enable notifications inside the installed app" (iOS needs a tap).

`npm run nights` (owner CLI, no web page):
- [after First Night] Lists all nights; `npm run nights -- <nightId>` shows one; `--json` gives machine output with `schemaVersion`. Per night: start delay, curtain-to-first-frame, holds, drift p95, away pauses and return-to-face times, manual resyncs, camera losses, reconnects, `frame-grab-failed` count, dropped-events count, `askedAgain` with who asked. It also prints the monthly lost-night count and the size of `unattached.jsonl`.
- [after First Night] Honours `DATA_DIR`. Never prompts. No data → exit 0 "No nights yet: run a screening first." Missing `DATA_DIR` → exit 1 with the path. Malformed line → stderr `file:line` warning, skipped (exit 1 only with `--strict`). A night with dropped events shows "incomplete (N events dropped)"; `--strict` exits non-zero. Unknown night id → exit 1 "night <id> not found; list ids with `npm run nights`". Unknown flag or subcommand → exit 2 with usage. No tokens in output.
- [after First Night] `npm run nights -- asked-again <nightId> [--unset] [--by <name>]`: non-interactive, idempotent, safe to retry. Writes over HTTP to an owner-only endpoint, never the file. URL from `PORT`, then `config.publicUrl` (same rule as `server/tickets.ts:17-18`), `--url` override. The owner token is read from `DATA_DIR/identity.json` and sent in a header, never in argv or the URL. `--by` sets `askedAgainBy` (default: the owner). Server down → exit 3 "cinema server not running at <url>; start it with `npm run restart`, then re-run". HTTP error → exit 1 with status and problem `code`.
- [after First Night] `npm run nights -- regrab <nightId>` retries failed frame grabs (over the same owner HTTP path †) while the prepared film still exists; otherwise it says "film cleaned up after 14 days; frame cannot be regrabbed".
- [after First Night] Unit tests on a fixture for every computation and exit path.

Prep retry:
- [after First Night] Owner "retry prep" action on the ticket and `npm run prep -- retry <filmId>` (over the owner HTTP path †). Runbook `#reel-wont-thread` gives the command.

Runbook (`ops/runbook.md`):
- [after First Night] Route table; error codes with a sample problem+json body per code; a curl for `/api/reactions/<reactionId>`; an annotated `data/config.json` with every key and default; a JSON example of each new protocol message. Unit test: every error code has an existing runbook anchor.
- [after First Night] `npm run nights` with an example output and targets; `npm run -s nights -- --json` for pipes; the disk-full notices; the cinema-closed reports; the kill switch; the worktree setup; best-effort storage.

Privacy check:
- [after First Night] Unit test that `.gitignore` covers `data/` (it does today, `.gitignore:3`).

### Step 6 (v1.1)

- [after First Night] "Us" track: a cue list per night. `data/nights/<id>/us.json` is the source of truth; the WebVTT `kind="metadata"` file is generated from it on request. Shown as an option next to subtitles on a rewatch; it replays the reactions and snapshots at their second. Rewatch picker: which past night's track (default most recent). The Credits "Us" toggle comes with it.
- [after First Night] Whisper audio clips: recorded only if both consented, on their own consent line separate from faces. Stored per night, deleted with it.
- [after First Night] From v1.1, "Delete tonight's memories" also removes whisper clips and `us.json`.

## Protocol delta

Changes to `shared/protocol.ts` (room) and `shared/night-protocol.ts` (night). New fields carry unit suffixes (`Ms`, `S`). Identity is never taken from a message body; the server uses the socket's person. Each client message below can be refused with a `rejected` frame.

Client → server:

| Message | Fields | File | Notes | Step |
|---|---|---|---|---|
| `seek-request` | `positionS: number` | protocol.ts | Sent on release. Room re-prepares both, or moves the paused position and clears both ready flags. | 2b |
| `resync` (changed) | `reason: "manual" \| "quality"` | protocol.ts | Was `{type:"resync"}`. Only `manual` counts in metrics. | 2b |
| `report` (changed) | adds `videoHeight` | protocol.ts | Feeds the `rendition` metrics event (main rendition share on the First Night). | 2a |
| `client-playing` | `serverTsMs, offsetMs, rttMs` | protocol.ts | This phone is playing. Server clamps `serverTsMs`. | 2b |
| `face-visible` | `serverTsMs, offsetMs, rttMs` | protocol.ts | The sender now sees the partner's face. No personId. Feeds `return-to-face`. | 2b |
| `camera-state` | `state: "connected" \| "lost", serverTsMs, offsetMs, rttMs` | protocol.ts | Feeds `camera-connected` / `camera-lost`. | 2b |
| `sound-tap-needed` † | `serverTsMs, offsetMs, rttMs` | protocol.ts | The "Tap for sound" fallback was shown. | 2b |
| `reaction` | `kind: "heart" \| "laugh" \| "cry"` †, `reactionId: string` | protocol.ts | Server stamps night, person, film time; keeps a record; broadcasts. | 2b |
| `prefs-get` † | none | protocol.ts | Asks for this person's preferences. | 2b |
| `prefs-set` † | `subtitleLang?: string \| "off"`, `subtitleSize?: "S" \| "M" \| "L"` | protocol.ts | Per person, on the server. | 2b |
| `night-call` (changed) | `filmId?: string`, `doorsAtMs?: number` | night-protocol.ts | Invite; `filmId` = fast path; `doorsAtMs` from step 4. | 2b |
| `night-decline` † | none | night-protocol.ts | "Not tonight 🌙". | 2b |
| `night-invite-retry` † | none | night-protocol.ts | "Tap to retry" (≤ 3) and, from step 4, "remind her". | 2b |
| `night-skip` | `agree: boolean` | night-protocol.ts | Skip the games: agree or withdraw. | 2b |
| `night-seat` † | none | night-protocol.ts | "Take your seat". | 2b |
| `night-pick-another` † | `filmId?: string` | night-protocol.ts | Back to the picker, or a new film. | 2b |
| `night-end` † | none | night-protocol.ts | "End the night" (after confirmation). | 2b |
| `night-back-to-lobby` † | none | night-protocol.ts | Owner only. | 2b |
| `night-consent` | `on: boolean` | night-protocol.ts | "Keep my face at tonight's reactions?" / "my face on/off". | 4 |
| `night-dares` | `on: boolean` | night-protocol.ts | This person's dares switch for tonight. | 4 |
| `night-dare-done` | none | night-protocol.ts | Loser only. | 4 |
| `night-dare-skip` | none | night-protocol.ts | Loser only. | 4 |
| `dare-list-set` † | `dares: {dareId?: string, text: string}[]` | night-protocol.ts | Own list; text ≤ 140 chars. Editing a text clears its mark. | 4 |
| `dare-mark` | `dareId: string, ok: boolean` | night-protocol.ts | Mark on the partner's list. | 4 |

Server → client:

| Message | Fields | File | Notes | Step |
|---|---|---|---|---|
| `rejected` | `for: string, code: string, detail?: object` | protocol.ts | Codes in "Error codes". `detail` never echoes dare text. | 2a |
| `prepare` (unchanged) | existing | protocol.ts | A quality switch waits for this before changing source. | 2b |
| `reaction` | `kind, reactionId, personId, filmTimeS` | protocol.ts | The float, to both. | 2b |
| `prefs` † | `subtitleLang: string \| "off", subtitleSize: "S" \| "M" \| "L"` | protocol.ts | Sent after `hello` and after each set. | 2b |
| `night` snapshot (changed) | adds `openAtMs`, `curtainUntilMs`; `seated: string[]` †; `skip: {agreed: string[]}`; `invite: {from, filmId?, doorsAtMs?, sentAtMs, declined?: boolean}`; ticket adds `etaS`, `stalled: boolean`, owner-only `ownerDetail: {filmId, stage, exitCode, logPath}`; `consent: Record<personId, boolean>` (4); `dares: {mineOn: boolean, bothOn: boolean}` (4); `endReason` | night-protocol.ts | Per-person snapshot. Never says who has not switched dares on. `curtainUntil` stays as an alias only if renaming breaks e2e. | 2b |
| `night-invite-result` † | `sent, removed, failed` | night-protocol.ts | NotifyResult, to the inviter. | 2b |
| `night-prep` † | `progress, etaS, state: "preparing" \| "ready" \| "failed" \| "stalled"` | night-protocol.ts | Prep progress, failed, stalled (no progress for 120 s). | 2b |
| `night-dare` † | `dareId, text, loserId, winnerId` or `none: "no-dares-marked"` | night-protocol.ts | Draw result, to both. | 4 |
| `dares` † | `mine: {dareId, text, partnerOk: boolean}[]`, `partners: {dareId, text, myOk: boolean, changed: boolean}[]` | night-protocol.ts | Only to the two owners. `changed` drives the quiet badge. | 4 |
| `memories-notice` † | `nightId, byPersonId, action: "cleared" \| "removed", atMs` | night-protocol.ts | Memories-deleted notice. Undelivered notices show on the next Home load. | 4 |
| `night-asked-again` † | `nightId, byPersonId, atMs` | night-protocol.ts | "Jinane wants another night ♥". | 4 |

Night states (`NightState`): add `dare` between `duel` and `ticket` (step 4).

## Routes

`server/routes.ts` is the single table; `ops/runbook.md` mirrors it (unit test).

| Screen or resource | Path | Owner-only | Old path redirecting to it | Step |
|---|---|---|---|---|
| Way in (ticket link) | `/join/<token>` | no | none | 2b (restyle) |
| Who are you / pair code | `/who` | no | none | 2b (restyle) |
| Home (landing, then wall) | `/` | no | none (the old bench index moves to `/lab/`) | 2b landing, 4 wall |
| Night shell (lobby, Film Match, duel, dare, ticket, curtain, theatre, pause, credits) | `/night` | no (owner controls inside) | `/night.html` → 302 | 2a |
| Credits deep link | `/credits/<nightId>` (serves the shell) | no | none | 4 |
| Settings | `/settings` | no (owner sections hidden for her) | none | 4 minimal, 5 full |
| Invite setup | `/setup` | yes | none | existing; step 5 restyle |
| Cinema closed | `/offline.html` | public | none | 5 |
| Service worker | `/sw.js` | public | none | `web/sw.js` from 5 |
| Client constants | `/config.js` | no owner-only values | none | 2a |
| Benches | `/lab/*` | no | `/sync.html` → 302 `/lab/sync.html` | 2a |
| Reaction snapshot | `POST /api/reactions/<reactionId>` | no | none | 4 |
| Night media | `GET /api/nights/<id>/media/<file>` | no | none | 4 |
| Memories delete, undo, remove from wall | `POST /api/nights/<id>/clear`, `POST /api/nights/<id>/clear/undo`, `POST /api/nights/<id>/remove` † | no | none | 4 |
| Book the next one | `POST /api/nights/<id>/book-next` † | no | none | 4 |
| Unreachable reports | `POST /api/unreachable` | no | none | 5 |
| asked-again (CLI) | `POST /api/owner/nights/<id>/asked-again` † | yes | none | 5 |
| Frame regrab (CLI) | `POST /api/owner/nights/<id>/regrab` † | yes | none | 5 |
| Prep retry (CLI and ticket) | `POST /api/owner/prep/<filmId>/retry` † | yes | none | 5 |
| Restart cinema | `POST /api/restart` | yes | none | existing |

The invite push URL opens `/night`.

## Error codes

HTTP errors are `application/problem+json` with `type` = the runbook anchor URL (`ops/runbook.md#<anchor>`), `title`, `status`, `code`, and the extra fields listed. Each code has a runbook anchor with a sample body (unit test).

| Code | Status | Where | Extra fields | Runbook anchor |
|---|---|---|---|---|
| `REACTION_UNAUTHORIZED` | 401 | `POST /api/reactions/<id>` | none | `#reaction-unauthorized` |
| `REACTION_NO_NIGHT` | 409 | same | none (unknown reactionId, or not this person's) | `#reaction-no-night` |
| `MEMORIES_DELETE_PENDING` | 409 | same | `pendingDeleteAt` | `#memories-delete-pending` |
| `MEMORIES_DELETED` | 410 | same | none | `#memories-deleted` |
| `REACTION_NO_CONSENT` | 403 | same | none | `#reaction-no-consent` |
| `REACTION_RATE_LIMITED` | 429 | same | `Retry-After` header | `#reaction-rate-limited` |
| `REACTION_NOT_JPEG` | 400 | same (Content-Type or magic bytes) | none | `#reaction-not-jpeg` |
| `REACTION_TOO_LARGE` | 413 | same | none | `#reaction-too-large` |
| `MEMORIES_DISK_FULL` | 507 | same | `freeBytes`, `floorBytes` | `#memories-disk-full` |
| `REACTION_STORE_FAILED` | 500 | same | `traceId` (stack logged under it) | `#reaction-store-failed` |
| `NIGHT_LIVE` † | 409 | `POST /api/nights/<id>/remove` | none | `#night-live` |
| `UNREACHABLE_BAD_REASON` | 400 | `POST /api/unreachable` | none | `#unreachable-bad-reason` |
| `UNREACHABLE_TOO_LARGE` | 413 | same | none | `#unreachable-too-large` |
| `UNAUTHORIZED` | 401 | `POST /api/unreachable`, owner endpoints | none | `#unauthorized` |
| `NIGHT_NOT_FOUND` † | 404 | owner night endpoints | none | `#night-not-found` |

The reaction codes sit under the runbook section `#reaction-errors`. Every 5xx also carries `X-Request-Id`; the owner's "having trouble" page links `#cinema-having-trouble`. Prep failure links `#reel-wont-thread`.

Service worker fallbacks: status 503 (or the server's own 5xx for "having trouble"), header `X-Our-Cinema-Offline: network | timeout | http-5xx`, `Cache-Control: no-store`.

WebSocket rejections: `{type:"rejected", for: <msgType>, code, detail}`. Anchor section `#ws-rejections`.

| Code | Sent for | `detail` |
|---|---|---|
| `SEEK_OUT_OF_RANGE` | `seek-request` | `{minS, maxS}` |
| `WRONG_STATE` | any message outside its state | `{state}` |
| `NOT_IN_NIGHT` | night messages, telemetry, `reaction` from someone not in the current night | none |
| `NOT_LOSER` | `night-dare-done`, `night-dare-skip` | none |
| `NOT_OWNER` † | `night-back-to-lobby` | none |
| `UNKNOWN_LANGUAGE` | `prefs-set` | `{available}` |
| `BAD_MESSAGE` † | a missing or out-of-range field | `{field}` |
| `DARE_TOO_LONG` † | `dare-list-set` | `{maxChars: 140}` |
| `UNKNOWN_DARE` † | `dare-mark` | none |

CLI exit codes (`npm run nights`, `spikelog`): 0 ok or no data; 1 error, unknown night, missing `DATA_DIR`, HTTP error (prints status and problem `code`), `--strict` with skipped lines or dropped events; 2 unknown flag or subcommand (prints usage); 3 server not running (asked-again, regrab).

## Constants and config

Precedence for every override: env > `data/config.json` > `server/constants.ts`. Validated at boot; a bad value exits non-zero with key, value, allowed range, default and file path. `npm run restart` prints the effective overrides and their source. Key names marked † are set here.

Overridable:

| Value | Default | Env | `data/config.json` key |
|---|---|---|---|
| Server port | existing | `PORT` | none |
| Data folder | `data/` | `DATA_DIR` | none |
| Public URL | existing | none | `publicUrl` |
| Owner phone for "Text Anas" | unset (link hidden) | none | `ownerPhone` |
| openAt lead | 1500 ms | `OUR_CINEMA_OPEN_AT_LEAD_MS` † | `openAtLeadMs` † |
| SW navigation timeout | 4000 ms | `OUR_CINEMA_SW_TIMEOUT_MS` † | `swTimeoutMs` † |
| Memories free-space floor | = prep floor, 20 GiB | `MEMORIES_MIN_FREE_BYTES` | `memoriesMinFreeBytes` † |
| e2e test mode | off | `OUR_CINEMA_E2E=1` (e2e server only) | none |
| Long-timer scale | 1 | `OUR_CINEMA_TIME_SCALE` (only with `OUR_CINEMA_E2E`) | none |

Fixed in `server/constants.ts` (served to clients through `/config.js` where the client needs them):

| Value | Setting |
|---|---|
| Curtain total (`CURTAIN_MS`) | 5000 ms |
| Curtain animation | 3500 ms (`curtainUntilMs` = `openAtMs` + 3500) |
| Rotation crossfade | 200 ms |
| Tier 1 controls auto-hide | 3 s (not while a finger is down or a sheet is open) |
| Two seeks collapse window | 1 s (last wins) |
| Subtitle offset | step 0.1 s, range ±5 s |
| SW slow → closed copy | 15 s |
| Offline page polling | 10 s for 5 minutes, then 60 s |
| In-shell reconnect escalation | 20 s |
| Snapshot | canvas JPEG, 640 px long side, quality 0.7 |
| Snapshot rate | 1 per person per 10 s |
| Upload cap | 512 KB |
| Disk floor `statfs` cache | 5 s |
| Delete undo | 30 s |
| Invite timeout | 30 min (scaled in e2e) |
| Invite push retries | ≤ 3 |
| Doors picker | 15-minute steps, today |
| Prep stall | 120 s without progress (scaled in e2e) |
| Away by silence | 10 s (existing) |
| Away rule ends the night | 30 min (scaled in e2e) |
| Film retention | 14 days (existing) |
| Session checkpoint | every 5 s and on every state change |
| Client time clamp | [receipt − 10 s, receipt] |
| Frame grab | concurrency 1, kill after 10 s, 1 per side per 10 s, queue cap 20 |
| `unattached.jsonl` rotation | 10 MB |
| Night tick / room tick | 250 ms / 500 ms (existing; never blocked) |
| Drift sample | one per 5 s report |
| unreachable queue | last 50, give up after 5 attempts |
| Lost night | ≥ 1 unreachable report, then no ticket within 2 h |
| Dare text | ≤ 140 characters |
| Stub grouping | by month from 30 stubs |
| Night id | `^[a-z0-9]{8,16}$` |
| File modes | `data/nights` 0700, files 0600 |
| Bubble / own mirror | about 22% / 12% of the short side |
| No-gesture zones | bottom 20 px and side edges |
| Touch target / contrast | ≥ 44 px / ≥ 4.5:1 |

Targets and test values:

| Value | Setting |
|---|---|
| Curtain sync across phones | within 300 ms (e2e skew +800 ms; T3 holds a message about 2 s) |
| Start/resume across phones | within 300 ms |
| "The delay" | ≤ 3 s on Wi-Fi |
| Return to face | ≤ 5 s after a 30 s app switch |
| Main rendition / holds | ≥ 90% / ≤ 2 per film |
| Wave 0 subtitles | 10 lines, each within 300 ms |
| Wave 0 bench sampling | every 5 s |
| Real load decision | peak upload > 2/3 of measured Mbps |
| Soak test | 20-30 min |
| Builder setup | two seats on `/night` in < 5 min |
| iOS for Web Push | ≥ 16.4, installed app |

## Owner-only steps

Things only the owner can do. Builders do not wait on them unless a step gate says so.
- Set the First Night target date in `docs/acceptance/first-night.md` (Step 0).
- Ask Jinane by message for her iOS version and whether Tailscale is installed (Step 0).
- Run her S1-S12 checks with her by video call on the `/lab` benches at the first chance, then the First Night part of S13+ (Step 3 gate).
- Run Wave 0 on his own iPhone over cellular with Wi-Fi off, plus the PC seat; do the subtitle screen-recording check; run the two real-load repeats (one through TURN) (Step 0).
- Record the Assignment results: upload Mbps, laptop GPU, his phone's direct/relay status, and whether BitLocker is on (Step 0).
- Decide, if the real-load peak is above two thirds of upload, between capping the main bitrate and the always-on box, before the First Night.
- Review DESIGN.md and tokens in a local HTML preview; pick one shotgun variant per hero screen.
- Run the T6 S13+ checklist on an iPhone before merges that touch theatre, shell or service-worker code.
- Send Jinane the designed Tailscale invitation (Way in step 0).
- Hold the First Night; write the debrief, the metrics and `askedAgain` for night one in `docs/acceptance/first-night.md`; re-order steps 4-5 from it.
- Free disk space when the owner disk-full notice asks; run `npm run sw:kill` / `sw:restore` if a worker ever traps the app.

## Not in v1

- Cloud move (design step 7). Trigger, whichever comes first: more than one night per month lost to an unreachable laptop (the lost-night count from `unreachable.jsonl`); her phone only reaching the laptop through a relay (S9); the First Night debrief saying the Tailscale step is a chore for her. The middle option is weighed first, as soon as Wave 0's upload and direct/relay numbers are in: prep stays on the laptop, the prepared HLS and the TURN relay are served from a small always-on box.
- The "Us" track and whisper audio clips: v1.1 (Step 6, TODOS.md).
- Stub-to-Photos and camera games (TODOS.md).
- An owner nights web page: the CLI is the only summary.
- Native fullscreen in the Theatre.
- A per-phone quality catch-up path (resync for both instead).
- The loser choosing "dare after the film".
- Anything that asks for, transmits or keeps intimate images (no "send nudes" mechanic).
- A Web Audio gain slider on iPhone unless her phone passes S4 without distortion.
- A native iOS app, Capacitor or TestFlight (no Mac).
- A database (JSON files per night, read and written whole).
- A published SDK, public docs site or hosted sandbox.
- Mockup generation during reviews (mockups happen per hero screen in `/design-shotgun live`).
- Reliance on haptics.
