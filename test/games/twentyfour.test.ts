import { describe, expect, it } from "vitest";
import { seededRng } from "../../server/games/rng.js";
import type { MoveResult } from "../../server/games/result.js";
import {
  POINTS_TO_WIN,
  check,
  deal,
  evaluate,
  newTwentyFour,
  parse,
  pass,
  solvable,
  solve,
  submit,
  tokenize,
  type TwentyFourState,
} from "../../server/games/twentyfour.js";

const A = "anas";
const B = "jinane";

function ok(r: MoveResult<TwentyFourState>): TwentyFourState {
  if (!r.ok) throw new Error(`${r.code}: ${r.detail}`);
  return r.state;
}

const valueOf = (text: string) => {
  const t = tokenize(text);
  if (!t.ok) throw new Error(t.detail);
  const p = parse(t.tokens);
  if (!p.ok) throw new Error(p.detail);
  return evaluate(p.node);
};

describe("solver", () => {
  it("finds the classic hard ones", () => {
    for (const set of [[1, 5, 5, 5], [3, 3, 8, 8], [1, 3, 4, 6], [4, 4, 10, 10], [1, 4, 5, 6], [2, 7, 7, 10]]) {
      const answer = solve(set);
      expect(answer, String(set)).not.toBeNull();
      expect(check(set, answer!), `${set}: ${answer}`).toMatchObject({ ok: true });
    }
  });

  it("knows the impossible ones", () => {
    for (const set of [[1, 1, 1, 1], [1, 1, 1, 2], [13, 13, 13, 13], [1, 1, 5, 9]]) expect(solvable(set), String(set)).toBe(false);
  });

  it("every deal is solvable, and a seed always deals the same numbers", () => {
    const rng = seededRng(7);
    for (let i = 0; i < 40; i++) {
      const d = deal(rng);
      expect(d).toHaveLength(4);
      for (const n of d) expect(n >= 1 && n <= 13 && Number.isInteger(n)).toBe(true);
      expect(solvable(d)).toBe(true);
    }
    expect(deal(seededRng(42))).toEqual(deal(seededRng(42)));
  });
});

describe("checking an answer (own tokenizer + parser, exact rationals)", () => {
  it("accepts a valid answer in ASCII or with the display symbols", () => {
    expect(check([4, 6, 8, 2], "(8 - 4) * 6 / 2 * 2")).toMatchObject({ ok: false }); // uses 2 twice
    expect(check([4, 6, 8, 2], "(8 - 4) * 6 * 2 / 2")).toMatchObject({ ok: false });
    expect(check([8, 4, 6, 1], "(8 − 4) × 6 × 1")).toEqual({ ok: true, pretty: "(8 − 4) × 6 × 1" });
    expect(check([8, 4, 6, 1], "(8-4)*6/1")).toEqual({ ok: true, pretty: "(8 − 4) × 6 ÷ 1" });
  });

  it("uses rational arithmetic: non-integer steps are fine", () => {
    expect(check([1, 5, 5, 5], "5 × (5 − 1 ÷ 5)")).toMatchObject({ ok: true });
    expect(check([3, 3, 8, 8], "8 ÷ (3 − 8 ÷ 3)")).toMatchObject({ ok: true });
    expect(valueOf("1 / 3 + 1 / 3 + 1 / 3")).toEqual({ n: 1, d: 1 });
  });

  it("respects precedence and left-to-right order", () => {
    expect(valueOf("2 + 3 × 4")).toEqual({ n: 14, d: 1 });
    expect(valueOf("8 − 4 − 2")).toEqual({ n: 2, d: 1 });
    expect(valueOf("8 ÷ 4 ÷ 2")).toEqual({ n: 1, d: 1 });
  });

  it("each dealt number exactly once", () => {
    expect(check([1, 5, 5, 5], "5 × 5 − 1")).toMatchObject({ ok: false, detail: expect.stringContaining("exactly once") });
    expect(check([2, 3, 4, 1], "2 × 3 × 4 × 1 × 1")).toMatchObject({ ok: false });
    expect(check([6, 6, 6, 6], "6 + 6 + 6 + 6")).toMatchObject({ ok: true });
    expect(check([6, 6, 6, 6], "6 + 6 + 6 + 7 − 1")).toMatchObject({ ok: false });
  });

  it("refuses to join numbers: two numbers need an operation between them", () => {
    expect(check([1, 2, 3, 4], "1 2 × 3 − 4 + 4")).toMatchObject({ ok: false });
    expect(check([12, 2, 1, 1], "12 × 2 × 1 × 1")).toMatchObject({ ok: true });
    // "12" typed from a 1 and a 2 is not a dealt 12
    expect(check([1, 2, 2, 1], "12 × 2 × 1")).toMatchObject({ ok: false });
  });

  it("division by zero is an error, not a crash", () => {
    expect(check([4, 4, 6, 6], "4 ÷ (4 − 4) + 6")).toMatchObject({ ok: false });
    expect(check([2, 2, 6, 6], "6 ÷ (2 − 2) × 6")).toEqual({ ok: false, detail: "That divides by zero." });
  });

  it("explains a wrong total", () => {
    expect(check([1, 2, 3, 4], "1 + 2 + 3 + 4")).toEqual({ ok: false, detail: "That makes 10, not 24." });
    expect(check([1, 2, 3, 4], "1 ÷ 2 + 3 + 4")).toEqual({ ok: false, detail: "That makes 15/2, not 24." });
  });

  it("rejects syntax errors, unary minus, odd characters and anything eval-like", () => {
    for (const bad of [
      "",
      "(1 + 2 × 3 × 4",
      "1 + 2) × 3 × 4",
      "1 + + 2 × 3 × 4",
      "-1 + 2 + 3 × 7",
      "1 + 2 + 3 +",
      "()",
      "1 ^ 2 + 3 + 4",
      "process.exit()",
      "1;2;3;4",
      "1e2",
      "2 × 3 × 4 × 1 + 0x0",
      "(1)(2)(3)(4)",
    ]) {
      expect(check([1, 2, 3, 4], bad).ok, bad).toBe(false);
    }
    expect(check([1, 2, 3, 4], "1 × 2 × 3 × 4")).toMatchObject({ ok: true });
    expect(check([1, 2, 3, 4], "((1 × 2) × (3 × 4))")).toMatchObject({ ok: true });
  });

  it("refuses an overlong answer", () => {
    expect(check([1, 2, 3, 4], "(".repeat(200))).toMatchObject({ ok: false });
  });
});

