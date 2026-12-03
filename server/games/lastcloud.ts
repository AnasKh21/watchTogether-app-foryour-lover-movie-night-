// Last cloud: misère Nim. Rows of clouds (1, 3, 5, 7 by default); players take
// turns; on your turn take one or more clouds from a single row. Whoever
// takes the last cloud loses. Pure strategy: no luck, no clock.
//
// The first player is chosen by the caller (the session alternates it
// between rematches).

import type { Rng } from "./rng.js";
import { randInt } from "./rng.js";
import { reject, type MoveResult } from "./result.js";

export const DEFAULT_ROWS: readonly number[] = [1, 3, 5, 7];
export const MAX_ROW = 9;

export interface LastCloudMove {
  by: string;
  row: number;
  count: number;
}

export interface LastCloudState {
  players: readonly [string, string];
  rows: number[];
  turn: string;
  /** who played first this game */
  first: string;
  moves: LastCloudMove[];
  phase: "playing" | "over";
  /** the one who did NOT take the last cloud */
  winner: string | null;
  loser: string | null;
}

/** A seeded variant: 4 rows, each 1..7, at least 10 clouds, never all equal. */
export function variantRows(rng: Rng): number[] {
  for (;;) {
    const rows = [randInt(rng, 1, 7), randInt(rng, 1, 7), randInt(rng, 1, 7), randInt(rng, 1, 7)].sort((a, b) => a - b);
    if (rows.reduce((a, b) => a + b, 0) >= 10 && new Set(rows).size > 1) return rows;
  }
}

export function newLastCloud(players: readonly [string, string], first: string, rows: readonly number[] = DEFAULT_ROWS): LastCloudState {
  if (!players.includes(first)) throw new Error("first player must be a player");
  if (rows.length === 0 || rows.some((r) => !Number.isInteger(r) || r < 0 || r > MAX_ROW) || rows.every((r) => r === 0)) {
    throw new Error("bad rows");
  }
  return { players, rows: [...rows], turn: first, first, moves: [], phase: "playing", winner: null, loser: null };
}

const other = (s: LastCloudState, id: string) => (s.players[0] === id ? s.players[1] : s.players[0]);

export function take(s: LastCloudState, by: string, row: unknown, count: unknown): MoveResult<LastCloudState> {
  if (!s.players.includes(by)) return reject("NOT_A_PLAYER", "You're not in this game.");
  if (s.phase !== "playing") return reject("WRONG_PHASE", "The game is over.");
  if (s.turn !== by) return reject("WRONG_TURN", "It's not your turn.");
  if (typeof row !== "number" || !Number.isInteger(row) || row < 0 || row >= s.rows.length) return reject("BAD_MOVE", "Pick a row.");
  const left = s.rows[row]!;
  if (left === 0) return reject("BAD_MOVE", "That row is empty.");
  if (typeof count !== "number" || !Number.isInteger(count) || count < 1) return reject("BAD_MOVE", "Take at least one cloud.");
  if (count > left) return reject("BAD_MOVE", `That row has only ${left}.`);
  const rows = s.rows.map((r, i) => (i === row ? r - count : r));
  const moves = [...s.moves, { by, row, count }];
  if (rows.every((r) => r === 0)) {
    return { ok: true, state: { ...s, rows, moves, phase: "over", loser: by, winner: other(s, by) } };
  }
  return { ok: true, state: { ...s, rows, moves, turn: other(s, by) } };
}

/**
 * The winning move for the player to move, or null when every move loses
 * against perfect play (misère Nim theory). Used by tests to check the rules
 * agree with the theory; the game never plays for anyone.
 */
export function winningMove(rows: readonly number[]): { row: number; count: number } | null {
  const big = rows.filter((r) => r > 1).length;
  if (big === 0) {
    // only 1s: you want to leave an odd number of 1s
    const ones = rows.filter((r) => r === 1).length;
    if (ones % 2 === 1) return null;
    const i = rows.indexOf(1);
    return i < 0 ? null : { row: i, count: 1 };
  }
  if (big === 1) {
    // reduce the big row to 0 or 1 so an odd number of 1-rows remain
    const i = rows.findIndex((r) => r > 1);
    const ones = rows.filter((r) => r === 1).length;
    const keep = ones % 2 === 1 ? 0 : 1;
    return { row: i, count: rows[i]! - keep };
  }
  const x = rows.reduce((a, b) => a ^ b, 0);
  if (x === 0) return null;
  const i = rows.findIndex((r) => (r ^ x) < r);
  return { row: i, count: rows[i]! - (rows[i]! ^ x) };
}
