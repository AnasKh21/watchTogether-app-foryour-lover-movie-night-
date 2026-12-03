// @ts-check
// Codebreaker on the phone: set your code, then crack theirs. The server
// never sends their code until the game is over; then the hidden row flips.

import { flipIn } from "./fx.js";
import { SYMBOLS, codeName, symbolSvg } from "./symbols.js";
import { h } from "./ui.js";

/** @typedef {import("./ui.js").BoardCtx} BoardCtx */
/** @typedef {import("../../shared/games-protocol").CodebreakerView} CodebreakerView */
/** @typedef {import("../../shared/games-protocol").CodebreakerGuess} CodebreakerGuess */

/** what you are building: your code, or your next guess */
/** @type {number[]} */
let draft = [];
let draftFor = "";

/**
 * Four slots showing a code (or the draft); empty slots are dashed.
 * @param {(number | null)[]} code
 * @param {{ hidden?: boolean, small?: boolean, id?: string, label?: string }} [o]
 */
function slots(code, o = {}) {
  const row = h("div", { class: `cb-slots${o.small ? " is-small" : ""}`, id: o.id, role: "img", "aria-label": o.label ?? (code.every((c) => c !== null) ? codeName(/** @type {number[]} */ (code)) : `${code.filter((c) => c !== null).length} of 4 chosen`) });
  code.forEach((c, i) => {
    const slot = h("span", { class: `cb-slot${c === null ? " is-empty" : ""}${o.hidden ? " is-hidden" : ""}`, "data-slot": i });
    if (o.hidden) slot.append(h("span", { class: "cb-q", text: "?" }));
    else if (c !== null) slot.append(symbolSvg(c, o.small ? 20 : 30));
    row.append(slot);
  });
  return row;
}

/** @param {number[]} d */
const padded = (d) => [0, 1, 2, 3].map((i) => d[i] ?? null);

/**
 * Exact (filled) and misplaced (ring) pegs.
 * @param {CodebreakerGuess} g
 */
function pegs(g) {
  const box = h("span", { class: "cb-pegs" }, h("span", { class: "oc-visually-hidden", text: `${g.exact} exact, ${g.misplaced} misplaced` }));
  for (let i = 0; i < 4; i++) {
    const kind = i < g.exact ? "exact" : i < g.exact + g.misplaced ? "near" : "none";
    box.append(h("i", { class: `cb-peg is-${kind}`, "aria-hidden": "true" }));
  }
  return box;
}

/** @param {BoardCtx} ctx */
function palette(ctx) {
  const pad = h("div", { class: "cb-palette", role: "group", "aria-label": "Symbols" });
  SYMBOLS.forEach((sym, i) => {
    const b = h("button", { type: "button", class: "cb-key", "data-symbol": i, "aria-label": sym.name, disabled: !ctx.live || draft.length >= 4 }, symbolSvg(i, 30), h("span", { class: "cb-key-name", text: sym.name }));
    b.addEventListener("click", () => {
      if (draft.length < 4) draft.push(i);
      rerender();
    });
    pad.append(b);
  });
  return pad;
}

/** @type {() => void} */
let rerender = () => {};

/**
 * @param {HTMLElement} root
 * @param {BoardCtx} ctx
 * @param {CodebreakerView} b
 * @param {CodebreakerView | null} prev the previous view, for the flip
 * @param {() => void} again re-render with the same state (after a tap)
 */
