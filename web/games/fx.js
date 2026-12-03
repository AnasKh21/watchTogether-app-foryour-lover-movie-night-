// @ts-check
// Motion that answers what people do (never a decorative loop): a burst of
// tiny clouds from a pressed button, a lift, clouds drifting away, tiles
// popping into 24, a hidden code flipping over. Reduced motion: short fades.

import { CLOUD_PATH, calm, s } from "./ui.js";

/**
 * A puff of tiny clouds from the middle of an element (≤ 1 s).
 * @param {Element} from
 */
export function burst(from) {
  const r = from.getBoundingClientRect();
  if (calm()) {
    from.animate([{ opacity: 0.55 }, { opacity: 1 }], { duration: 300 });
    return;
  }
  const n = 9;
  for (let i = 0; i < n; i++) {
    const svg = /** @type {SVGSVGElement} */ (s("svg", { viewBox: "0 0 40 30", class: "g-puff", "aria-hidden": "true" }));
    s("path", { d: CLOUD_PATH, fill: "#ffffff", stroke: "#8fbde6", "stroke-width": 1.6 }, svg);
    const size = 16 + ((i * 7) % 14);
    svg.style.width = `${size}px`;
    svg.style.left = `${r.left + r.width / 2 - size / 2}px`;
    svg.style.top = `${r.top + r.height / 2 - size / 2}px`;
    document.body.appendChild(svg);
    const angle = (i / n) * Math.PI * 2 + 0.3;
    const dist = 60 + ((i * 13) % 40);
    svg
      .animate(
        [
          { transform: "translate(0, 0) scale(0.4)", opacity: 1 },
          { transform: `translate(${Math.cos(angle) * dist}px, ${Math.sin(angle) * dist * 0.7 - 24}px) scale(1)`, opacity: 0.95, offset: 0.55 },
          { transform: `translate(${Math.cos(angle) * dist * 1.25}px, ${Math.sin(angle) * dist * 0.8 - 60}px) scale(1.1)`, opacity: 0 },
        ],
        { duration: 950, easing: "cubic-bezier(0.16, 1, 0.3, 1)" },
      )
      .finished.finally(() => svg.remove());
  }
}

/**
 * Lift a seat off and land it again (≤ 1.1 s).
 * @param {Element | null} el
 */
export function lift(el) {
  if (!el) return;
  if (calm()) return void el.animate([{ opacity: 0.4 }, { opacity: 1 }], { duration: 400 });
  el.animate(
    [
      { transform: "translateY(0)" },
      { transform: "translateY(-26px) rotate(-2deg)", offset: 0.4 },
      { transform: "translateY(4px)", offset: 0.78 },
      { transform: "translateY(0)" },
    ],
    { duration: 1050, easing: "cubic-bezier(0.65, 0, 0.35, 1)" },
  );
}

/**
 * Clouds leaving a row: clones float up and away from where they were.
 * @param {{ left: number, top: number, width: number, height: number }[]} rects
 */
export function driftAway(rects) {
  rects.forEach((r, i) => {
    const svg = /** @type {SVGSVGElement} */ (s("svg", { viewBox: "0 0 40 30", class: "g-puff", "aria-hidden": "true" }));
    s("path", { d: CLOUD_PATH, transform: "translate(0 2)", fill: "#a9c7e3" }, svg);
    s("path", { d: CLOUD_PATH, fill: "#eaf4fc", stroke: "#9cbfdf", "stroke-width": 1.2 }, svg);
    svg.style.width = `${r.width}px`;
    svg.style.left = `${r.left}px`;
    svg.style.top = `${r.top}px`;
    document.body.appendChild(svg);
    const frames = calm()
      ? [{ opacity: 1 }, { opacity: 0 }]
      : [
          { transform: "translate(0, 0)", opacity: 1 },
          { transform: `translate(${50 + i * 14}px, ${-70 - i * 10}px) scale(1.25)`, opacity: 0 },
        ];
    svg.animate(frames, { duration: calm() ? 400 : 1100, delay: i * 70, easing: "cubic-bezier(0.16, 1, 0.3, 1)", fill: "backwards" }).finished.finally(() => svg.remove());
  });
}

/**
 * Four tiles collapse into a "24" (a right answer).
 * @param {HTMLElement[]} tiles
 * @param {string} [label] what pops up
 */
export function popInto24(tiles, label = "24") {
  if (tiles.length === 0) return;
  const rects = tiles.map((t) => t.getBoundingClientRect());
  const cx = rects.reduce((a, r) => a + r.left + r.width / 2, 0) / rects.length;
  const cy = rects.reduce((a, r) => a + r.top + r.height / 2, 0) / rects.length;
  const ghosts = rects.map((r, i) => {
    const g = document.createElement("div");
    g.className = "g-tile g-tile-ghost";
    g.textContent = tiles[i]?.textContent ?? "";
    Object.assign(g.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
    document.body.appendChild(g);
    const dx = cx - (r.left + r.width / 2);
    const dy = cy - (r.top + r.height / 2);
    const frames = calm()
      ? [{ opacity: 1 }, { opacity: 0 }]
      : [{ transform: "none", opacity: 1 }, { transform: `translate(${dx}px, ${dy}px) scale(0.35) rotate(${(i - 1.5) * 25}deg)`, opacity: 0 }];
    g.animate(frames, { duration: 520, easing: "cubic-bezier(0.65, 0, 0.35, 1)", fill: "forwards" }).finished.finally(() => g.remove());
    return g;
  });
  const big = document.createElement("div");
  big.className = "g-pop24";
  big.textContent = label;
  big.style.left = `${cx}px`;
  big.style.top = `${cy}px`;
  document.body.appendChild(big);
  const frames = calm()
    ? [{ opacity: 0 }, { opacity: 1, offset: 0.3 }, { opacity: 0 }]
    : [
        { transform: "translate(-50%, -50%) scale(0.2)", opacity: 0 },
        { transform: "translate(-50%, -50%) scale(1.15)", opacity: 1, offset: 0.55 },
        { transform: "translate(-50%, -50%) scale(1)", opacity: 1, offset: 0.8 },
        { transform: "translate(-50%, -62%) scale(0.96)", opacity: 0 },
      ];
  big.animate(frames, { duration: 1150, delay: calm() ? 0 : 380, easing: "cubic-bezier(0.16, 1, 0.3, 1)", fill: "both" }).finished.finally(() => big.remove());
  return ghosts;
}

/**
 * Flip a hidden tile over to show what it hid.
 * @param {HTMLElement} el
 * @param {number} i its place (staggers the flips)
 */
export function flipIn(el, i) {
  const frames = calm()
    ? [{ opacity: 0 }, { opacity: 1 }]
    : [{ transform: "perspective(400px) rotateY(90deg)", opacity: 0.4 }, { transform: "perspective(400px) rotateY(0)", opacity: 1 }];
  el.animate(frames, { duration: 520, delay: i * 140, easing: "cubic-bezier(0.16, 1, 0.3, 1)", fill: "backwards" });
}
