// @ts-check
// Avatars: a small editorial portrait (head and shoulders on a coloured disc)
// drawn as SVG from a handful of parameters, crisp from 32 to 160 px.
// Flat shapes with one layer of shading; an idle blink and a tiny float that
// stop under reduced motion (the CSS in web/app.css owns the motion).
//
// The parameters live in web/lib/avatars.js, one object per person.

const NS = "http://www.w3.org/2000/svg";

/**
 * @typedef {object} AvatarParams
 * @property {string} skin
 * @property {string} skinShade the same skin in shadow
 * @property {{ style: "crop" | "waves" | "bun" | "curls", color: string }} hair
 * @property {{ shape: "almond" | "round", color: string }} eyes
 * @property {"straight" | "soft" | "arched"} brows
 * @property {string} lips
 * @property {"none" | "stubble" | "short"} beard
 * @property {{ color: string, collar: "crew" | "v" | "open" }} outfit
 * @property {"none" | "glasses" | "earrings" | "cap"} accessory the one accessory slot
 * @property {string} accent the person's colour (ring, earrings, cap)
 * @property {string} backdrop the disc behind them
 */

/**
 * @typedef {object} AvatarOptions
 * @property {number} [size] px, default 64
 * @property {string} [label] accessible name; omit for a decorative avatar
 * @property {boolean} [idle] blink and float (default true)
 * @property {boolean} [ring] a ring in the accent colour (default true)
 */

let uid = 0;

/**
 * @param {string} tag
 * @param {Record<string, string | number>} attrs
 * @param {Element} [parent]
 * @returns {SVGElement}
 */
function el(tag, attrs, parent) {
  const node = /** @type {SVGElement} */ (document.createElementNS(NS, tag));
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  if (parent) parent.appendChild(node);
  return node;
}

// ---------- hair ----------
/** @type {Record<AvatarParams["hair"]["style"], { back?: string[], front: string, sheen?: string }>} */
const HAIR = {
  crop: {
    front:
      "M37.5 57 C 35 39, 45 27.5, 60 27.5 C 75 27.5, 85.5 38.5, 82.5 57 C 81 49, 79 45, 75.5 42.5 C 69 40.5, 62 40, 54.5 41 C 46.5 42, 41 47, 37.5 57 Z",
    sheen: "M48 33 C 54 30, 64 30, 71 33.5",
  },
  waves: {
    back: [
      "M36 48 C 29 68, 25 90, 30 108 C 40 115, 51 106, 48 93 L 72 93 C 69 106, 80 115, 90 108 C 95 90, 91 68, 84 48 C 82 33, 72 25, 60 25 C 48 25, 38 33, 36 48 Z",
    ],
    front:
      "M37 62 C 33 39, 45 25.5, 61 25.5 C 77.5 25.5, 87 38, 84 60 C 82.5 49.5, 78 42.5, 71 38.5 C 63 43.5, 51 45.5, 43.5 50.5 C 40.5 53.5, 38.5 57.5, 37 62 Z",
    sheen: "M50 31 C 57 28.5, 67 29, 74 33",
  },
  bun: {
    back: ["M49 23 C 49 15, 71 15, 71 23 C 71 31, 49 31, 49 23 Z"],
    front:
      "M37.5 58 C 35.5 38.5, 46 28, 60 28 C 74 28, 84.5 38.5, 82.5 58 C 80 46.5, 72 38.5, 60 37.5 C 48 38.5, 40 46.5, 37.5 58 Z",
    sheen: "M50 32.5 C 56 30.5, 64 30.5, 70 32.5",
  },
  curls: {
    back: [
      "M34 58 C 26 54, 26 42, 33 38 C 30 28, 40 20, 48 23 C 52 15, 68 15, 72 23 C 80 20, 90 28, 87 38 C 94 42, 94 54, 86 58 C 88 66, 82 72, 78 70 L 42 70 C 38 72, 32 66, 34 58 Z",
    ],
    front:
      "M38 55 C 36 47, 39 41, 44 39 C 45 34, 51 31, 55 34 C 58 30, 64 30, 66 34 C 71 31, 77 35, 76 40 C 81 42, 84 48, 82 55 C 79 47, 72 43, 60 43 C 48 43, 41 47, 38 55 Z",
  },
};

const BROWS = {
  straight: ["M46.5 50.3 C 49.5 48.9, 53.5 48.9, 56.5 49.8", "M63.5 49.8 C 66.5 48.9, 70.5 48.9, 73.5 50.3"],
  soft: ["M46.5 50.5 C 49 48.3, 53.5 48, 56.5 49.6", "M63.5 49.6 C 66.5 48, 71 48.3, 73.5 50.5"],
  arched: ["M46.5 51 C 48.5 47.4, 53.5 46.9, 56.5 49.4", "M63.5 49.4 C 66.5 46.9, 71.5 47.4, 73.5 51"],
};

