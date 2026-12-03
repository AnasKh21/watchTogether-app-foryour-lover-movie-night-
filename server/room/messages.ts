// Strict parsing of phone → server messages. Anything that doesn't match
// shared/protocol.ts exactly is dropped.

import type { ClientMessage } from "../../shared/protocol.js";

const ID = /^[A-Za-z0-9_.:-]{1,64}$/;
const LABEL = /^[A-Za-z0-9_.:-]{1,32}$/;
const MAX_POSITION_S = 24 * 3600;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v: unknown, min: number, max: number): v is number =>
  typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;
const id = (v: unknown): v is string => typeof v === "string" && ID.test(v);

export function parseClientMessage(raw: string): ClientMessage | null {
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isObj(v)) return null;

  switch (v.type) {
    case "beat":
    case "ready":
    case "turn-refresh":
    case "resync":
    case "leave":
    case "rejoin":
    case "hidden":
    case "presence-watch":
      return { type: v.type };
    case "ping":
      return num(v.clientSentAt, 0, Number.MAX_SAFE_INTEGER) ? { type: "ping", clientSentAt: v.clientSentAt } : null;
    case "start": {
      if (!id(v.filmId)) return null;
      if (v.positionS === undefined) return { type: "start", filmId: v.filmId };
      return num(v.positionS, 0, MAX_POSITION_S) ? { type: "start", filmId: v.filmId, positionS: v.positionS } : null;
    }
    case "ack":
      return id(v.prepareId) && num(v.bufferedAheadS, 0, 3600)
        ? { type: "ack", prepareId: v.prepareId, bufferedAheadS: v.bufferedAheadS }
        : null;
    case "missed":
      return id(v.prepareId) ? { type: "missed", prepareId: v.prepareId } : null;
    case "report": {
      if (!num(v.positionS, 0, MAX_POSITION_S) || !num(v.bufferedAheadS, 0, 3600)) return null;
      const base = { type: "report" as const, positionS: v.positionS, bufferedAheadS: v.bufferedAheadS };
      if (v.seekLatencyMs === undefined) return base;
      return num(v.seekLatencyMs, 0, 30_000) ? { ...base, seekLatencyMs: v.seekLatencyMs } : null;
    }
    case "pause":
      if (v.reason === undefined) return { type: "pause" };
      return typeof v.reason === "string" ? { type: "pause", reason: v.reason.slice(0, 60) } : null;
    case "self-mute":
      return typeof v.muted === "boolean" ? { type: "self-mute", muted: v.muted } : null;
    case "mic":
      return v.state === "whispering" || v.state === "muted" ? { type: "mic", state: v.state } : null;
    case "log":
      if (typeof v.check !== "string" || !LABEL.test(v.check) || typeof v.event !== "string" || !LABEL.test(v.event)) return null;
      return v.data === undefined
        ? { type: "log", check: v.check, event: v.event }
        : { type: "log", check: v.check, event: v.event, data: v.data };
    default:
      return null;
  }
}
