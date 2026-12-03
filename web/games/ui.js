// @ts-check
// Small DOM helpers for the games page (no HTML strings anywhere: text goes in
// through textContent, so names can never become markup).

/** @typedef {import("../../shared/games-protocol").GamesState} GamesState */
/** @typedef {import("../../shared/games-protocol").GamesSessionView} GamesSessionView */
/** @typedef {import("../../shared/games-protocol").GamesPerson} GamesPerson */
/** @typedef {import("../../shared/games-protocol").GamesMove} GamesMove */

/**
 * What every board renderer gets.
 * @typedef {object} BoardCtx
 * @property {string} me
 * @property {GamesPerson} you
 * @property {GamesPerson} partner
 * @property {GamesSessionView} session
 * @property {(move: GamesMove) => void} move
 * @property {(text: string) => void} note
 * @property {boolean} live the countdown is over: moves count
 */

/**
 * @template {keyof HTMLElementTagNameMap} K
 * @param {K} tag
 * @param {Record<string, string | number | boolean | undefined | null>} [attrs] "class", "text", data-*, aria-*, and properties like "disabled"
 * @param {(Node | string | null | undefined | false)[]} children
 * @returns {HTMLElementTagNameMap[K]}
 */
export function h(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") node.className = String(v);
    else if (k === "text") node.textContent = String(v);
    else if (k === "disabled" || k === "hidden") /** @type {any} */ (node)[k] = Boolean(v);
    else node.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of children) if (c) node.append(c);
  return node;
}

const NS = "http://www.w3.org/2000/svg";
/**
 * @param {string} tag
 * @param {Record<string, string | number>} attrs
 * @param {Element} [parent]
 * @returns {SVGElement}
 */
export function s(tag, attrs, parent) {
  const node = /** @type {SVGElement} */ (document.createElementNS(NS, tag));
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  if (parent) parent.appendChild(node);
  return node;
}

/** A crisp little cloud (not filtered): tokens, bursts. */
export const CLOUD_PATH =
  "M9 26 C 3.5 26, 1 22.5, 1 19.5 C 1 15.5, 4.5 13, 8 13.5 C 8.5 8, 13 4, 18.5 4 C 23.5 4, 27.5 7.5, 28.5 12 C 29.5 11.5, 30.5 11.3, 31.5 11.3 C 36 11.3, 39 14.8, 39 18.8 C 39 22.8, 36 26, 31.5 26 Z";

/**
 * @param {string} [cls]
 * @returns {SVGSVGElement}
 */
export function cloudIcon(cls = "") {
  const svg = /** @type {SVGSVGElement} */ (s("svg", { viewBox: "0 0 40 30", class: `g-cloud-icon ${cls}`, "aria-hidden": "true", focusable: "false" }));
  s("path", { d: CLOUD_PATH, class: "g-cloud-under", transform: "translate(0 2)" }, svg);
  s("path", { d: CLOUD_PATH, class: "g-cloud-top" }, svg);
  return svg;
}

/** prefers-reduced-motion */
export const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * A name in its person's colour (on cloud surfaces only).
 * @param {GamesPerson} p
 */
export const nameTag = (p) => h("span", { class: `g-name g-name-${p.role}`, text: p.name });
