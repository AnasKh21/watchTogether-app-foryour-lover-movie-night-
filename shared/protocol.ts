// One source of truth for every message between phone and server (eng review,
// red flag 8: no hand-synced lists).

import type { NightClientMessage, NightServerMessage } from "./night-protocol.js";
import type { GamesClientMessage, GamesServerMessage, GamesTestMessage } from "./games-protocol.js";
export type * from "./night-protocol.js";
export type * from "./games-protocol.js";

/** Who has the app open right now (any page): for "Jinane is here" on Home. */
export interface PresencePerson {
  id: string;
  name: string;
  role: "owner" | "partner";
  here: boolean;
}

/** Room state (eng review R2): the film itself. Mics are a separate per-person layer. */
export type RoomState = "idle" | "preparing" | "playing" | "hold" | "paused" | "ended";
export type MicState = "muted" | "whispering" | "open";

export interface Anchor {
  /** film position (s) at `atServerTime` */
  positionS: number;
  atServerTime: number;
  playing: boolean;
}

export interface PersonView {
  id: string;
  name: string;
  connected: boolean;
  away: boolean;
  mic: MicState;
  /** the mute button: my mic stays off when the film pauses */
  selfMuted: boolean;
  /** pressed Leave: out of the room until they rejoin */
  left: boolean;
  ready: boolean;
}

/** What survives a server restart: the film and where it was. */
export interface SavedSession {
  filmId: string;
  positionS: number;
}

export interface RoomSnapshot {
  state: RoomState;
  filmId: string | null;
  anchor: Anchor;
  pause: { by: string; reason: string } | null;
  hold: { reason: "buffer" | "ack-timeout" } | null;
  prepareId: string | null;
  duck: boolean;
  people: PersonView[];
}

/** Camera-call signalling, forwarded as-is to the other person (perfect negotiation). */
export type SignalData =
  | { description: { type: "offer" | "answer"; sdp: string } }
  | { candidate: { candidate: string; sdpMid: string | null; sdpMLineIndex: number | null } };

export type ClientMessage =
  | { type: "log"; check: string; event: string; data?: unknown }
  | { type: "ping"; clientSentAt: number }
  | { type: "beat" }
  | { type: "start"; filmId: string; positionS?: number }
  | { type: "ack"; prepareId: string; bufferedAheadS: number }
  | { type: "missed"; prepareId: string }
  | { type: "report"; positionS: number; bufferedAheadS: number; seekLatencyMs?: number }
  | { type: "pause"; reason?: string }
  | { type: "ready" }
  | { type: "mic"; state: "whispering" | "muted" }
  | { type: "turn-refresh" }
  | { type: "self-mute"; muted: boolean }
  /** recovery buttons: resync both screens, leave, come back */
  | { type: "resync" }
  | { type: "leave" }
  | { type: "rejoin" }
  /** the page was hidden (app switch, locked screen): pause at once */
  | { type: "hidden" }
  | { type: "signal"; data: SignalData }
  /** this socket wants "presence" messages (Home) */
  | { type: "presence-watch" }
  | NightClientMessage
  | GamesClientMessage
  | GamesTestMessage;

export type ServerMessage =
  /** bootId changes on every server start: a page seeing a new one reloads (new code) */
  | { type: "hello"; serverTime: number; you: string; owner: boolean; bootId: string }
  | { type: "server-restarting" }
  | { type: "pong"; clientSentAt: number; serverTime: number }
  | { type: "snapshot"; room: RoomSnapshot; serverTime: number }
  | { type: "prepare"; prepareId: string; filmId: string; positionS: number }
  | { type: "play"; positionS: number; atServerTime: number }
  | { type: "seek"; toPositionS: number }
  | { type: "signal"; from: string; data: SignalData }
  /** to sockets that sent presence-watch, on every change */
  | { type: "presence"; people: PresencePerson[] }
  | NightServerMessage
  | GamesServerMessage
  /** Short-lived relay pass for the camera call (eng review: relay-only ICE). */
  | {
      type: "turn";
      iceServers: { urls: string[]; username: string; credential: string }[];
      iceTransportPolicy: "relay";
      expiresAt: number;
    };