/**
 * Draw an avatar.
 * @param {AvatarParams} p
 * @param {AvatarOptions} [opts]
 * @returns {SVGSVGElement}
 */
export function createAvatar(p, opts = {}) {
  const size = opts.size ?? 64;
  const id = `oc-av-${++uid}`;
  const svg = /** @type {SVGSVGElement} */ (el("svg", { viewBox: "0 0 120 120", width: size, height: size, class: "oc-avatar" }));
  if (opts.idle !== false) svg.classList.add("is-idle");
  svg.style.setProperty("--blink-delay", `${(uid * 1.7) % 5}s`);
  if (opts.label) {
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", opts.label);
  } else {
    svg.setAttribute("aria-hidden", "true");
  }

  const defs = el("defs", {}, svg);
  const clip = el("clipPath", { id: `${id}-clip` }, defs);
  el("circle", { cx: 60, cy: 60, r: 60 }, clip);
  const faceClip = el("clipPath", { id: `${id}-face` }, defs);
  const FACE = "M60 30 C 73 30, 82 40, 82 54 C 82 68, 74.5 79.5, 60 82 C 45.5 79.5, 38 68, 38 54 C 38 40, 47 30, 60 30 Z";
  el("path", { d: FACE }, faceClip);

  el("circle", { cx: 60, cy: 60, r: 60, fill: p.backdrop }, svg);
  const all = el("g", { "clip-path": `url(#${id}-clip)` }, svg);
  const body = el("g", { class: "oc-avatar-body" }, all);

  // hair behind the head
  const hair = HAIR[p.hair.style] ?? HAIR.crop;
  for (const d of hair.back ?? []) el("path", { d, fill: p.hair.color }, body);

  // shoulders and outfit
  el("path", { d: "M8 124 C 12 101, 34 90.5, 60 90.5 C 86 90.5, 108 101, 112 124 Z", fill: p.outfit.color }, body);
  el("path", { d: "M86 93.5 C 100 99, 108 108, 112 124 L 93 124 C 93 111, 91 101, 86 93.5 Z", fill: "#000", opacity: 0.16 }, body);
  // neck
  el("path", { d: "M50.5 71 L 50.5 91 C 54 95.5, 66 95.5, 69.5 91 L 69.5 71 Z", fill: p.skin }, body);
  el("path", { d: "M50.5 76 C 55 84.5, 65 84.5, 69.5 76 L 69.5 71 L 50.5 71 Z", fill: p.skinShade }, body);
  if (p.outfit.collar === "v" || p.outfit.collar === "open") {
    el("path", { d: "M49 90.6 L 60 106 L 71 90.6 Z", fill: p.skin }, body);
    el("path", { d: "M56 99 L 60 106 L 64 99 C 62 100, 58 100, 56 99 Z", fill: p.skinShade, opacity: 0.6 }, body);
    if (p.outfit.collar === "open") {
      el("path", { d: "M48 91 L 57 104 L 52 108 Z M72 91 L 63 104 L 68 108 Z", fill: "#fff", opacity: 0.85 }, body);
    }
  } else {
    el("path", { d: "M49.5 90.6 C 52 96.5, 68 96.5, 70.5 90.6 C 66 93, 54 93, 49.5 90.6 Z", fill: p.skin }, body);
    el("path", { d: "M48 90.4 C 51 98.5, 69 98.5, 72 90.4", fill: "none", stroke: "#000", "stroke-opacity": 0.18, "stroke-width": 1.4 }, body);
  }

  // ears, head, shading
  el("ellipse", { cx: 38.6, cy: 58, rx: 4, ry: 6, fill: p.skin }, body);
  el("ellipse", { cx: 81.4, cy: 58, rx: 4, ry: 6, fill: p.skinShade }, body);
  el("path", { d: FACE, fill: p.skin }, body);
  const shade = el("g", { "clip-path": `url(#${id}-face)` }, body);
  el("path", { d: "M71 31 C 80 39, 83.5 49, 83 57 C 82.5 69, 76 78.5, 63.5 82.5 C 72.5 73, 77.5 58, 71 31 Z", fill: p.skinShade, opacity: 0.55 }, shade);
  el("path", { d: "M44 75 C 50 81, 70 81, 76 75 L 80 84 L 40 84 Z", fill: p.skinShade, opacity: 0.35 }, shade);

  // beard
  if (p.beard !== "none") {
    const heavy = p.beard === "short";
    el("path", {
      d: "M39.5 58 C 41 73.5, 49.5 82.5, 60 82.5 C 70.5 82.5, 79 73.5, 80.5 58 C 78.5 66, 74 70.5, 68 70.5 C 64 68.8, 56 68.8, 52 70.5 C 46 70.5, 41.5 66, 39.5 58 Z",
      fill: p.hair.color,
      opacity: heavy ? 0.88 : 0.3,
    }, shade);
    if (heavy) el("path", { d: "M52.5 69.4 C 56 66.6, 64 66.6, 67.5 69.4 C 64 70.4, 56 70.4, 52.5 69.4 Z", fill: p.hair.color }, body);
  }

  // cheeks: a breath of the person's colour
  el("ellipse", { cx: 47.5, cy: 65, rx: 4.6, ry: 2.6, fill: p.accent, opacity: 0.16 }, body);
  el("ellipse", { cx: 72.5, cy: 65, rx: 4.6, ry: 2.6, fill: p.accent, opacity: 0.12 }, body);

  // eyes (the group blinks)
  const eyes = el("g", { class: "oc-avatar-eyes" }, body);
  for (const x of [52, 68]) {
    if (p.eyes.shape === "round") el("circle", { cx: x, cy: 56, r: 2.2, fill: p.eyes.color }, eyes);
    else el("path", { d: `M${x - 4} 56 C ${x - 2} 53.8, ${x + 2} 53.8, ${x + 4} 56 C ${x + 2} 57.6, ${x - 2} 57.6, ${x - 4} 56 Z`, fill: p.eyes.color }, eyes);
    el("circle", { cx: x + 1, cy: 55.3, r: 0.7, fill: "#fff", opacity: 0.9 }, eyes);
    el("path", { d: `M${x - 4.6} 55.2 C ${x - 2} 52.6, ${x + 2} 52.6, ${x + 4.6} 55.2`, fill: "none", stroke: p.eyes.color, "stroke-width": 1, "stroke-linecap": "round", opacity: 0.8 }, eyes);
  }
  for (const d of BROWS[p.brows] ?? BROWS.straight) {
    el("path", { d, fill: "none", stroke: p.hair.color, "stroke-width": 2.3, "stroke-linecap": "round" }, body);
  }

  // nose and mouth
  el("path", { d: "M60.5 57 C 59.4 61, 58 63.8, 60.8 65.4", fill: "none", stroke: p.skinShade, "stroke-width": 1.6, "stroke-linecap": "round" }, body);
  el("path", { d: "M54 71.2 C 57 72.6, 63 72.6, 66 71.2 C 63 75, 57 75, 54 71.2 Z", fill: p.lips }, body);
  el("path", { d: "M54 71.2 C 56.5 70.2, 58.5 70.6, 60 71.2 C 61.5 70.6, 63.5 70.2, 66 71.2", fill: "none", stroke: p.lips, "stroke-width": 1.1, "stroke-linecap": "round" }, body);

  // hair in front
  el("path", { d: hair.front, fill: p.hair.color }, body);
  if (hair.sheen) el("path", { d: hair.sheen, fill: "none", stroke: "#fff", "stroke-opacity": 0.2, "stroke-width": 2, "stroke-linecap": "round" }, body);

  // the accessory slot
  if (p.accessory === "glasses") {
    const g = el("g", { fill: "#fff", "fill-opacity": 0.1, stroke: "#141414", "stroke-width": 1.7 }, body);
    el("rect", { x: 44.5, y: 51.5, width: 13, height: 9.5, rx: 3.5 }, g);
    el("rect", { x: 62.5, y: 51.5, width: 13, height: 9.5, rx: 3.5 }, g);
    el("path", { d: "M57.5 55 C 59 53.8, 61 53.8, 62.5 55", fill: "none" }, g);
  } else if (p.accessory === "earrings") {
    el("circle", { cx: 38.4, cy: 65.5, r: 2, fill: "#e9b949" }, body);
    el("path", { d: "M38.4 67.5 L 36.6 73 L 40.2 73 Z", fill: "#e9b949" }, body);
    el("circle", { cx: 81.6, cy: 65.5, r: 1.6, fill: "#c99a33" }, body);
  } else if (p.accessory === "cap") {
    el("path", { d: "M36.5 50 C 36 33, 47 25, 60 25 C 73 25, 84 33, 83.5 50 C 75 45.5, 45 45.5, 36.5 50 Z", fill: p.accent }, body);
    el("path", { d: "M36.5 50 C 45 45.5, 75 45.5, 83.5 50 C 88 50.5, 95 52.5, 97 55 C 86 52, 72 49.5, 60 49.5 C 50 49.5, 42 50.5, 36.5 50 Z", fill: "#000", opacity: 0.25 }, body);
  }

  if (opts.ring !== false) {
    el("circle", { cx: 60, cy: 60, r: 57.5, fill: "none", stroke: p.accent, "stroke-width": 5 }, svg);
  }
  return svg;
}
