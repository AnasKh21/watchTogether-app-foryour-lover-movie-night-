---
# gstack: design-md-format=spec
name: Our Cinema
description: A private picture palace for two, lit by a tungsten projector and a rose exit sign, printed on ticket stock.
colors:
  ink: "#0c1317"
  ink-raised: "#121c22"
  ink-sunk: "#070b0e"
  line: "#24323a"
  text: "#e9e4dc"
  text-muted: "#9aa6ac"
  you: "#f3b45c"
  her: "#f28ea4"
  paper: "#f2e3c4"
  on-paper: "#1d1a14"
  paper-press: "#e2cfa8"
  velvet: "#6b1d31"
  velvet-deep: "#4a1222"
  success: "#8ccfa6"
  warning: "#e6cf6e"
  error: "#ff8a73"
  info: "#8fb8c9"
typography:
  marquee:
    fontFamily: Caprasimo
    fontWeight: 400
    fontSize: clamp(2.5rem, 9vw, 4.5rem)
    lineHeight: 1.1
    letterSpacing: 0em
  title:
    fontFamily: Caprasimo
    fontWeight: 400
    fontSize: clamp(1.75rem, 6vw, 2.5rem)
    lineHeight: 1.1
  heading:
    fontFamily: Familjen Grotesk
    fontWeight: 700
    fontSize: 1.375rem
    lineHeight: 1.25
  body:
    fontFamily: Familjen Grotesk
    fontWeight: 400
    fontSize: 1.0625rem
    lineHeight: 1.5
  label:
    fontFamily: Familjen Grotesk
    fontWeight: 600
    fontSize: 0.8125rem
    letterSpacing: 0.04em
  subtitle:
    fontFamily: Familjen Grotesk
    fontWeight: 600
    fontSize: 1.3125rem
    lineHeight: 1.3
  timecode:
    fontFamily: Familjen Grotesk
    fontWeight: 500
    fontFeature: tnum
rounded:
  ticket: 6px
  control: 10px
  sheet: 22px
  face: 9999px
spacing:
  xs: 4px
  sm: 8px
  md: 16px
  lg: 24px
  xl: 32px
  2xl: 48px
  3xl: 72px
  target: 44px
components:
  button-primary:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.on-paper}"
    rounded: "{rounded.control}"
  button-primary-pressed:
    backgroundColor: "{colors.paper-press}"
  button-quiet:
    textColor: "{colors.text}"
    borderColor: "{colors.text-muted}"
    rounded: "{rounded.control}"
  input:
    borderColor: "{colors.text-muted}"
    rounded: "{rounded.control}"
  ticket:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.on-paper}"
    rounded: "{rounded.ticket}"
  sheet:
    backgroundColor: "{colors.ink-raised}"
    rounded: "{rounded.sheet}"
  chip:
    backgroundColor: "{colors.ink-raised}"
    textColor: "{colors.text}"
    rounded: "{rounded.ticket}"
  face-you:
    borderColor: "{colors.you}"
    rounded: "{rounded.face}"
  face-her:
    borderColor: "{colors.her}"
    rounded: "{rounded.face}"
  intermission:
    backgroundColor: "{colors.velvet}"
    textColor: "{colors.text}"
---

# Our Cinema

Status: proposed on 2026-12-03 by /design-consultation while the owner was away ("continue automatically"). It lives on branch `feature/design-system` and is not merged until Anas approves the preview `design/design-system-preview.html`. Every agent-made choice is in the Decisions Log at the end.

## Overview

