// @ts-check
// The one WebSocket to the laptop (/ws), with reconnect. Every page that talks
// to the room or the evening uses this; the server checks the ticket cookie.
//
// Messages are JSON both ways, typed by shared/protocol.ts.

/** @typedef {import("../../shared/protocol").ClientMessage} ClientMessage */
/** @typedef {import("../../shared/protocol").ServerMessage} ServerMessage */

/** Wait before reconnecting after the socket closes. */
export const RECONNECT_MS = 1500;

/**
 * @typedef {object} SocketOptions
 * @property {() => void} [onOpen]
 * @property {() => void} [onClose]
 * @property {(msg: ServerMessage) => void} [onMessage]
 * @property {() => boolean} [shouldReconnect] asked on close; reconnects unless it says false
 */

/**
 * The socket. connect() opens it and keeps it open: on close it tries again
 * after RECONNECT_MS (unless shouldReconnect says no).
 * @param {SocketOptions} opts
 */
export function createSocket(opts) {
  /** @type {WebSocket | null} */
  let ws = null;
  /** @type {(() => void)[]} */
  let openWaiters = [];

  function connect() {
    const proto = location.protocol === "https:" ? "wss" : "ws";
    const sock = new WebSocket(`${proto}://${location.host}/ws`);
    ws = sock;
    sock.onopen = () => {
      if (opts.onOpen) opts.onOpen();
      openWaiters.forEach((r) => r());
      openWaiters = [];
    };
    sock.onmessage = (ev) => {
      if (opts.onMessage) opts.onMessage(/** @type {ServerMessage} */ (JSON.parse(String(ev.data))));
    };
    sock.onclose = () => {
      if (opts.onClose) opts.onClose();
      if (!opts.shouldReconnect || opts.shouldReconnect()) setTimeout(connect, RECONNECT_MS);
    };
  }

  const isOpen = () => !!ws && ws.readyState === WebSocket.OPEN;

  /**
   * Send now if the socket is open; otherwise drop it.
   * @param {ClientMessage} msg
   * @returns {boolean} whether it was sent
   */
  function send(msg) {
    if (!ws || !isOpen()) return false;
    ws.send(JSON.stringify(msg));
    return true;
  }

  /**
   * Resolves true once the socket is open, false after timeoutMs.
   * @param {number} timeoutMs
   * @returns {Promise<boolean>}
   */
  function waitOpen(timeoutMs) {
    if (isOpen()) return Promise.resolve(true);
    return new Promise((resolve) => {
      const t = setTimeout(() => resolve(false), timeoutMs);
      openWaiters.push(() => { clearTimeout(t); resolve(true); });
    });
  }

  /** A socket that isn't open (e.g. after the phone slept): close it so onclose reconnects. */
  function revive() {
    if (ws && ws.readyState !== WebSocket.OPEN) { try { ws.close(); } catch { /* already closing */ } }
  }

  /** "connecting" | "open" | "closing" | "closed" | "none" */
  const state = () => (ws ? ["connecting", "open", "closing", "closed"][ws.readyState] || "closed" : "none");

  return { connect, send, isOpen, waitOpen, revive, state };
}

/** @typedef {ReturnType<typeof createSocket>} Socket */
