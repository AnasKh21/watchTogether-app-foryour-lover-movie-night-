// Globals the web/lib modules read from classic scripts on the page.
import type Hls from "hls.js";

declare global {
  interface Window {
    /** hls.js, from /vendor/hls.min.js (absent on pages that don't load it) */
    Hls?: typeof Hls;
  }
}

export {};
