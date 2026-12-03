// @ts-check
// Codebreaker's six symbols: each a distinct shape AND colour, with a name for
// screen readers and under each key. Colours stay away from the two person
// colours (amber, rose): colour means a person.

import { s } from "./ui.js";

/** @type {{ name: string, color: string, draw: (g: SVGElement) => void }[]} */
export const SYMBOLS = [
  { name: "Ring", color: "#0d2a48", draw: (g) => void s("circle", { cx: 12, cy: 12, r: 7.4, fill: "none", stroke: "currentColor", "stroke-width": 3.6 }, g) },
  { name: "Drop", color: "#2563c9", draw: (g) => void s("path", { d: "M12 2.5 C 12 2.5, 4.8 10.6, 4.8 15 A 7.2 7.2 0 0 0 19.2 15 C 19.2 10.6, 12 2.5, 12 2.5 Z", fill: "currentColor" }, g) },
  { name: "Kite", color: "#2e7d3a", draw: (g) => void s("path", { d: "M12 2 L 20.5 11 L 12 22 L 3.5 11 Z", fill: "currentColor" }, g) },
  { name: "Moon", color: "#5a43c4", draw: (g) => void s("path", { d: "M15 2.8 A 9.6 9.6 0 1 0 21.2 17.4 A 7.6 7.6 0 1 1 15 2.8 Z", fill: "currentColor" }, g) },
  {
    name: "Star",
    color: "#9c2a74",
    draw: (g) => {
      const pts = [];
      for (let i = 0; i < 10; i++) {
        const r = i % 2 ? 4.3 : 10;
        const a = (Math.PI / 5) * i - Math.PI / 2;
        pts.push(`${(12 + r * Math.cos(a)).toFixed(2)},${(12.6 + r * Math.sin(a)).toFixed(2)}`);
      }
      s("polygon", { points: pts.join(" "), fill: "currentColor", "stroke-linejoin": "round" }, g);
    },
  },
  { name: "Bolt", color: "#0b7480", draw: (g) => void s("path", { d: "M13.8 1.8 L 4.6 13.6 H 11 L 9.6 22.2 L 19.4 9.6 H 13 Z", fill: "currentColor" }, g) },
];

/**
 * The symbol as an inline SVG.
 * @param {number} i 0..5
 * @param {number} [size]
 * @returns {SVGSVGElement}
 */
export function symbolSvg(i, size = 28) {
  const sym = SYMBOLS[i] ?? SYMBOLS[0];
  const svg = /** @type {SVGSVGElement} */ (s("svg", { viewBox: "0 0 24 24", width: size, height: size, "aria-hidden": "true", focusable: "false", class: "g-sym" }));
  svg.style.color = sym?.color ?? "#000";
  sym?.draw(svg);
  return svg;
}

/** "Ring, Drop, Drop, Star" */
export const codeName = (/** @type {number[]} */ code) => code.map((i) => SYMBOLS[i]?.name ?? "?").join(", ");
