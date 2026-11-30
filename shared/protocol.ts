// One source of truth for every message between phone and server (eng review,
// red flag 8: no hand-synced lists).

import type { NightClientMessage, NightServerMessage } from "./night-protocol.js";
export type * from "./night-protocol.js";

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
  ready: boolean;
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
  | { type: "signal"; data: SignalData }
  | NightClientMessage;

export type ServerMessage =
  | { type: "hello"; serverTime: number; you: string }
  | { type: "pong"; clientSentAt: number; serverTime: number }
  | { type: "snapshot"; room: RoomSnapshot; serverTime: number }
  | { type: "prepare"; prepareId: string; filmId: string; positionS: number }
  | { type: "play"; positionS: number; atServerTime: number }
  | { type: "seek"; toPositionS: number }
  | { type: "signal"; from: string; data: SignalData }
  | NightServerMessage
  /** Short-lived relay pass for the camera call (eng review: relay-only ICE). */
  | {
      type: "turn";
      iceServers: { urls: string[]; username: string; credential: string }[];
      iceTransportPolicy: "relay";
      expiresAt: number;
    };
