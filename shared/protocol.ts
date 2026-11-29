// One source of truth for every message between phone and server (eng review,
// red flag 8: no hand-synced lists). Grows with each build step.

export type ClientMessage =
  | { type: "log"; check: string; event: string; data?: unknown }
  | { type: "ping"; clientSentAt: number };

export type ServerMessage =
  | { type: "pong"; clientSentAt: number; serverTime: number }
  | { type: "hello"; serverTime: number };
