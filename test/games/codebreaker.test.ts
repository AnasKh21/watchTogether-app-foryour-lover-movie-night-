import { describe, expect, it } from "vitest";
import {
  MAX_GUESSES,
  UNCRACKED_SCORE,
  guess,
  isCode,
  newCodebreaker,
  playerScore,
  score,
  setSecret,
  type CodebreakerState,
} from "../../server/games/codebreaker.js";
import type { MoveResult } from "../../server/games/result.js";

const A = "anas";
const B = "jinane";

function ok(r: MoveResult<CodebreakerState>): CodebreakerState {
  if (!r.ok) throw new Error(`${r.code}: ${r.detail}`);
  return r.state;
}

/** Both secrets set: A's code is [0,1,2,3], B's code is [5,5,4,4]. */
function ready(): CodebreakerState {
  let s = newCodebreaker([A, B]);
  s = ok(setSecret(s, A, [0, 1, 2, 3]));
  return ok(setSecret(s, B, [5, 5, 4, 4]));
}
const WRONG = [0, 0, 0, 0]; // cracks neither code

describe("score (exact and misplaced)", () => {
  it.each([
    [[0, 1, 2, 3], [0, 1, 2, 3], 4, 0],
    [[0, 1, 2, 3], [3, 2, 1, 0], 0, 4],
    [[0, 1, 2, 3], [0, 2, 1, 5], 1, 2],
    [[1, 1, 2, 2], [2, 2, 1, 1], 0, 4],
    [[1, 1, 2, 2], [1, 2, 3, 4], 1, 1],
    [[0, 0, 0, 1], [1, 1, 1, 0], 0, 2],
    [[5, 5, 5, 5], [5, 4, 4, 4], 1, 0],
    [[0, 1, 2, 3], [4, 4, 5, 5], 0, 0],
  ])("secret %j, guess %j → %i exact, %i misplaced", (secret, g, exact, misplaced) => {
    expect(score(secret, g)).toEqual({ exact, misplaced });
  });
});

describe("setting the codes", () => {
  it("starts in the setting phase and moves to guessing once both codes are set", () => {
    let s = newCodebreaker([A, B]);
    expect(s.phase).toBe("setting");
    s = ok(setSecret(s, A, [0, 1, 2, 3]));
    expect(s.phase).toBe("setting");
    s = ok(setSecret(s, B, [5, 5, 5, 5]));
    expect(s.phase).toBe("guessing");
  });

  it("allows repeated symbols", () => {
    expect(setSecret(newCodebreaker([A, B]), A, [2, 2, 2, 2]).ok).toBe(true);
  });

  it("rejects codes of the wrong length, symbols out of range, non-integers and junk", () => {
    const s = newCodebreaker([A, B]);
    for (const bad of [[0, 1, 2], [0, 1, 2, 3, 4], [0, 1, 2, 6], [-1, 0, 0, 0], [0.5, 1, 2, 3], ["0", 1, 2, 3], null, "0123", {}]) {
      const r = setSecret(s, A, bad);
      expect(r.ok, JSON.stringify(bad)).toBe(false);
      if (!r.ok) expect(r.code).toBe("BAD_MOVE");
    }
    expect(isCode([0, 1, 2, 5])).toBe(true);
  });

  it("refuses setting twice, a stranger, and guessing before both codes are in", () => {
    let s = ok(setSecret(newCodebreaker([A, B]), A, [0, 1, 2, 3]));
    expect(setSecret(s, A, [1, 1, 1, 1])).toMatchObject({ ok: false, code: "WRONG_PHASE" });
    expect(setSecret(s, "stranger", [1, 1, 1, 1])).toMatchObject({ ok: false, code: "NOT_A_PLAYER" });
    expect(guess(s, A, [1, 1, 1, 1])).toMatchObject({ ok: false, code: "WRONG_PHASE" });
    s = ok(setSecret(s, B, [1, 1, 1, 1]));
    expect(setSecret(s, B, [2, 2, 2, 2])).toMatchObject({ ok: false, code: "WRONG_PHASE" });
  });
});