**Creative North Star:** a small art-deco picture palace that only the two of them have the key to. Ink walls, a velvet curtain, a tungsten projector beam that is Anas and a rose light that is Jinane, and everything that matters printed on ticket stock.
**Memorable thing (assumed, owner to confirm):** "This is our cinema. The curtain only opens when we are both in our seats."
**Product context:** a private PWA for one couple living apart, used on iPhones from the home screen, at night, in the dark, sometimes on 4G. Peers they would otherwise use: FaceTime SharePlay, Teleparty, Jellyfin SyncPlay. None of them has a ceremony; this one does.
**Mode per surface:**
- Experience: Theatre, curtain, Pause, Credits reel (the film or the faces own the screen; interface gets out of the way).
- Persuade-light: Ticket, Invite, Home wall (one obvious next step, warmth, no marketing).
- Operate: Settings, dare list editor, Way in steps (scan, tap, done).
- Read: Cinema closed page (plain steps, one action).
**Key characteristics:**
- The first screen is a marquee, not a dashboard: "Our Cinema" in Caprasimo over ink, one ticket-stock button.
- Colour means a person. Tungsten is always Anas, rose is always Jinane: face rings, attribution lines ("Anas jumped to 1:02:13"), reaction floats, the "Book the next one" ping.
- Primary actions are printed on ticket stock (cream paper, dark ink), never a coloured pill.
- The only big motion is the curtain. Everything else moves like a projector booth: short, mechanical, eased out.

## Colors

**Strategy:** Committed. Ink owns every surface; two person colours carry identity; ticket paper carries action; velvet is reserved for the curtain and the intermission. State colours only tint, plain words lead.
**Light or dark:** dark, from the use scene: two people in dark rooms watching a film on a phone at arm's length, often lights off. A light surface would flash in the room and pull the eye off the film.
- `paper` on `ink` is the only primary call to action. A screen has at most one paper button.
- `you` and `her` never signal state (no "success = tungsten"). They appear as 3 px face rings, attribution text, reaction floats and 16 % tints behind attributed banners.
- `velvet` appears only in the curtain, the dare intermission and destructive confirmations (delete memories, end the night).
- `line` (1.4:1) is decorative only; input and quiet-button borders use `text-muted` (7.5:1).
- Contrast, computed: text on ink 14.8:1, muted 7.5:1, you 10.3:1, her 8.2:1, error 8.2:1, on-paper on paper 13.7:1, text on velvet 9.0:1. Subtitle text over the line background on a pure white frame: 7.3:1.
- Secondary text on velvet or paper is tinted from that surface (on-paper at 72 % on paper), never grey.

## Typography

