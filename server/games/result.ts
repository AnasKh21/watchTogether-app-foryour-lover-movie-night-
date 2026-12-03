// What a game engine answers to a move: the new state, or why not.

export type RejectCode = "WRONG_TURN" | "BAD_MOVE" | "WRONG_PHASE" | "NOT_A_PLAYER" | "ALREADY_FINISHED";

export type Rejection = { ok: false; code: RejectCode; detail: string };
export type MoveResult<S> = { ok: true; state: S } | Rejection;

export const reject = (code: RejectCode, detail: string): Rejection => ({ ok: false, code, detail });
