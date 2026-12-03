// Strict parsing of the games page's messages (shared/games-protocol.ts).
// A message whose type starts with "games-" is ours: it parses, or it is
// rejected with a reason the page can show. Anything else is null, so
// server/index.ts falls through to the room.

import { GAME_IDS, type GameId, type GamesClientMessage, type GamesMove, type GamesRejectCode, type GamesTestMessage } from "../../shared/games-protocol.js";
import { MAX_EXPR_LENGTH } from "./twentyfour.js";

export type GamesParse =
  | { ok: true; msg: GamesClientMessage }
  | { ok: true; test: GamesTestMessage }
  | { ok: false; for: string; code: GamesRejectCode; detail: string };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const int = (v: unknown, min: number, max: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;
const code4 = (v: unknown): v is number[] => Array.isArray(v) && v.length === 4 && v.every((x) => int(x, 0, 5));

function parseMove(v: unknown): GamesMove | null {
  if (!isObj(v)) return null;
  switch (v.kind) {
    case "set-code":
    case "guess":
      return code4(v.code) ? { kind: v.kind, code: [...v.code] } : null;
    case "submit":
      return typeof v.expr === "string" && v.expr.length <= MAX_EXPR_LENGTH ? { kind: "submit", expr: v.expr } : null;
    case "pass":
      return { kind: "pass" };
    case "take":
      return int(v.row, 0, 15) && int(v.count, 1, 99) ? { kind: "take", row: v.row, count: v.count } : null;
    default:
      return null;
  }
}

/**
 * @param testHooks true only when the server runs with OUR_CINEMA_E2E=1:
 *   then "games-test" is accepted, otherwise it is an unknown message.
 */
export function parseGamesMessage(raw: string, testHooks = false): GamesParse | null {
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isObj(v) || typeof v.type !== "string" || !v.type.startsWith("games-")) return null;
  const type = v.type.slice(0, 40);
  const bad = (detail: string): GamesParse => ({ ok: false, for: type, code: "BAD_MESSAGE", detail });

  switch (v.type) {
    case "games-join":
    case "games-ready":
    case "games-leave":
    case "games-rematch":
      return { ok: true, msg: { type: v.type } };
    case "games-open":
      return GAME_IDS.includes(v.game as GameId) ? { ok: true, msg: { type: "games-open", game: v.game as GameId } } : bad("There's no such game.");
    case "games-move": {
      const move = parseMove(v.move);
      return move ? { ok: true, msg: { type: "games-move", move } } : bad("That move isn't readable.");
    }
    case "games-test":
      if (!testHooks) break;
      if (v.action === "peek") return { ok: true, test: { type: "games-test", action: "peek" } };
      if (v.action === "seed" && int(v.seed, 0, 2 ** 31)) return { ok: true, test: { type: "games-test", action: "seed", seed: v.seed } };
      if (v.action === "duel-game" && GAME_IDS.includes(v.game as GameId)) return { ok: true, test: { type: "games-test", action: "duel-game", game: v.game as GameId } };
      return bad("Unknown test action.");
  }
  return { ok: false, for: type, code: "UNKNOWN", detail: "The server doesn't know that message." };
}
