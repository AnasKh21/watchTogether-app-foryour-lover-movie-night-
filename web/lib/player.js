// @ts-check
// Loading a film into the one <video>: native HLS on iPhone/Safari, hls.js
// elsewhere. Chrome/Edge on the PC claim "maybe" for HLS but fail (error 4),
// so any non-Apple browser with MediaSource uses hls.js. Safari keeps its own
// player. hls.js comes from /vendor/hls.min.js as a classic script (window.Hls).

/** True on Safari / iOS (Apple's vendor string). */
export const isApple = /^Apple/.test(navigator.vendor || "");

/**
 * @param {string} url
 * @returns {boolean} whether this url plays through hls.js on this browser
 */
export function usesHlsJs(url) {
  const Hls = window.Hls;
  return /\.m3u8($|\?)/.test(url) && !isApple && !!Hls && Hls.isSupported();
}

/**
 * @param {HTMLVideoElement} video
 */
export function createPlayer(video) {
  /** @type {import("hls.js").default | null} */
  let hls = null;

  /**
   * Load `url` into the video. Resolves on loadedmetadata, rejects on a video
   * error, a fatal hls.js error or after timeoutMs.
   * @param {string} url
   * @param {number} [timeoutMs]
   * @returns {Promise<void>}
   */
  function load(url, timeoutMs = 20000) {
    return new Promise((resolve, reject) => {
      if (hls) { hls.destroy(); hls = null; }
      const ok = () => done();
      const bad = () => done(new Error(`video error ${video.error ? video.error.code : "?"}`));
      const t = setTimeout(() => done(new Error("timed out")), timeoutMs);
      /** @param {Error} [err] */
      function done(err) {
        clearTimeout(t);
        video.removeEventListener("loadedmetadata", ok);
        video.removeEventListener("error", bad);
        if (err) reject(err); else resolve();
      }
      video.addEventListener("loadedmetadata", ok);
      video.addEventListener("error", bad);
      const Hls = window.Hls;
      if (Hls && usesHlsJs(url)) {
        const h = new Hls({ enableWorker: true });
        hls = h;
        h.on(Hls.Events.ERROR, (_e, d) => { if (d.fatal) done(new Error(`hls.js ${d.type}/${d.details}`)); });
        h.loadSource(url);
        h.attachMedia(video);
      } else {
        video.removeAttribute("src");
        video.src = url;
        video.load();
      }
    });
  }

  return { load };
}
