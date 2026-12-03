// Twenty-four: both players get the same four numbers (1-13) and race to make
// 24 with + − × ÷ and brackets, using each number exactly once. The first
// valid answer takes the round; either may pass, and when both pass the round
// is void and one solution is shown. First to 3 points wins (best of 5; void
// rounds don't count). Every deal is solvable (checked by the solver below).
//
// Answers arrive as text and are checked by our own tokenizer and parser with
// exact rational arithmetic (8 ÷ 3 is 8/3, not 2.666...): never eval.

import { randInt, type Rng } from "./rng.js";
import { reject, type MoveResult } from "./result.js";

export const TARGET = 24;
export const POINTS_TO_WIN = 3;
export const MAX_EXPR_LENGTH = 120;

// ---------- exact rationals ----------
export interface Rational {
  n: number;
  /** always > 0 */
  d: number;
}

const gcd = (a: number, b: number): number => {
  a = Math.abs(a);
  b = Math.abs(b);
  while (b) [a, b] = [b, a % b];
  return a || 1;
};

export function rat(n: number, d = 1): Rational {
  if (d === 0) throw new Error("zero denominator");
  if (d < 0) {
    n = -n;
    d = -d;
  }
  const g = gcd(n, d);
  return { n: n / g, d: d / g };
}

const add = (a: Rational, b: Rational) => rat(a.n * b.d + b.n * a.d, a.d * b.d);
const sub = (a: Rational, b: Rational) => rat(a.n * b.d - b.n * a.d, a.d * b.d);
const mul = (a: Rational, b: Rational) => rat(a.n * b.n, a.d * b.d);
/** null for a division by zero */
const div = (a: Rational, b: Rational): Rational | null => (b.n === 0 ? null : rat(a.n * b.d, a.d * b.n));
const is = (a: Rational, k: number) => a.d === 1 && a.n === k;

// ---------- tokenizer ----------
export type Op = "+" | "-" | "*" | "/";
export type Token = { kind: "num"; value: number } | { kind: "op"; op: Op } | { kind: "open" } | { kind: "close" };

const OPS: Record<string, Op> = { "+": "+", "-": "-", "−": "-", "–": "-", "*": "*", "×": "*", "/": "/", "÷": "/" };
export const OP_GLYPH: Record<Op, string> = { "+": "+", "-": "−", "*": "×", "/": "÷" };

export function tokenize(text: string): { ok: true; tokens: Token[] } | { ok: false; detail: string } {
  const tokens: Token[] = [];
  let i = 0;
  while (i < text.length) {
    const c = text[i]!;
    if (c === " " || c === "\t") {
      i++;
    } else if (c >= "0" && c <= "9") {
      let j = i;
      while (j < text.length && text[j]! >= "0" && text[j]! <= "9") j++;
      if (j - i > 3) return { ok: false, detail: "That number is too long." };
      tokens.push({ kind: "num", value: Number(text.slice(i, j)) });
      i = j;
    } else if (c === "(") {
      tokens.push({ kind: "open" });
      i++;
    } else if (c === ")") {
      tokens.push({ kind: "close" });
      i++;
    } else if (OPS[c]) {
      tokens.push({ kind: "op", op: OPS[c]! });
      i++;
    } else {
      return { ok: false, detail: `"${c}" isn't allowed: only numbers, + − × ÷ and brackets.` };
    }
  }
  return { ok: true, tokens };
}

// ---------- parser (recursive descent) ----------
//   expr   := term (("+" | "-") term)*
//   term   := factor (("*" | "/") factor)*
//   factor := number | "(" expr ")"
// No unary minus, no implicit multiplication, no joining numbers.
export type Node = { kind: "num"; value: number } | { kind: "bin"; op: Op; left: Node; right: Node };

