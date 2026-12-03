// Codebreaker: each player sets a secret code of 4 symbols out of 6 (repeats
// allowed); then both crack the OTHER's code at the same time. Each guess is
// answered with exact (right symbol, right place) and misplaced (right
// symbol, wrong place) counts.
//
// A player is finished when they crack the code or have used all 10 guesses.
// Score = guesses used to crack it, 11 for not cracked. Lower score wins; on
// equal scores the one who finished first wins (the server orders moves), so
// there is never a draw. The game ends as soon as the result can't change:
// both finished, or one finished and the other can no longer beat them.
//
// Pure: no clock, no I/O. State is plain data; every function returns a new state.

import { reject, type MoveResult } from "./result.js";

export const CODE_LENGTH = 4;
export const SYMBOLS = 6;
export const MAX_GUESSES = 10;
export const UNCRACKED_SCORE = MAX_GUESSES + 1;

export type Code = readonly number[];

export interface Guess {
  code: number[];
  exact: number;
  misplaced: number;
}

export interface CodebreakerState {
  players: readonly [string, string];
  secrets: Record<string, number[] | null>;
  /** each player's guesses at the OTHER's code */
  guesses: Record<string, Guess[]>;
  /** move number at which each player finished (cracked or out of guesses) */
  finishedAt: Record<string, number | null>;
  cracked: Record<string, boolean>;
  /** server move counter, for "who finished first" */
  moves: number;
  phase: "setting" | "guessing" | "over";
  winner: string | null;
}

export function newCodebreaker(players: readonly [string, string]): CodebreakerState {
  const [a, b] = players;
  return {
    players,
    secrets: { [a]: null, [b]: null },
    guesses: { [a]: [], [b]: [] },
    finishedAt: { [a]: null, [b]: null },
    cracked: { [a]: false, [b]: false },
    moves: 0,
    phase: "setting",
    winner: null,
  };
}

export function isCode(v: unknown): v is number[] {
  return (
    Array.isArray(v) &&
    v.length === CODE_LENGTH &&
    v.every((x) => typeof x === "number" && Number.isInteger(x) && x >= 0 && x < SYMBOLS)
  );
}

/** Exact and misplaced counts of a guess against a secret (classic Mastermind). */
export function score(secret: Code, guess: Code): { exact: number; misplaced: number } {
  let exact = 0;
  const left = new Array<number>(SYMBOLS).fill(0);
  const right = new Array<number>(SYMBOLS).fill(0);
  for (let i = 0; i < CODE_LENGTH; i++) {
    if (secret[i] === guess[i]) exact++;
    else {
      left[secret[i]!]!++;
      right[guess[i]!]!++;
    }
  }
  let misplaced = 0;
  for (let s = 0; s < SYMBOLS; s++) misplaced += Math.min(left[s]!, right[s]!);
  return { exact, misplaced };
}

export const opponentOf = (s: { players: readonly [string, string] }, id: string) => (s.players[0] === id ? s.players[1] : s.players[0]);
const isPlayer = (s: CodebreakerState, id: string) => s.players.includes(id);

/** Score so far: guesses to crack it, or 11. */
export function playerScore(s: CodebreakerState, id: string): number {
  return s.cracked[id] ? s.guesses[id]!.length : UNCRACKED_SCORE;
}

export function setSecret(s: CodebreakerState, by: string, code: unknown): MoveResult<CodebreakerState> {
  if (!isPlayer(s, by)) return reject("NOT_A_PLAYER", "You're not in this game.");
  if (s.phase !== "setting") return reject("WRONG_PHASE", "The codes are already set.");
  if (s.secrets[by]) return reject("WRONG_PHASE", "You already set your code.");
  if (!isCode(code)) return reject("BAD_MOVE", `A code is ${CODE_LENGTH} symbols.`);
  const secrets = { ...s.secrets, [by]: [...code] };
  const phase = s.players.every((p) => secrets[p]) ? "guessing" : "setting";
  return { ok: true, state: { ...s, secrets, phase } };
}

/** Decide the game if the result can no longer change. */
function settle(s: CodebreakerState): CodebreakerState {
  const [a, b] = s.players;
  const fa = s.finishedAt[a] ?? null;
  const fb = s.finishedAt[b] ?? null;
  if (fa !== null && fb !== null) {
    const sa = playerScore(s, a);
    const sb = playerScore(s, b);
    const winner = sa !== sb ? (sa < sb ? a : b) : fa < fb ? a : b;
    return { ...s, phase: "over", winner };
  }
  // One finished with score k: the other (n guesses so far, finishing later)
  // only wins by cracking it in fewer than k guesses, i.e. needs n + 1 < k.
  for (const [done, open] of [[a, b], [b, a]] as const) {
    if (s.finishedAt[done] === null || s.finishedAt[open] !== null) continue;
    const k = playerScore(s, done);
    const n = s.guesses[open]!.length;
    if (n + 1 >= k) return { ...s, phase: "over", winner: done };
  }
  return s;
}

export function guess(s: CodebreakerState, by: string, code: unknown): MoveResult<CodebreakerState> {
  if (!isPlayer(s, by)) return reject("NOT_A_PLAYER", "You're not in this game.");
  if (s.phase === "setting") return reject("WRONG_PHASE", "Wait until both codes are set.");
  if (s.phase === "over") return reject("WRONG_PHASE", "The game is over.");
  if (s.finishedAt[by] !== null) return reject("ALREADY_FINISHED", "You're done: wait for the other code.");
  if (!isCode(code)) return reject("BAD_MOVE", `A guess is ${CODE_LENGTH} symbols.`);
  const secret = s.secrets[opponentOf(s, by)]!;
  const result = score(secret, code);
  const mine = [...s.guesses[by]!, { code: [...code], ...result }];
  const moves = s.moves + 1;
  const cracked = result.exact === CODE_LENGTH;
  const finished = cracked || mine.length >= MAX_GUESSES;
  const next: CodebreakerState = {
    ...s,
    moves,
    guesses: { ...s.guesses, [by]: mine },
    cracked: { ...s.cracked, [by]: cracked },
    finishedAt: finished ? { ...s.finishedAt, [by]: moves } : s.finishedAt,
  };
  return { ok: true, state: settle(next) };
}