export function renderCodebreaker(root, ctx, b, prev, again) {
  rerender = again;
  const { me, partner } = ctx;
  const key = `${ctx.session.match}:${b.mySecret ? "guess" : "set"}:${b.guesses[me]?.length ?? 0}`;
  if (key !== draftFor) {
    draft = [];
    draftFor = key;
  }
  const mine = b.guesses[me] ?? [];
  const theirs = b.guesses[partner.id] ?? [];
  const panel = h("div", { class: "g-panel cb" });

  // ----- setting your code -----
  if (b.phase === "setting") {
    if (!b.mySecret) {
      panel.append(
        h("h2", { class: "g-panel-title", text: "Set your secret code" }),
        h("p", { class: "g-panel-text", text: `Four symbols, repeats allowed. ${partner.name} will try to crack it.` }),
        slots(padded(draft), { id: "draft" }),
        palette(ctx),
        h("div", { class: "g-actions" }, clearBtn(), submitBtn(ctx, "Set code", "setCodeBtn", () => ctx.move({ kind: "set-code", code: [...draft] }))),
      );
    } else {
      panel.append(
        h("h2", { class: "g-panel-title", text: "Your code is set" }),
        slots(b.mySecret, { id: "myCode" }),
        h("p", { class: "g-panel-text", text: b.codeSet.includes(partner.id) ? "Starting." : `Waiting for ${partner.name} to set theirs.` }),
      );
    }
    root.replaceChildren(panel);
    return;
  }

  // ----- guessing (and the end) -----
  const revealed = b.revealed?.[partner.id] ?? null;
  const hidden = h("div", { class: "cb-target" }, h("p", { class: "g-label", text: `${partner.name}'s code` }), slots(revealed ?? [null, null, null, null], { hidden: !revealed, id: "theirCode", label: revealed ? `${partner.name}'s code: ${codeName(revealed)}` : `${partner.name}'s code, hidden` }));
  panel.append(hidden);
  if (revealed && !prev?.revealed) {
    hidden.querySelectorAll(".cb-slot").forEach((el, i) => flipIn(/** @type {HTMLElement} */ (el), i));
  }

  const list = h("ol", { class: "cb-history", id: "history", "aria-label": "Your guesses" });
  mine.forEach((g, i) => {
    const li = h("li", { class: `cb-guess${g.exact === 4 ? " is-cracked" : ""}` }, h("span", { class: "cb-n", text: String(i + 1) }), slots(g.code, { small: true }), pegs(g));
    list.append(li);
  });
  if (mine.length) panel.append(list);

  const done = b.finished[me];
  if (b.phase === "guessing" && !done) {
    panel.append(
      h("p", { class: "g-label", text: `Guess ${mine.length + 1} of ${b.maxGuesses}` }),
      slots(padded(draft), { id: "draft" }),
      palette(ctx),
      h("div", { class: "g-actions" }, clearBtn(), submitBtn(ctx, "Guess", "guessBtn", () => ctx.move({ kind: "guess", code: [...draft] }))),
    );
    if (!mine.length) panel.append(h("p", { class: "g-hint" }, h("i", { class: "cb-peg is-exact" }), " right symbol, right place   ", h("i", { class: "cb-peg is-near" }), " right symbol, wrong place"));
  } else if (b.phase === "guessing") {
    panel.append(h("p", { class: "g-panel-text", text: b.cracked[me] ? `Cracked in ${mine.length}. ${partner.name} is still guessing.` : `Out of guesses. ${partner.name} is still guessing.` }));
  }

  const best = theirs.reduce((a, g) => Math.max(a, g.exact), 0);
  panel.append(
    h("p", { class: "cb-them", id: "theirProgress", text: b.cracked[partner.id] ? `${partner.name} cracked your code in ${theirs.length}.` : theirs.length ? `${partner.name}: ${theirs.length} ${theirs.length === 1 ? "guess" : "guesses"}, best ${best} exact.` : `${partner.name} hasn't guessed yet.` }),
  );
  if (b.mySecret) panel.append(h("div", { class: "cb-mine" }, h("span", { class: "g-label", text: "Your code" }), slots(b.mySecret, { small: true })));
  root.replaceChildren(panel);
}

function clearBtn() {
  const b = h("button", { type: "button", class: "oc-btn oc-btn-cloud", id: "clearBtn", text: "Undo", disabled: draft.length === 0 });
  b.addEventListener("click", () => {
    draft.pop();
    rerender();
  });
  return b;
}

/**
 * @param {BoardCtx} ctx
 * @param {string} label
 * @param {string} id
 * @param {() => void} go
 */
function submitBtn(ctx, label, id, go) {
  const b = h("button", { type: "button", class: "oc-btn oc-btn-ink", id, text: label, disabled: !ctx.live || draft.length !== 4 });
  b.addEventListener("click", go);
  return b;
}

/**
 * Status under a player's name in the strip.
 * @param {CodebreakerView} b
 * @param {string} id
 */
export function codebreakerStatus(b, id) {
  const n = b.guesses[id]?.length ?? 0;
  if (b.phase === "setting") return b.codeSet.includes(id) ? "Code set" : "Setting a code";
  if (b.cracked[id]) return `Cracked in ${n}`;
  if (b.finished[id]) return "Out of guesses";
  return n === 1 ? "1 guess" : `${n} guesses`;
}
