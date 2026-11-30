// Strict parsing of the night page's messages (shared/night-protocol.ts).
// Anything that doesn't match exactly is null, so server/index.ts can try the
// night first and fall through to the room.

import type { NightClientMessage } from "../../shared/night-protocol.js";

const ID = /^[A-Za-z0-9_.:-]{1,64}$/;
const MAX_SEQ = 1_000_000_000;
const MAX_REACTION_MS = 60_000;
const MAX_TAPS = 10_000;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const int = (v: unknown, min: number, max: number): v is number =>
  typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;
const num = (v: unknown, min: number, max: number): v is number =>
  typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;
const id = (v: unknown): v is string => typeof v === "string" && ID.test(v);

export function parseNightMessage(raw: string): NightClientMessage | null {
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isObj(v)) return null;

  switch (v.type) {
    case "night-join":
    case "night-call":
    case "night-leave":
    case "night-done":
    case "night-practice":
    case "night-practice-stop":
      return { type: v.type };
    case "night-vote":
      return id(v.filmId) && (v.vote === "no" || v.vote === "yes" || v.vote === "cuddle")
        ? { type: "night-vote", filmId: v.filmId, vote: v.vote }
        : null;
    case "night-nominate":
      return id(v.filmId) ? { type: "night-nominate", filmId: v.filmId } : null;
    case "night-draw":
      if (!int(v.seq, 1, MAX_SEQ)) return null;
      if (v.falseStart === true && v.reactionMs === undefined) return { type: "night-draw", seq: v.seq, falseStart: true };
      if (v.falseStart === undefined && num(v.reactionMs, 0, MAX_REACTION_MS)) {
        return { type: "night-draw", seq: v.seq, reactionMs: v.reactionMs };
      }
      return null;
    case "night-taps":
      return int(v.seq, 1, MAX_SEQ) && int(v.count, 0, MAX_TAPS) && typeof v.final === "boolean"
        ? { type: "night-taps", seq: v.seq, count: v.count, final: v.final }
        : null;
    default:
      return null;
  }
}
