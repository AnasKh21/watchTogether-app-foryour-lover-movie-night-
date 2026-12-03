# TODOS

## Save the ticket stub as an image (Photos)
- **What:** a "Save" button on a stub that renders it to a PNG the iPhone can keep or share.
- **Why:** a keepsake outside the app.
- **Pros:** small, delightful. **Cons:** new render path (canvas), sharing leaves the private tailnet.
- **Context:** deferred by /autoplan CEO review 2026-12-02 (taste T2), after the wall exists (plan `docs/plans/v1-real-app.md`, screen 2).
- **Effort:** human S / CC S. **Priority:** P3. **Depends on:** Home wall.

## Camera games (Don't Laugh, Staring Contest, Kiss Cam)
- **What:** duel games that use both faces.
- **Why:** more play in the lobby arcade.
- **Pros:** uses the cameras already connected. **Cons:** face/laugh detection is heavy on iPhone; fairness over a relay.
- **Context:** listed as "later candidates" in the design doc; deferred by /autoplan CEO review 2026-12-02 (outside blast radius, >1 day).
- **Effort:** human L / CC M. **Priority:** P3. **Depends on:** real duel screens.

## "Us" track (v1.1)
- **What:** per-night cue list (`data/nights/<id>/us.json`, source of truth; WebVTT metadata generated from it) replaying reactions and snapshots on a rewatch, with a picker for which past night.
- **Why:** rewatching a film brings the first night back.
- **Pros:** the signature memory feature. **Cons:** payoff only on rewatches, months away.
- **Context:** deferred from v1 by the /autoplan CEO voice (finding 5), 2026-12-02. Plan: `docs/plans/v1-real-app.md` section 3.
- **Effort:** human M / CC S. **Priority:** P2. **Depends on:** memories v1 (reactions, snapshots, night record).

## Whisper audio clips (v1.1)
- **What:** record hold-to-whisper audio during the film and replay it in the Us track.
- **Why:** hearing each other's whispers again on a rewatch.
- **Pros:** intimate. **Cons:** recording private audio; MediaRecorder on iOS; storage.
- **Context:** deferred by the /autoplan CEO voice (finding 5): v1 consent only covers faces. Needs its own consent line, separate from faces, before any recording.
- **Effort:** human M / CC S. **Priority:** P3. **Depends on:** Us track.

## Cast to a TV (AirPlay / Chromecast)
- **What:** send the film to a TV while faces stay on the phone.
- **Why:** a bigger screen on a cosy night.
- **Pros:** cinema feel. **Cons:** Remote Playback API support and sync on iOS untested; the room would have to drive the TV's clock.
- **Context:** deferred by the /autoplan CEO rerun 2026-12-02 (CEO2-E12) when the player controls were added.
- **Effort:** human M / CC S. **Priority:** P3. **Depends on:** player bar.