**Caprasimo** (display; soft, fat 1970s marquee serif; Google Fonts, SIL OFL 1.1, one weight 400) for the marquee, film titles on tickets and stubs, the curtain title and the Credits title. Never for body, labels or anything below 1.375 rem. Set upright; the face is already expressive.
**Familjen Grotesk** (body and UI; a grotesk drawn for a Stockholm studio, variable 400 to 700, SIL OFL 1.1) for everything else: body 17 px (iOS body), headings 700, labels 600 at 13 px with 0.04 em tracking, subtitles 600, timecodes 500 with tabular numbers.
- Self-hosted woff2 in `web/fonts/` (Latin subset: English and French names and titles), loaded by `web/fonts.css`. No Google Fonts request at runtime, so the installed app and `/offline.html` render the same with the internet down.
- Scale: marquee clamp(2.5, 9vw, 4.5) rem, title clamp(1.75, 6vw, 2.5) rem, heading 1.375 rem, body 1.0625 rem, small 0.9375 rem, label 0.8125 rem. Each step differs by more than weight.
- **Subtitles** are drawn by our own layer: Familjen Grotesk 600, S / M / L = 1.0625 / 1.3125 / 1.625 rem in landscape (the person's saved size), at most two lines, max width 34 ch, centred on the picture's lower edge, each line on a `ink-sunk` 75 % background with 0.2 em side padding. They rise above the player bar when Tier 1 shows.
- **Truncation:** film titles wrap to two lines on the ticket then ellipsis; one line with ellipsis on stubs, push copy and banners. Names never truncate below 12 characters; longer names shorten with an ellipsis in chips only. Dare text max 140 characters, wraps freely on the dare card.

## Layout

- **Phone upright** (Way in, Home, Invite and lobby, Film Match, duels, Ticket, Settings, Credits): single column, 16 px side gutter or the safe area, content centred vertically only on the Ticket and the empty wall. Bottom-anchored primary action within thumb reach.
- **Phone sideways** (Theatre, Pause, curtain): the film is centred and letterboxed on `ink-sunk`. Faces and controls prefer the black-bar space when there is one: a 2.4:1 film on a 19.5:9 phone leaves top and bottom bars; a 16:9 film leaves side bars. Subtitles sit on the picture's lower edge, or inside the bottom bar when it is at least two subtitle lines tall.
- **Theatre tiers:** Tier 0 always present: the partner's face bubble (22 % of the short side, a corner, draggable by long press, snaps to four corners), a ghosted whisper target and a reaction pip on the thumb edge away from the notch (40 % opacity until touched). Tier 1 on a tap of the empty film: the player bar (time bar, play/pause, CC, quality, Film sound), hides after 3 s, never while a finger is down or a sheet is open. Tier 2: the projection-booth sheet (Resync, Leave, my face on/off, subtitle offset "this phone only", owner controls apart behind a confirmation).
- **Gestures:** tap empty film toggles Tier 1; tap on a face does nothing; long-press-drag moves the partner's bubble; double-tap does nothing; nothing listens in the bottom 20 px or at the side edges (iOS owns them). Never native fullscreen.
- **Ticket screen order:** 1 the ticket, 2 "Take your seat" (paper), 3 "Keep my face at tonight's reactions?" toggle with the partner's answer, 4 thin prep strip with "pick another film" as a quiet link, 5 Leave as a quiet corner action, plus "Turn your phone sideways" beside the primary.
- **Home order:** pending invite card on top (replaces Let's watch); otherwise presence line, "Let's watch" (paper), then the wall of stubs with the stats as its caption; Settings and Play a game are quiet.
- Density: comfortable. Every target ≥ 44 px. Rhythm: 8 px within a group, 24 px between groups, 48 to 72 px between a screen's main blocks.

## Elevation & Depth

Depth is physical: tickets sit on the room with an offset shadow (`0 10px 24px -8px`), the projection-booth sheet casts upward (`0 -12px 32px -12px`), face bubbles cast a small offset shadow. No zero-offset coloured halo anywhere: a face is ringed by a flat 3 px border in its person colour, never a glow. Layers: `ink-sunk` (behind the film) < `ink` (room) < `ink-raised` (sheets, chips) < paper (tickets).

## Shapes

- Ticket and stub: 6 px radius with a 9 px semicircle notch on each long side and a dashed perforation line before the stub.
- Buttons and inputs: 10 px. Sheet: 22 px top corners only. Faces: circles. Chips: 6 px (a ticket punch), never pills.
- Nested radius: inner = outer − gap (a 10 px button inside a 22 px sheet with 12 px padding stays 10 px).

## Components

Every component designs its empty, loading, error and long-content states.
- **Button, primary ("ticket stock"):** paper ground, on-paper text, Familjen 600 label, 48 px tall, full width on upright screens. Pressed: paper-press, 1 px down, 120 ms. Disabled: 40 % opacity and the reason in plain words below it. Focus: 2 px paper outline, 3 px offset.
- **Button, quiet:** transparent, text colour, 1 px text-muted border. Destructive confirm: velvet ground.
- **Ticket:** paper card, film title in Caprasimo, both names, date, seat numbers (Anas in tungsten ink, Jinane in rose ink on the paper), perforated stub. Waiting state: "Waiting for Jinane to take her seat".
- **Stub (wall):** the torn stub of the night's ticket, slightly rotated (±7°), an "encore" mark when someone booked the next one, a "Clearing in 24 s · Undo" strip while a delete is pending.
- **Face bubble:** circle, 3 px ring in the person's colour, initials on ink when the camera is off ("camera off" under it for VoiceOver: "Jinane, camera off").
- **Player bar:** ink-sunk 85 % band at the bottom of the picture; time bar 4 px (20 px hit area), elapsed and remaining as tabular timecodes; play/pause becomes "Ready · waiting for Jinane" during a pause; CC and quality open sheets; Film sound is a speaker icon whose off state is a slashed speaker (shape, not only colour).
- **Mute me:** a microphone icon beside your own mirror, slashed when off; never on the player bar.
- **State banner ("marquee strip"):** a single-line strip that slides down from the top edge, plain words first ("The film is catching up"), the person's 16 % tint when it is attributed ("Anas jumped to 1:02:13").
- **Toast:** the same marquee strip, 4 s, never covers subtitles.
- **Sheet ("projection-booth panel"):** ink-raised, 22 px top corners, grab handle, slides up in 320 ms.
- **Chip ("ticket punch"):** ink-raised, 6 px radius, label 600, used for "my face on/off", "not kept", "720p · data saver".
- **Empty wall:** an empty frame drawn with a dashed outline stub, "Your first ticket goes here", "Let's watch" below.
- **Dare intermission:** velvet ground, both faces large as on Pause, the dare in Familjen 700, Done and Skip as two equal quiet buttons, no timer, no "chicken" copy.
- **Cinema closed:** ink page, numbered plain steps, one paper button (her: "Text Anas"; owner: none), "checking again in 10 s" under it.

## Do's and Don'ts

- Do keep one paper button per screen and name its outcome ("Take your seat", "Let's watch", "Book the next one ♥").
- Do use tungsten and rose only for the two people.
- Do lead every problem state with plain words; the cinema metaphor goes in the subline ("This film couldn't be prepared · the reel won't thread").
- Do keep subtitles and faces out of each other's way using the black bars first.
- Do give every state in the State × screen matrix its copy and action before building the screen.
- Don't add a glow, a radial halo or a neon accent to make the dark "pop" (look number two).
- Don't use velvet as a decorative background outside the curtain, intermission and destructive confirms.
- Don't use pills, gradient buttons, cards inside cards or icons in coloured circles.
- Don't use emoji as decoration; the three reaction emoji (♥ 😂 😭) are content, not ornament.
- Don't put a kicker label above a heading, or italic Caprasimo (it has no italic; never fake one).

## Motion

- **Approach:** intentional, mechanical like a projector booth: short, eased out, no bounce.
- **Easing:** ease-out `cubic-bezier(0.16, 1, 0.3, 1)` to enter and exit, ease-in-out `cubic-bezier(0.65, 0, 0.35, 1)` to move, `linear` for the curtain's constant pull; never ease-in on UI.
- **Duration:** press 120 ms, controls and popovers 200 ms, sheets and toasts 320 ms, rotation re-layout 200 ms crossfade, Tier 1 hides after 3 s.
- **The one authored moment:** the curtain. Two velvet panels part over 3.5 s from the server's `openAt`, on both phones at once, revealing the first frame. Reduced motion: the same 3.5 s as a crossfade from velvet to the film. Reaction floats (1.2 s rise, fade) and the Film Match swipe also have reduced-motion versions (fade in place, instant).

## Decisions Log
| Date | Decision | Rationale |
|------|----------|-----------|
| 2026-12-03 | Initial design system created (proposed, unmerged) | Created by /design-consultation from the approved sketch and the v1 plan, owner away: agent-selected defaults below |
| 2026-12-03 | Research skipped (design knowledge only) | The approved sketch already fixes the identity; peers (FaceTime, Teleparty, SyncPlay) have no ceremony to learn from |
| 2026-12-03 | Outside design voices skipped | Owner away; Codex not installed |
| 2026-12-03 | Kept Caprasimo + Familjen Grotesk, tungsten + rose on ink | Approved sketch identity (gate d7: refinable); fonts verified OFL 1.1 and self-hosted |
| 2026-12-03 | Colour = person (tungsten Anas, rose Jinane) | Risk 1: the product is about two people, so identity, not brand, gets the colour |
| 2026-12-03 | Primary buttons printed on ticket stock | Risk 2: the ticket is the product's object; a cream button reads as "your ticket" |
| 2026-12-03 | Warning colour moved to sodium yellow `#e6cf6e` | Keep tungsten free for Anas |
| 2026-12-03 | Input borders use text-muted, not line | `line` is 1.4:1, below the 3:1 needed for a control boundary |
| 2026-12-03 | No light theme | Use scene: dark room, lights off |
| 2026-12-03 | Memorable thing assumed | "The curtain only opens when we are both in our seats" (design doc); owner to confirm |