export function parse(tokens: Token[]): { ok: true; node: Node } | { ok: false; detail: string } {
  let pos = 0;
  class Fail extends Error {}
  const peek = () => tokens[pos];

  function factor(): Node {
    const t = peek();
    if (!t) throw new Fail("The answer stops too early.");
    if (t.kind === "num") {
      pos++;
      return { kind: "num", value: t.value };
    }
    if (t.kind === "open") {
      pos++;
      const inner = expr();
      if (peek()?.kind !== "close") throw new Fail("A bracket isn't closed.");
      pos++;
      return inner;
    }
    if (t.kind === "close") throw new Fail("A bracket closes too early.");
    throw new Fail(`${OP_GLYPH[t.op]} needs a number before it.`);
  }
  function term(): Node {
    let left = factor();
    for (let t = peek(); t?.kind === "op" && (t.op === "*" || t.op === "/"); t = peek()) {
      pos++;
      left = { kind: "bin", op: t.op, left, right: factor() };
    }
    return left;
  }
  function expr(): Node {
    let left = term();
    for (let t = peek(); t?.kind === "op" && (t.op === "+" || t.op === "-"); t = peek()) {
      pos++;
      left = { kind: "bin", op: t.op, left, right: term() };
    }
    return left;
  }

  try {
    if (tokens.length === 0) return { ok: false, detail: "Build an answer first." };
    const node = expr();
    if (pos < tokens.length) {
      const t = tokens[pos]!;
      return { ok: false, detail: t.kind === "close" ? "There's a bracket too many." : t.kind === "num" ? "Two numbers need an operation between them." : "Something is out of place." };
    }
    return { ok: true, node };
  } catch (e) {
    if (e instanceof Fail) return { ok: false, detail: e.message };
    throw e;
  }
}

/** Exact value of a tree; null on a division by zero. */
export function evaluate(node: Node): Rational | null {
  if (node.kind === "num") return rat(node.value);
  const l = evaluate(node.left);
  const r = evaluate(node.right);
  if (!l || !r) return null;
  switch (node.op) {
    case "+":
      return add(l, r);
    case "-":
      return sub(l, r);
    case "*":
      return mul(l, r);
    case "/":
      return div(l, r);
  }
}

const numbersIn = (node: Node): number[] => (node.kind === "num" ? [node.value] : [...numbersIn(node.left), ...numbersIn(node.right)]);
const sameMultiset = (a: number[], b: number[]) => a.length === b.length && [...a].sort((x, y) => x - y).join() === [...b].sort((x, y) => x - y).join();

export const formatRational = (r: Rational) => (r.d === 1 ? String(r.n) : `${r.n}/${r.d}`);

/** Display form of the tokens: "(8 − 4) × 6". */
export function formatTokens(tokens: Token[]): string {
  return tokens
    .map((t) => (t.kind === "num" ? String(t.value) : t.kind === "op" ? ` ${OP_GLYPH[t.op]} ` : t.kind === "open" ? "(" : ")"))
    .join("")
    .replace(/\s+/g, " ")
    .trim();
}

export type CheckResult = { ok: true; pretty: string } | { ok: false; detail: string };

/** Is this text a valid answer for these numbers? */
export function check(numbers: readonly number[], text: string): CheckResult {
  if (text.length > MAX_EXPR_LENGTH) return { ok: false, detail: "That answer is too long." };
  const t = tokenize(text);
  if (!t.ok) return t;
  const p = parse(t.tokens);
  if (!p.ok) return p;
  if (!sameMultiset(numbersIn(p.node), [...numbers])) return { ok: false, detail: `Use each of ${numbers.join(", ")} exactly once.` };
  const value = evaluate(p.node);
  if (!value) return { ok: false, detail: "That divides by zero." };
  if (!is(value, TARGET)) return { ok: false, detail: `That makes ${formatRational(value)}, not ${TARGET}.` };
  return { ok: true, pretty: formatTokens(t.tokens) };
}

// ---------- solver ----------
interface Item {
  v: Rational;
  text: string;
  /** a bare number: needs no brackets */
  atom: boolean;
}
const wrap = (i: Item) => (i.atom ? i.text : `(${i.text})`);

/** One way to make 24 from these numbers (display form), or null. */
export function solve(numbers: readonly number[], target = TARGET): string | null {
  const found = search(numbers.map((n) => ({ v: rat(n), text: String(n), atom: true })), target);
  return found;
}

