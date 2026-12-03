// @ts-check
// The laptop's clock, seen from this phone: serverTime ≈ Date.now() + offsetMs.
//
// One algorithm only (v1 spec, Step 1): on every socket open, send 5 pings
// 300 ms apart and keep the sample with the best (smallest) round trip; its
// offset is serverTime − (clientSentAt + rtt / 2). While the 5 answers come
// in, the best sample so far is used, so the result after the 5th pong is the
// best of 5. Each round starts fresh, so a reconnect over a slower network
// is measured again instead of being ignored next to an older, faster sample.

/** @typedef {import("../../shared/protocol").ClientMessage} ClientMessage */
/** @typedef {Extract<import("../../shared/protocol").ServerMessage, { type: "pong" }>} Pong */

export const CLOCK_PINGS = 5;
export const CLOCK_PING_GAP_MS = 300;

/**
 * @typedef {object} ClockMeasurement
 * @property {number} bestRttMs
 * @property {number} offsetMs rounded
 * @property {number[]} rtts every sample's round trip, in arrival order
 */

/**
 * The best-RTT sample of a round: offset of the smallest round trip.
 * @param {{ rtt: number, offset: number }[]} samples non-empty
 */
export function bestSample(samples) {
  return samples.reduce((a, b) => (a.rtt <= b.rtt ? a : b));
}

/**
 * @param {object} opts
 * @param {(msg: ClientMessage) => boolean} opts.send true when the ping went out
 * @param {(m: ClockMeasurement) => void} [opts.onMeasured] after the 5th pong of a round
 */
export function createClock(opts) {
  let offsetMs = 0;
  /** @type {{ rtt: number, offset: number }[]} */
  let samples = [];
  /** @type {ReturnType<typeof setInterval> | undefined} */
  let pingTimer;

  /** Start a round: 5 pings, one every CLOCK_PING_GAP_MS (skipped while the socket is down). */
  function measure() {
    samples = [];
    let n = 0;
    clearInterval(pingTimer);
    pingTimer = setInterval(() => {
      if (!opts.send({ type: "ping", clientSentAt: Date.now() })) return;
      if (++n >= CLOCK_PINGS) clearInterval(pingTimer);
    }, CLOCK_PING_GAP_MS);
  }

  /** The socket closed: stop pinging until the next measure(). */
  function stop() {
    clearInterval(pingTimer);
  }

  /** @param {Pong} msg */
  function onPong({ clientSentAt, serverTime }) {
    if (samples.length >= CLOCK_PINGS) return;
    const rtt = Date.now() - clientSentAt;
    samples.push({ rtt, offset: serverTime - (clientSentAt + rtt / 2) });
    const best = bestSample(samples);
    offsetMs = best.offset;
    if (samples.length === CLOCK_PINGS && opts.onMeasured) {
      opts.onMeasured({ bestRttMs: best.rtt, offsetMs: Math.round(best.offset), rtts: samples.map((s) => s.rtt) });
    }
  }

  return {
    measure,
    stop,
    onPong,
    /** The laptop's time now, in ms. */
    now: () => Date.now() + offsetMs,
    offsetMs: () => offsetMs,
  };
}

/** @typedef {ReturnType<typeof createClock>} Clock */
