// @ts-check
// Twenty-four on the phone: tap the four number tiles, operation keys and
// brackets to build an answer; the server checks it exactly.

import { popInto24 } from "./fx.js";
import { h } from "./ui.js";

/** @typedef {import("./ui.js").BoardCtx} BoardCtx */
/** @typedef {import("../../shared/games-protocol").TwentyFourView} TwentyFourView */

/** @typedef {{ kind: "num", tile: number } | { kind: "op", op: "+" | "-" | "*" | "/" } | { kind: "open" } | { kind: "close" }} Tok */

/** @type {Tok[]} */
let draft = [];
let draftFor = "";
/** @type {() => void} */
let rerender = () => {};

const GLYPH = { "+": "+", "-": "−", "*": "×", "/": "÷" };
const OP_NAME = { "+": "plus", "-": "minus", "*": "times", "/": "divided by" };

/**
 * @param {Tok[]} toks
 * @param {number[]} numbers
 * @param {boolean} display
 */
function text(toks, numbers, display) {
  return toks
    .map((t) => (t.kind === "num" ? String(numbers[t.tile]) : t.kind === "op" ? ` ${display ? GLYPH[t.op] : t.op} ` : t.kind === "open" ? "(" : ")"))
    .join("")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * @param {HTMLElement} root
 * @param {BoardCtx} ctx
 * @param {TwentyFourView} b
 * @param {TwentyFourView | null} prev
 * @param {() => void} again
 */
export function renderTwentyFour(root, ctx, b, prev, again) {
  rerender = again;
  const roundKey = `${ctx.session.match}:${b.round}`;
  if (roundKey !== draftFor) {
    draft = [];
    draftFor = roundKey;
  }
  const { me, partner, live } = ctx;
  const used = new Set(draft.flatMap((t) => (t.kind === "num" ? [t.tile] : [])));
  const lastTok = draft.at(-1);
  const wantsNumber = !lastTok || lastTok.kind === "op" || lastTok.kind === "open";

  // the tiles that just left, for the pop (taken before the new ones replace them)
  const oldTiles = /** @type {HTMLElement[]} */ ([...root.querySelectorAll(".g-tile:not(.g-tile-ghost)")]);
  const newRound = prev && prev.round !== b.round;
  const lastRound = b.history.at(-1);
  if (newRound && lastRound) popInto24(oldTiles, lastRound.winner ? "24" : "pass");

  const panel = h("div", { class: "g-panel tf" });
  if (lastRound) {
    const who = lastRound.winner === me ? "You" : lastRound.winner ? partner.name : null;
    panel.append(
      h("p", { class: "tf-last", id: "lastRound", role: "status" },
        h("span", { class: "tf-last-who", text: who ? `${who} took round ${lastRound.no}` : `Round ${lastRound.no}: both passed` }),
        h("span", { class: "tf-last-expr", text: who ? lastRound.answer : `One way: ${lastRound.answer}` })),
    );
  }
  panel.append(h("p", { class: "g-label", text: `Round ${b.round}, first to ${b.pointsToWin}` }));

  const tiles = h("div", { class: "tf-tiles", role: "group", "aria-label": "Numbers" });
  b.numbers.forEach((n, i) => {
    const t = h("button", { type: "button", class: "g-tile", "data-tile": i, "data-value": n, text: String(n), disabled: !live || used.has(i) || !wantsNumber, "aria-label": `${n}${used.has(i) ? ", used" : ""}` });
    t.addEventListener("click", () => {
      draft.push({ kind: "num", tile: i });
      rerender();
    });
    tiles.append(t);
  });
  panel.append(tiles);

  const expr = h("output", { class: `tf-expr${draft.length ? "" : " is-empty"}`, id: "expr", "aria-live": "polite", text: draft.length ? text(draft, b.numbers, true) : "Tap numbers and operations" });
  panel.append(expr);

  const keys = h("div", { class: "tf-keys", role: "group", "aria-label": "Operations" });
  /**
   * @param {string} label
   * @param {string} aria
   * @param {Record<string, string>} data
   * @param {boolean} enabled
   * @param {() => void} act
   */
  const key = (label, aria, data, enabled, act) => {
    const k = h("button", { type: "button", class: "tf-key", "aria-label": aria, text: label, disabled: !live || !enabled, ...data });
    k.addEventListener("click", () => {
      act();
      rerender();
    });
    keys.append(k);
  };
  const afterValue = !!lastTok && (lastTok.kind === "num" || lastTok.kind === "close");
  const depth = draft.reduce((d, t) => d + (t.kind === "open" ? 1 : t.kind === "close" ? -1 : 0), 0);
  for (const op of /** @type {const} */ (["+", "-", "*", "/"])) {
    key(GLYPH[op], OP_NAME[op], { "data-op": op }, afterValue, () => draft.push({ kind: "op", op }));
  }
  key("(", "open bracket", { "data-op": "(" }, wantsNumber, () => draft.push({ kind: "open" }));
  key(")", "close bracket", { "data-op": ")" }, afterValue && depth > 0, () => draft.push({ kind: "close" }));
  key("⌫", "delete last", { "data-op": "back" }, draft.length > 0, () => draft.pop());
  key("Clear", "clear the answer", { "data-op": "clear" }, draft.length > 0, () => (draft = []));
  panel.append(keys);

  const iPassed = b.passed.includes(me);
  const theyPassed = b.passed.includes(partner.id);
  if (theyPassed || iPassed) {
    panel.append(h("p", { class: "g-panel-text", id: "passNote", text: iPassed && !theyPassed ? `You passed. If ${partner.name} passes too, you'll see a solution.` : !iPassed ? `${partner.name} passed. Pass too to see a solution, or find it.` : "" }));
  }

  const pass = h("button", { type: "button", class: "oc-btn oc-btn-cloud", id: "passBtn", text: iPassed ? "Passed" : "Pass", disabled: !live || iPassed });
  pass.addEventListener("click", () => ctx.move({ kind: "pass" }));
  const allUsed = used.size === 4 && afterValue && depth === 0;
  const submit = h("button", { type: "button", class: "oc-btn oc-btn-ink", id: "submitBtn", text: "Submit", disabled: !live || !allUsed });
  submit.addEventListener("click", () => ctx.move({ kind: "submit", expr: text(draft, b.numbers, false) }));
  panel.append(h("div", { class: "g-actions" }, pass, submit));
  root.replaceChildren(panel);
}

/**
 * @param {TwentyFourView} b
 * @param {string} id
 */
export function twentyFourStatus(b, id) {
  const p = b.points[id] ?? 0;
  return p === 1 ? "1 point" : `${p} points`;
}