function search(items: Item[], target: number): string | null {
  if (items.length === 1) return is(items[0]!.v, target) ? items[0]!.text : null;
  for (let i = 0; i < items.length; i++) {
    for (let j = 0; j < items.length; j++) {
      if (i === j) continue;
      const a = items[i]!;
      const b = items[j]!;
      const rest = items.filter((_, k) => k !== i && k !== j);
      const options: (Item | null)[] = [
        i < j ? { v: add(a.v, b.v), text: `${a.text} + ${b.text}`, atom: false } : null,
        { v: sub(a.v, b.v), text: `${a.text} − ${wrap(b)}`, atom: false },
        i < j ? { v: mul(a.v, b.v), text: `${wrap(a)} × ${wrap(b)}`, atom: false } : null,
      ];
      const q = div(a.v, b.v);
      if (q) options.push({ v: q, text: `${wrap(a)} ÷ ${wrap(b)}`, atom: false });
      for (const o of options) {
        if (!o) continue;
        const r = search([...rest, o], target);
        if (r) return r;
      }
    }
  }
  return null;
}

export const solvable = (numbers: readonly number[]) => solve(numbers) !== null;

/** Four numbers 1-13 that can make 24. */
export function deal(rng: Rng): number[] {
  for (;;) {
    const n = [randInt(rng, 1, 13), randInt(rng, 1, 13), randInt(rng, 1, 13), randInt(rng, 1, 13)];
    if (solvable(n)) return n;
  }
}

// ---------- the match ----------
export interface TwentyFourRound {
  no: number;
  numbers: number[];
  /** null: both passed */
  winner: string | null;
  /** the winner's answer, or one solution when both passed */
  answer: string;
}

export interface TwentyFourState {
  players: readonly [string, string];
  /** deal number, from 1 */
  round: number;
  numbers: number[];
  passed: string[];
  points: Record<string, number>;
  history: TwentyFourRound[];
  phase: "playing" | "over";
  winner: string | null;
}

export function newTwentyFour(players: readonly [string, string], rng: Rng): TwentyFourState {
  return {
    players,
    round: 1,
    numbers: deal(rng),
    passed: [],
    points: { [players[0]]: 0, [players[1]]: 0 },
    history: [],
    phase: "playing",
    winner: null,
  };
}

function nextRound(s: TwentyFourState, record: TwentyFourRound, rng: Rng): TwentyFourState {
  const points = record.winner ? { ...s.points, [record.winner]: (s.points[record.winner] ?? 0) + 1 } : s.points;
  const history = [...s.history, record];
  const champion = s.players.find((p) => (points[p] ?? 0) >= POINTS_TO_WIN) ?? null;
  if (champion) return { ...s, points, history, passed: [], phase: "over", winner: champion };
  return { ...s, points, history, passed: [], round: s.round + 1, numbers: deal(rng) };
}

export function submit(s: TwentyFourState, by: string, text: unknown, rng: Rng): MoveResult<TwentyFourState> {
  if (!s.players.includes(by)) return reject("NOT_A_PLAYER", "You're not in this game.");
  if (s.phase !== "playing") return reject("WRONG_PHASE", "The game is over.");
  if (typeof text !== "string") return reject("BAD_MOVE", "Build an answer first.");
  const c = check(s.numbers, text);
  if (!c.ok) return reject("BAD_MOVE", c.detail);
  return { ok: true, state: nextRound(s, { no: s.round, numbers: [...s.numbers], winner: by, answer: c.pretty }, rng) };
}

export function pass(s: TwentyFourState, by: string, rng: Rng): MoveResult<TwentyFourState> {
  if (!s.players.includes(by)) return reject("NOT_A_PLAYER", "You're not in this game.");
  if (s.phase !== "playing") return reject("WRONG_PHASE", "The game is over.");
  if (s.passed.includes(by)) return reject("BAD_MOVE", "You already passed this one.");
  const passed = [...s.passed, by];
  if (s.players.every((p) => passed.includes(p))) {
    return { ok: true, state: nextRound(s, { no: s.round, numbers: [...s.numbers], winner: null, answer: solve(s.numbers) ?? "" }, rng) };
  }
  return { ok: true, state: { ...s, passed } };
}