describe("the match", () => {
  const rng = () => seededRng(3);

  it("both see the same four numbers; the first valid answer takes the round and a new deal comes", () => {
    const r = rng();
    let s = newTwentyFour([A, B], r);
    const first = s.numbers;
    s = ok(submit(s, B, solve(first)!, r));
    expect(s.points).toEqual({ [A]: 0, [B]: 1 });
    expect(s.round).toBe(2);
    expect(s.history[0]).toMatchObject({ no: 1, numbers: first, winner: B });
  });

  it("a wrong answer is refused and changes nothing", () => {
    const r = rng();
    const s = newTwentyFour([A, B], r);
    const res = submit(s, A, "1 + 1", r);
    expect(res).toMatchObject({ ok: false, code: "BAD_MOVE" });
    expect(submit(s, A, 42, r)).toMatchObject({ ok: false, code: "BAD_MOVE" });
    expect(submit(s, "stranger", solve(s.numbers)!, r)).toMatchObject({ ok: false, code: "NOT_A_PLAYER" });
  });

  it("one pass waits; both pass voids the round with one solution and no point", () => {
    const r = rng();
    let s = newTwentyFour([A, B], r);
    const nums = s.numbers;
    s = ok(pass(s, A, r));
    expect(s.passed).toEqual([A]);
    expect(pass(s, A, r)).toMatchObject({ ok: false, code: "BAD_MOVE" });
    s = ok(pass(s, B, r));
    expect(s.points).toEqual({ [A]: 0, [B]: 0 });
    expect(s.passed).toEqual([]);
    expect(s.round).toBe(2);
    expect(s.history[0]!.winner).toBeNull();
    expect(check(nums, s.history[0]!.answer)).toMatchObject({ ok: true });
  });

  it("a player who passed may still answer", () => {
    const r = rng();
    let s = newTwentyFour([A, B], r);
    s = ok(pass(s, A, r));
    s = ok(submit(s, A, solve(s.numbers)!, r));
    expect(s.points[A]).toBe(1);
  });

  it("first to 3 points wins (best of 5), then no more moves", () => {
    const r = rng();
    let s = newTwentyFour([A, B], r);
    s = ok(submit(s, A, solve(s.numbers)!, r));
    s = ok(submit(s, B, solve(s.numbers)!, r));
    s = ok(submit(s, B, solve(s.numbers)!, r));
    s = ok(submit(s, A, solve(s.numbers)!, r));
    expect(s.phase).toBe("playing");
    s = ok(submit(s, A, solve(s.numbers)!, r));
    expect(s.phase).toBe("over");
    expect(s.winner).toBe(A);
    expect(s.points[A]).toBe(POINTS_TO_WIN);
    expect(submit(s, B, "1", r)).toMatchObject({ ok: false, code: "WRONG_PHASE" });
    expect(pass(s, B, r)).toMatchObject({ ok: false, code: "WRONG_PHASE" });
  });
});
