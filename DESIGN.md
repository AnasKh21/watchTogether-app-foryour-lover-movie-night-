---
# gstack: design-md-format=spec
name: Our Cinema
description: A cinema for two above the clouds; the sky's time of day follows the night, from clear blue to stars.
colors:
  zenith: "#4f9fe3"
  sky: "#8cc5ef"
  horizon: "#d7edfb"
  cloud: "#ffffff"
  cloud-shade: "#e6f1fa"
  ink: "#0d2a48"
  ink-soft: "#3a5876"
  on-ink: "#ffffff"
  night-text: "#eaf2ff"
  night-soft: "#a9bcda"
  you: "#ffad3b"
  her: "#ff6f96"
  you-ink: "#8f4e00"
  her-ink: "#b0204c"
  success: "#116a44"
  warning: "#8a5a00"
  error: "#c0262d"
typography:
  hero:
    fontFamily: Unbounded
    fontWeight: 700
    fontSize: clamp(2.6rem, 11vw, 4.75rem)
    lineHeight: 1
    letterSpacing: -0.02em
  title:
    fontFamily: Unbounded
    fontWeight: 600
    fontSize: clamp(1.6rem, 6.5vw, 2.4rem)
    lineHeight: 1.05
  heading:
    fontFamily: Familjen Grotesk
    fontWeight: 700
    fontSize: 1.25rem
    lineHeight: 1.25
  body:
    fontFamily: Familjen Grotesk
    fontWeight: 400
    fontSize: 1.0625rem
    lineHeight: 1.5
  label:
    fontFamily: Familjen Grotesk
    fontWeight: 600
    fontSize: 0.875rem
  game-glyph:
    fontFamily: Unbounded
    fontWeight: 500
    fontFeature: tnum
rounded:
  cloud: 28px
  control: 16px
  chip: 10px
  face: 9999px
spacing:
  xs: 4px
  sm: 8px
  md: 16px
  lg: 24px
  xl: 32px
  2xl: 48px
  3xl: 72px
  target: 48px
components:
  button-primary:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.on-ink}"
    rounded: "{rounded.control}"
  button-cloud:
    backgroundColor: "{colors.cloud}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
  panel:
    backgroundColor: "{colors.cloud}"
    textColor: "{colors.ink}"
    rounded: "{rounded.cloud}"
  tile:
    backgroundColor: "{colors.cloud-shade}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
  face-you:
    borderColor: "{colors.you}"
    rounded: "{rounded.face}"
  face-her:
    borderColor: "{colors.her}"
    rounded: "{rounded.face}"
---

# Our Cinema

Status: owner direction of 2026-12-03 ("light blue sky vibes, clouds, cool, inventive"). Replaces the dark-cinema proposal. Built straight into real screens.

## Overview

**Creative North Star:** a cinema for two that floats above the clouds. The sky is the room, and its time of day follows the night: clear day while you choose and play, golden hour while an invite waits, dusk at the ticket, night with stars during the film, dawn at the credits.
**Memorable thing:** the sky changing with the evening. One continuous sky, never a page of cards.
**Product context:** a private PWA for one couple living apart, iPhone-first, home-screen app, used in the evening.
**Mode per surface:** Experience (sky, games, theatre), Operate (settings, dare lists).
**Key characteristics:**
- A full-bleed sky gradient with slow generated clouds (an SVG turbulence filter, not cartoon blobs).
- Big Unbounded titles in deep navy ink set straight on the sky.
- Things you press float: navy ink buttons for the one main action, white cloud buttons for the rest, a sky-blue shadow offset downward.
- Colour means a person: the sun (amber) is Anas, the morning rose is Jinane.

## Colors

**Strategy:** Committed: the sky owns every surface; ink carries text and the main action; two person colours carry identity.
**Light or dark:** light by day (lobby, home, games), and the sky turns to night during the film so the screen never glares in a dark room. The theatre is the only dark surface, and it is dark because it is night in the sky, not because of a theme switch.
- Text is always `ink` on sky (≥ 5.1:1 even at the zenith). `ink-soft`, `you-ink`, `her-ink` and state colours only sit on cloud or horizon (≥ 4.9:1).
- On the night sky: `night-text` 15:1, `night-soft` 8.9:1.
- One navy ink button per screen (14.6:1 white on ink). Everything else is a white cloud button.

## Typography

**Unbounded** (Google Fonts, OFL, variable 300 to 800): a wide geometric face with a light, airborne swagger, for titles, the hero and game glyphs (digits and symbols in the mind games). Never below 1.25 rem.
**Familjen Grotesk** (OFL, 400 to 700): everything people read or tap.
Both self-hosted in `web/fonts/`; no request to Google at runtime.

## Layout

