// @ts-check
// Last cloud on the phone: tap a cloud to take it and every cloud to its
// right in that row, then Take. Whoever takes the last cloud loses.

import { driftAway } from "./fx.js";
import { cloudIcon, h } from "./ui.js";

/** @typedef {import("./ui.js").BoardCtx} BoardCtx */
/** @typedef {import("../../shared/games-protocol").LastCloudView} LastCloudView */

/** @type {{ row: number, from: number } | null} */
let pick = null;
let pickFor = "";
/** @type {() => void} */
let rerender = () => {};

/**
 * @param {HTMLElement} root
 * @param {BoardCtx} ctx
 * @param {LastCloudView} b
 * @param {LastCloudView | null} prev
 * @param {() => void} again
 */
export function renderLastCloud(root, ctx, b, prev, again) {
  rerender = again;
  const key = `${ctx.session.match}:${b.moves.length}`;
  if (key !== pickFor) {
    pick = null;
    pickFor = key;
  }
  const { me, partner, live } = ctx;
  const myTurn = b.turn === me && ctx.session.phase === "playing";

  // clouds that just left: remember where they were before redrawing
  /** @type {{ left: number, top: number, width: number, height: number }[]} */
  let leaving = [];
  if (prev && prev.moves.length < b.moves.length) {
    const m = b.moves.at(-1);
    if (m) {
      const row = root.querySelector(`[data-row="${m.row}"]`);
      const tokens = row ? [...row.querySelectorAll("[data-cloud]")] : [];
      leaving = tokens.slice(tokens.length - m.count).map((t) => (t.querySelector("svg") ?? t).getBoundingClientRect());
    }
  }

  const panel = h("div", { class: "g-panel lc" });
  panel.append(
    h("p", { class: `lc-turn${myTurn ? " is-mine" : ""}`, id: "turn", role: "status", text: ctx.session.phase !== "playing" ? "" : myTurn ? "Your turn" : `${partner.name}'s turn` }),
    h("p", { class: "g-panel-text", text: "Take any number of clouds from one row. Whoever takes the last cloud loses." }),
  );

  const rows = h("div", { class: "lc-rows" });
  b.rows.forEach((left, r) => {
    const row = h("div", { class: "lc-row", "data-row": r, role: "group", "aria-label": `Row ${r + 1}, ${left} ${left === 1 ? "cloud" : "clouds"}` });
    for (let i = 0; i < left; i++) {
      const chosen = pick !== null && pick.row === r && i >= pick.from;
      const t = h("button", { type: "button", class: `lc-cloud${chosen ? " is-picked" : ""}`, "data-cloud": i, "aria-pressed": chosen ? "true" : "false", "aria-label": `Row ${r + 1}: take from cloud ${i + 1} (${left - i})`, disabled: !live || !myTurn }, cloudIcon());
      t.addEventListener("click", () => {
        pick = pick && pick.row === r && pick.from === i ? null : { row: r, from: i };
        rerender();
      });
      row.append(t);
    }
    if (left === 0) row.append(h("span", { class: "lc-empty", text: "empty" }));
    rows.append(row);
  });
  panel.append(rows);

  const last = b.moves.at(-1);
  if (last) {
    const who = last.by === me ? "You" : partner.name;
    panel.append(h("p", { class: "lc-last", id: "lastMove", text: `${who} took ${last.count} from row ${last.row + 1}.` }));
  }

  const count = pick ? (b.rows[pick.row] ?? 0) - pick.from : 0;
  const take = h("button", { type: "button", class: "oc-btn oc-btn-ink oc-btn-block", id: "takeBtn", disabled: !live || !myTurn || count === 0, text: count ? `Take ${count} ${count === 1 ? "cloud" : "clouds"}` : myTurn ? "Tap the clouds to take" : `Waiting for ${partner.name}` });
  take.addEventListener("click", () => {
    if (!pick) return;
    ctx.move({ kind: "take", row: pick.row, count });
  });
  panel.append(h("div", { class: "g-actions is-single" }, take));
  root.replaceChildren(panel);
  if (leaving.length) driftAway(leaving);
}

/**
 * @param {LastCloudView} b
 * @param {string} id
 */
export function lastCloudStatus(b, id) {
  return b.turn === id ? "Thinking" : "Waiting";
}
