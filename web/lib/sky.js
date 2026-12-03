// @ts-check
// The sky every page stands on: the gradient comes from <body data-sky>, the
// clouds from here. Clouds are SVG shapes pushed through a turbulence +
// displacement filter (soft, irregular edges and a shaded flat base, like
// real cumulus), in two layers that drift across at different speeds.
// Reduced motion: the clouds stay where they are (web/app.css).

const NS = "http://www.w3.org/2000/svg";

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

/** The filters, once per page. */
function filters() {
  const svg = el("svg", { width: 0, height: 0, "aria-hidden": "true", focusable: "false" });
  svg.style.position = "absolute";
  const defs = el("defs", {}, svg);
  /**
   * @param {string} id
   * @param {number} freq
   * @param {number} octaves
   * @param {number} blur
   * @param {number} scale
   * @param {number} seed
   */
  const make = (id, freq, octaves, blur, scale, seed) => {
    const f = el("filter", { id, x: "-40%", y: "-60%", width: "180%", height: "220%", "color-interpolation-filters": "sRGB" }, defs);
    el("feTurbulence", { type: "fractalNoise", baseFrequency: freq, numOctaves: octaves, seed, result: "noise" }, f);
    el("feGaussianBlur", { in: "SourceGraphic", stdDeviation: blur, result: "soft" }, f);
    el("feDisplacementMap", { in: "soft", in2: "noise", scale, xChannelSelector: "R", yChannelSelector: "G" }, f);
  };
  // the wispy outer edge, the shaded underside, the bright sunlit body
  make("oc-cloud-edge", 0.012, 5, 14, 120, 3);
  make("oc-cloud-shade", 0.014, 4, 10, 70, 8);
  make("oc-cloud-body", 0.016, 4, 7, 55, 5);
  document.body.prepend(svg);
}

/**
 * One cloud: a 600 × 300 drawing, scaled by its container.
 * @param {number} variant 0..3: different silhouettes
 * @returns {SVGSVGElement}
 */
export function cloudShape(variant) {
  const svg = /** @type {SVGSVGElement} */ (el("svg", { viewBox: "0 0 600 300", class: "oc-cloud-shape", "aria-hidden": "true", focusable: "false" }));
  /** @type {[number, number, number, number][][]} cx, cy, rx, ry of the puffs */
  const PUFFS = [
    [[190, 175, 120, 62], [300, 140, 125, 92], [410, 172, 115, 64], [270, 200, 190, 46]],
    [[170, 185, 95, 50], [260, 150, 105, 80], [370, 135, 120, 95], [460, 185, 90, 48], [320, 205, 200, 40]],
    [[220, 165, 150, 70], [360, 150, 120, 80], [300, 200, 220, 42]],
    [[150, 190, 80, 40], [240, 165, 95, 65], [330, 125, 95, 90], [420, 160, 100, 70], [500, 195, 70, 34], [320, 210, 210, 36]],
  ];
  const puffs = PUFFS[variant % PUFFS.length] ?? PUFFS[0] ?? [];
  const edge = el("g", { filter: "url(#oc-cloud-edge)", fill: "#ffffff", opacity: 0.75 }, svg);
  const shade = el("g", { filter: "url(#oc-cloud-shade)", fill: "#bcd5ec" }, svg);
  const body = el("g", { filter: "url(#oc-cloud-body)", fill: "#ffffff" }, svg);
  for (const [cx, cy, rx, ry] of puffs) {
    el("ellipse", { cx, cy: cy - 6, rx: rx * 1.05, ry: ry * 1.05 }, edge);
    el("ellipse", { cx: cx + 8, cy: cy + 14, rx: rx * 0.96, ry: ry * 0.8 }, shade);
    el("ellipse", { cx: cx - 6, cy: cy - 12, rx: rx * 0.86, ry: ry * 0.82 }, body);
  }
  return svg;
}

/**
 * @typedef {object} SkyOptions
 * @property {"day" | "golden" | "dusk" | "night" | "dawn"} [time]
 * @property {number} [far] clouds in the far layer
 * @property {number} [near] clouds in the near layer
 * @property {boolean} [veil] one slow cloud that drifts IN FRONT of the page's title (not its buttons)
 */

/**
 * Put the sky behind the page: the filters and two drifting cloud layers.
 * @param {SkyOptions} [opts]
 */
export function mountSky(opts = {}) {
  setSky(opts.time ?? "day");
  filters();
  const sky = document.createElement("div");
  sky.className = "oc-sky";
  sky.setAttribute("aria-hidden", "true");
  /**
   * @param {string} name
   * @param {number} count
   * @param {number} seconds one crossing
   * @param {[number, number]} widthVw
   * @param {[number, number]} topVh
   */
  const layer = (name, count, seconds, widthVw, topVh) => {
    const l = document.createElement("div");
    l.className = `oc-sky-layer oc-sky-${name}`;
    for (let i = 0; i < count; i++) {
      const c = document.createElement("div");
      c.className = "oc-cloud";
      const t = (i + 0.5) / count;
      const w = widthVw[0] + ((i * 37) % 100) / 100 * (widthVw[1] - widthVw[0]);
      c.style.width = `max(${w}vw, ${Math.round(w * 4.2)}px)`;
      c.style.top = `${topVh[0] + ((i * 53) % 100) / 100 * (topVh[1] - topVh[0])}vh`;
      // spread along the crossing: a negative delay starts each one part-way
      c.style.animationDuration = `${seconds}s`;
      c.style.animationDelay = `${-seconds * t}s`;
      c.style.setProperty("--rest", String(1 - t)); // where it rests under reduced motion
      c.appendChild(cloudShape(i + (name === "near" ? 2 : 0)));
      l.appendChild(c);
    }
    sky.appendChild(l);
  };
  layer("far", opts.far ?? 4, 220, [34, 52], [4, 58]);
  layer("near", opts.near ?? 3, 140, [58, 84], [10, 74]);
  document.body.prepend(sky);
  if (opts.veil) {
    const veil = document.createElement("div");
    veil.className = "oc-sky-veil";
    veil.setAttribute("aria-hidden", "true");
    const c = document.createElement("div");
    c.className = "oc-cloud";
    c.style.width = "max(70vw, 300px)";
    c.style.top = "9vh";
    c.style.animationDuration = "260s";
    c.style.animationDelay = "-190s";
    c.style.setProperty("--rest", "0.15");
    c.appendChild(cloudShape(1));
    veil.appendChild(c);
    document.body.appendChild(veil);
  }
  return sky;
}

/**
 * The time of day (the gradient changes over 2.4 s, see web/app.css).
 * @param {"day" | "golden" | "dusk" | "night" | "dawn"} time
 */
export function setSky(time) {
  document.body.dataset.sky = time;
}