describe("guessing", () => {
  it("scores each guess against the OTHER player's code", () => {
    let s = ready();
    s = ok(guess(s, A, [5, 4, 4, 0])); // against B's [5,5,4,4]
    expect(s.guesses[A]).toEqual([{ code: [5, 4, 4, 0], exact: 2, misplaced: 1 }]);
    s = ok(guess(s, B, [0, 1, 2, 3])); // against A's code: cracked
    expect(s.guesses[B]!.at(-1)).toMatchObject({ exact: 4, misplaced: 0 });
    expect(s.cracked[B]).toBe(true);
  });

  it("both guess at the same time: no turn order", () => {
    let s = ready();
    s = ok(guess(s, A, WRONG));
    s = ok(guess(s, A, WRONG));
    s = ok(guess(s, B, WRONG));
    expect(s.guesses[A]).toHaveLength(2);
    expect(s.guesses[B]).toHaveLength(1);
  });

  it("rejects a bad guess without counting it", () => {
    const s = ready();
    const r = guess(s, A, [9, 9, 9, 9]);
    expect(r).toMatchObject({ ok: false, code: "BAD_MOVE" });
  });

  it("the one who cracks it in fewer guesses wins, as soon as the other can't beat it", () => {
    let s = ready();
    s = ok(guess(s, B, WRONG));
    s = ok(guess(s, A, WRONG));
    s = ok(guess(s, A, [5, 5, 4, 4])); // A cracked in 2
    // B has used 1 guess: the best B can do now is 2, a tie, and A finished first
    expect(s.phase).toBe("over");
    expect(s.winner).toBe(A);
  });

  it("ends early when the other player can no longer win", () => {
    let s = ready();
    s = ok(guess(s, A, [5, 5, 4, 4])); // A cracks in 1: B can't do better
    expect(s.phase).toBe("over");
    expect(s.winner).toBe(A);
  });

  it("keeps going while the other could still win, then fewer guesses wins", () => {
    let s = ready();
    for (let i = 0; i < 3; i++) s = ok(guess(s, A, WRONG));
    s = ok(guess(s, A, [5, 5, 4, 4])); // A: 4 guesses
    expect(s.phase).toBe("guessing"); // B has 0, could crack in 1, 2 or 3
    s = ok(guess(s, B, [0, 1, 2, 3])); // B: 1 guess
    expect(s.phase).toBe("over");
    expect(s.winner).toBe(B);
  });

  it("decides once the other has used enough guesses that they can only tie or lose", () => {
    let s = ready();
    s = ok(guess(s, A, WRONG));
    s = ok(guess(s, A, WRONG));
    s = ok(guess(s, A, [5, 5, 4, 4])); // A: 3
    s = ok(guess(s, B, [1, 1, 1, 1])); // B: 1, could still win with 2
    expect(s.phase).toBe("guessing");
    s = ok(guess(s, B, [1, 1, 1, 1])); // B: 2, best possible now is 3 = tie, and A finished first
    expect(s.phase).toBe("over");
    expect(s.winner).toBe(A);
  });

  it("equal scores: the earlier finisher wins", () => {
    let s = ready();
    s = ok(guess(s, B, WRONG));
    s = ok(guess(s, A, WRONG));
    s = ok(guess(s, B, [0, 1, 2, 3])); // B cracked in 2, finished first
    // A could only tie at 2, and a tie goes to whoever finished first
    expect(s.phase).toBe("over");
    expect(s.winner).toBe(B);
  });

  it("a player who finished can't guess again", () => {
    let s = ready();
    s = ok(guess(s, A, WRONG));
    s = ok(guess(s, A, WRONG));
    s = ok(guess(s, A, [5, 5, 4, 4]));
    s = ok(guess(s, B, WRONG)); // B: 1 guess, could crack in 2 → still on
    expect(s.phase).toBe("guessing");
    expect(guess(s, A, WRONG)).toMatchObject({ ok: false, code: "ALREADY_FINISHED" });
  });

  it("10 guesses at most; not cracking scores 11", () => {
    let s = ready();
    for (let i = 0; i < MAX_GUESSES; i++) s = ok(guess(s, A, WRONG));
    expect(s.finishedAt[A]).not.toBeNull();
    expect(playerScore(s, A)).toBe(UNCRACKED_SCORE);
    expect(guess(s, A, WRONG)).toMatchObject({ ok: false, code: "ALREADY_FINISHED" });
    expect(s.phase).toBe("guessing"); // B can still win by cracking it
    s = ok(guess(s, B, [0, 1, 2, 3]));
    expect(s.winner).toBe(B);
  });

  it("nobody cracks it: both score 11 and the one who ran out first wins", () => {
    let s = ready();
    for (let i = 0; i < MAX_GUESSES; i++) s = ok(guess(s, B, [1, 1, 1, 1]));
    expect(s.phase).toBe("guessing");
    for (let i = 0; i < MAX_GUESSES; i++) s = ok(guess(s, A, WRONG));
    expect(s.phase).toBe("over");
    expect(s.winner).toBe(B);
  });

  it("no guesses after the game is over", () => {
    let s = ready();
    s = ok(guess(s, A, [5, 5, 4, 4]));
    expect(guess(s, B, WRONG)).toMatchObject({ ok: false, code: "WRONG_PHASE" });
  });
});