- iPhone upright: one column on the sky, 18 px gutter or the safe area, the main action anchored at the bottom within thumb reach.
- Content sits directly on the sky; a white cloud panel (28 px radius) only when something needs a surface to be read (a game board, a list). Never a panel inside a panel.
- Theatre is sideways and keeps the plan's tiers, gestures and black-bar rules; its background is the night sky.

## Elevation & Depth

Floating objects cast a sky-blue shadow offset downward (`0 18px 30px -18px`), as if lit from above by the sun. Pressing pushes them down (smaller shadow, 1 px translate). No glow, no blur behind panels.

## Shapes

Clouds are soft (28 px), controls are firm (16 px), chips 10 px, faces round. Game tiles are 16 px squares-ish with generous size (≥ 56 px).

## Components

- **Ink button:** navy, white Familjen 600, 52 px tall, 16 px radius. One per screen.
- **Cloud button:** white, navy text, same size. Pressed: shade and 1 px down.
- **Panel:** white, 28 px radius, used for game boards and lists.
- **Presence line:** a coloured dot (her rose or your sun) and plain words: "Jinane is here".
- **Avatar:** an editorial head-and-shoulders portrait on a disc in the person's colour, drawn as SVG from one parameter object per person (`web/lib/avatars.js`: skin, hair style and colour, eyes, brows, outfit, one accessory). Idle: a slow blink and a 1.6 px float, stopped under reduced motion. On Home the partner sits on a small cloud (faded when away); in games each player's avatar sits next to their score or turn, and the winner's on the result.
- **Seat:** an avatar on a small cloud: the ready step, waiting, the result.
- **Sky:** `body` carries the gradient for the moment (`data-sky="day|golden|dusk|night|dawn"`), changing over 2.4 s; two cloud layers drift at different speeds (140 s and 220 s per crossing); reduced motion stops the drift.

## Mind games

Duels for two adults, decided by thinking, never by reflexes or luck:
- **Codebreaker:** each sets a secret code of 4 symbols from 6; both crack the other's code at the same time; each guess returns exact and misplaced counts; fewest guesses wins.
- **Twenty-four:** both get the same four numbers; make 24 with + − × ÷ and brackets, each number once; first valid answer takes the round; best of 5; every deal is solvable.
- **Last cloud:** rows of clouds; take any number from one row on your turn; whoever takes the last cloud loses. Pure strategy (misère Nim).

**Duel mode (the film night):** when the two nominees differ, a mind game decides the film (Codebreaker, Twenty-four, Last cloud in turn across nights). The games page opens with what is at stake under the top bar: "Tonight's film", her film then his, each a white chip with the person's avatar beside the title and "or" between them. On the result the winner's chip lifts with a ring in their colour and the other fades and sinks like a drifting cloud; the result says "Anas picks tonight's film: Heat" and its one ink button is "Get your tickets". No rematch and no leaving mid-game: the way out is "Back to the evening", and the game waits 2 minutes for whoever stepped away.

## Do's and Don'ts

- Do keep one ink button per screen and name its outcome.
- Do let the sky tell the time of the night.
- Do write game rules in one or two plain sentences, shown once, then get out of the way.
- Don't add gradient text, glows, frosted glass or emoji decoration.
- Don't use cards as the default container; content sits on the sky.
- Don't make games about speed alone or luck; these are for thinking.

## Motion

- **Approach:** calm and atmospheric; motion answers taps.
- **Easing:** ease-out `cubic-bezier(0.16, 1, 0.3, 1)`; move `cubic-bezier(0.65, 0, 0.35, 1)`.
- **Duration:** press 120 ms, controls 220 ms, sheets 340 ms, sky change 2.4 s.
- **The one authored moment:** the sky turning from dusk to night as the film starts.

## Decisions Log
| Date | Decision | Rationale |
|------|----------|-----------|
| 2026-12-03 | Dark cinema proposal replaced by the sky | Owner: "light blue sky vibes, clouds, cool, inventive" |
| 2026-12-03 | The sky's time of day follows the night; the film plays under a night sky | Keeps the light, airy app while the film never glares in a dark room |
| 2026-12-03 | Unbounded + Familjen Grotesk, self-hosted | Wide, modern display with lift; body face kept |
| 2026-12-03 | Mind games: Codebreaker, Twenty-four, Last cloud | Owner: brainteasers for intelligent adults, real games |
| 2026-12-03 | Golden hour gets a lavender middle stop (#b3bedb) | Blue straight into peach went grey-brown in the middle of the phone |
| 2026-12-03 | The film night's duel is a mind game; Quickdraw/Tug stay for practice | Owner: "the winner of the games chooses the film" |
| 2026-12-03 | Avatars from parameters, motion only in answer to actions (ready lift and cloud burst, 3-2-1 face to face, clouds drifting off, tiles into 24, the code flipping) | Owner: avatars that can later match their photos; animations that answer what you do |
