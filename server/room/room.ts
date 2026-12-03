// The room: one shared screening for the two of you. Pure state machine with
// an injected clock and send(); the WebSocket layer only routes messages.
//
// Approved rules (design doc + eng review):
//   start/resume = prepare at P → both ack with ≥ 3 s buffered → play at now + 800 ms
//   no ack within 15 s → HOLD (ack-timeout), still plays when the ack arrives
//   a phone that missed the scheduled start → re-prepare both
//   drift: seek-only, ≥ 500 ms in 2 reports, 1 seek / 30 s (rules.ts)
//   HOLD below 2 s buffered (3 s grace after our own seek), auto-resume at ≥ 5 s for both
//   user pause → PAUSED, both mics open, resume only when both are ready
//   mics are a per-person layer (R2): both may whisper, the film ducks while either does
//   silent > 4 s → auto-pause "away"; away 30 min → the night ends

import type { Anchor, ClientMessage, MicState, PersonView, RoomSnapshot, RoomState, SavedSession, ServerMessage } from "../../shared/protocol.js";
import { canLeaveHold, createDriftState, decideDrift, shouldEnterHold, type DriftState } from "./rules.js";
import { emitMetric, roundS, type OnMetricsEvent, type PrepareCause, type RoomMetricsEvent } from "../metrics/events.js";

export const ACK_MIN_BUFFER_S = 3;
export const PLAY_LEAD_MS = 800;
export const ACK_TIMEOUT_MS = 15_000;
/**
 * Silence before someone counts as away: a real network drop. An app switch or
 * locked screen is reported at once by the page ("hidden"), so this only has
 * to catch silent failures; 4 s paused the film falsely while a page loaded.
 */
export const AWAY_AFTER_MS = 10_000;
export const END_AFTER_AWAY_MS = 30 * 60_000;
const DEFAULT_SEEK_LATENCY_MS = 300;

export interface RoomDeps {
  now: () => number;
  people: () => { id: string; name: string }[];
  send: (personId: string, msg: ServerMessage) => void;
  newId?: () => string;
  /** a session saved before a server restart: start paused at that spot */
  restore?: SavedSession | null;
  /** metrics log (server/metrics): best-effort, never throws into the room */
  onEvent?: OnMetricsEvent;
}

interface Member {
  connected: boolean;
  everConnected: boolean;
  away: boolean;
  lastSeenAt: number;
  mic: MicState;
  selfMuted: boolean;
  left: boolean;
  ready: boolean;
  bufferedAheadS: number | null;
  seekLatencyMs: number;
  drift: DriftState;
  lastSelfSeekAt: number | null;
}

export function createRoom(deps: RoomDeps) {
  const { now, send } = deps;
  const newId = deps.newId ?? (() => Math.random().toString(36).slice(2, 10));
  const members = new Map<string, Member>();

  let state: RoomState = "idle";
  let filmId: string | null = null;
  let anchor: Anchor = { positionS: 0, atServerTime: now(), playing: false };
  let pause: RoomSnapshot["pause"] = null;
  let hold: RoomSnapshot["hold"] = null;
  let prepareId: string | null = null;
  let preparingSince = 0;
  let acks = new Set<string>();
  let prepareCause: PrepareCause = "start";
  /** the night this screening belongs to (a copy of the night machine's); null for the /lab/ bench */
  let nightId: string | null = null;

  const metric = (e: RoomMetricsEvent) => emitMetric(deps.onEvent, { at: now(), nightId, ...e });

  if (deps.restore) {
    filmId = deps.restore.filmId;
    anchor = { positionS: deps.restore.positionS, atServerTime: now(), playing: false };
    state = "paused";
    pause = { by: "", reason: "restart" };
  }

  function member(id: string): Member {
    let m = members.get(id);
    if (!m) {
      m = {
        connected: false,
        everConnected: false,
        away: false,
        lastSeenAt: now(),
        mic: "muted",
        selfMuted: false,
        left: false,
        ready: false,
        bufferedAheadS: null,
        seekLatencyMs: DEFAULT_SEEK_LATENCY_MS,
        drift: createDriftState(),
        lastSelfSeekAt: null,
      };
      members.set(id, m);
    }
    return m;
  }

  /** People who are here right now: connected and not away. */
  const present = () => deps.people().filter((p) => {
    const m = members.get(p.id);
    return m?.connected && !m.away && !m.left;
  });

  const everyoneHere = () => present().length === deps.people().length && deps.people().length > 0;

  const positionAt = (t: number) =>
    anchor.playing ? anchor.positionS + Math.max(0, t - anchor.atServerTime) / 1000 : anchor.positionS;

  function snapshot(): RoomSnapshot {
    const people: PersonView[] = deps.people().map((p) => {
      const m = member(p.id);
      return { id: p.id, name: p.name, connected: m.connected, away: m.away, mic: m.mic, selfMuted: m.selfMuted, left: m.left, ready: m.ready };
    });
    return {
      state,
      filmId,
      anchor: { ...anchor },
      pause,
      hold,
      prepareId,
      duck: people.some((p) => p.mic === "whispering"),
      people,
    };
  }

  function broadcast(msg: ServerMessage) {
    for (const p of deps.people()) if (members.get(p.id)?.connected) send(p.id, msg);
  }
  const publish = () => broadcast({ type: "snapshot", room: snapshot(), serverTime: now() });

  function freeze() {
    anchor = { positionS: positionAt(now()), atServerTime: now(), playing: false };
  }

  function prepare(positionS: number, cause: PrepareCause) {
    prepareCause = cause;
    prepareId = newId();
    acks = new Set();
    preparingSince = now();
    state = "preparing";
    hold = null;
    anchor = { positionS, atServerTime: now(), playing: false };
    broadcast({ type: "prepare", prepareId, filmId: filmId!, positionS });
    publish();
  }

  function play(positionS: number, after: PrepareCause | "hold") {
    const at = now() + PLAY_LEAD_MS;
    anchor = { positionS, atServerTime: at, playing: true };
    state = "playing";
    hold = null;
    pause = null;
    for (const m of members.values()) {
      m.mic = "muted";
      m.ready = false;
      m.drift = createDriftState();
    }
    broadcast({ type: "play", positionS, atServerTime: at });
    publish();
    metric({ event: "playing-both", positionS: roundS(positionS), playAtMs: at, after });
  }

  function enterPause(by: string, reason: string) {
    if (state === "playing") freeze();
    state = "paused";
    pause = { by, reason };
    hold = null;
    for (const m of members.values()) {
      m.mic = m.selfMuted ? "muted" : "open";
      m.ready = false;
    }
    publish();
  }

  function tryPlayFromAcks() {
    const here = present();
    if (here.length > 0 && here.every((p) => acks.has(p.id))) play(anchor.positionS, prepareCause);
  }

  function seen(id: string) {
    const m = member(id);
    m.lastSeenAt = now();
    if (m.away) {
      m.away = false;
      publish();
    }
  }

  /** A film starts for both: from the night (with its id) or from a bench (no night). */
  function startFilm(by: string | null, film: string, positionS: number, night: string | null) {
    nightId = night;
    filmId = film;
    pause = null;
    metric({ event: "play-requested", by, cause: "start", filmId: film, positionS: roundS(positionS) });
    prepare(positionS, "start");
  }

  function handle(id: string, msg: ClientMessage): void {
    const m = member(id);
    const wasAway = m.away;
    seen(id);

    switch (msg.type) {
      case "start":
        // A start sent by a page (the /lab/ bench) belongs to no night.
        startFilm(id, msg.filmId, msg.positionS ?? 0, null);
        return;

      case "ack":
        if (msg.prepareId !== prepareId || (state !== "preparing" && state !== "hold")) return;
        if (msg.bufferedAheadS < ACK_MIN_BUFFER_S) return;
        acks.add(id);
        tryPlayFromAcks();
        return;

      case "missed":
        if (msg.prepareId !== prepareId || state !== "playing") return;
        prepare(positionAt(now()), "missed");
        return;

      case "report": {
        m.bufferedAheadS = msg.bufferedAheadS;
        if (msg.seekLatencyMs !== undefined) m.seekLatencyMs = msg.seekLatencyMs;

        if (state === "playing" && now() >= anchor.atServerTime) {
          const expected = positionAt(now());
          const driftMs = (msg.positionS - expected) * 1000;
          const d = decideDrift(m.drift, {
            driftMs,
            nowMs: now(),
            expectedPositionS: expected,
            seekLatencyMs: m.seekLatencyMs,
          });
          if (d.action === "seek") {
            m.lastSelfSeekAt = now();
            send(id, { type: "seek", toPositionS: d.toPositionS });
          }
          metric({ event: "drift", personId: id, ms: Math.round(driftMs), corrected: d.action === "seek" });
          if (shouldEnterHold({ bufferedAheadS: msg.bufferedAheadS, nowMs: now(), lastSelfSeekAtMs: m.lastSelfSeekAt })) {
            freeze();
            state = "hold";
            hold = { reason: "buffer" };
            publish();
            metric({ event: "hold", reason: "buffer", personId: id, positionS: roundS(anchor.positionS) });
          }
          return;
        }

        if (state === "hold" && hold?.reason === "buffer") {
          const buffers = present().map((p) => member(p.id).bufferedAheadS ?? 0);
          if (canLeaveHold(buffers)) play(anchor.positionS, "hold");
        }
        return;
      }

      case "pause":
        if (state === "playing" || state === "hold" || state === "preparing") enterPause(id, msg.reason?.slice(0, 60) ?? "");
        return;

      case "ready":
        if (state !== "paused" || m.left) return;
        m.ready = true;
        publish();
        // Resume needs BOTH: everyone here (not away, not left) and ready.
        if (everyoneHere() && deps.people().every((p) => member(p.id).ready)) {
          metric({ event: "play-requested", by: id, cause: "resume", filmId, positionS: roundS(anchor.positionS) });
          prepare(anchor.positionS, "resume");
        }
        return;

      case "hidden":
        // The page was hidden (app switch, locked screen): pause now, no waiting.
        m.away = true;
        m.ready = false;
        if (!wasAway) metric({ event: "away", personId: id, via: "hidden" });
        if (state === "playing" || state === "hold" || state === "preparing") enterPause(id, "away");
        else publish();
        return;

      case "resync": {
        // Put both screens back at the same second (re-prepare), like a missed start.
        // Today only the menu's Resync sends it; a quality switch will send reason "quality".
        const applied = state === "playing" || state === "hold" || state === "preparing";
        const positionS = positionAt(now());
        metric({ event: "resync", reason: "manual", by: id, positionS: roundS(positionS), applied });
        if (applied) prepare(positionS, "resync");
        else publish();
        return;
      }

      case "leave":
        m.left = true;
        m.ready = false;
        if (state === "playing" || state === "hold" || state === "preparing") enterPause(id, "left");
        else publish();
        return;

      case "rejoin":
        if (m.left) {
          m.left = false;
          publish();
        }
        return;

      case "self-mute":
        m.selfMuted = msg.muted;
        // During a pause the mute button opens/closes the mic right away.
        if (state === "paused") m.mic = msg.muted ? "muted" : "open";
        publish();
        return;

      case "mic":
        if (state !== "playing" && state !== "hold" && state !== "preparing") return;
        m.mic = msg.state;
        publish();
        return;

      case "beat":
      case "ping":
      case "log":
        return;
    }
  }

  function tick(): void {
    const t = now();

    if (state === "preparing" && !hold && t - preparingSince >= ACK_TIMEOUT_MS) {
      state = "hold";
      hold = { reason: "ack-timeout" };
      publish();
      metric({ event: "hold", reason: "ack-timeout", personId: null, positionS: roundS(anchor.positionS) });
    }

    for (const p of deps.people()) {
      const m = members.get(p.id);
      if (!m?.everConnected || m.away) continue;
      if (t - m.lastSeenAt > AWAY_AFTER_MS) {
        m.away = true;
        metric({ event: "away", personId: p.id, via: "silence" });
        if (state === "playing" || state === "hold" || state === "preparing") enterPause(p.id, "away");
        else publish();
      }
    }

    if (state === "paused" && pause?.reason === "away") {
      const gone = members.get(pause.by);
      if (gone?.away && t - gone.lastSeenAt >= END_AFTER_AWAY_MS) {
        state = "ended";
        publish();
      }
    }
  }

  return {
    connect(id: string) {
      const m = member(id);
      if (m.everConnected && !m.connected) metric({ event: "reconnect", personId: id });
      m.connected = true;
      m.everConnected = true;
      seen(id);
      send(id, { type: "snapshot", room: snapshot(), serverTime: now() });
      publish();
    },
    disconnect(id: string) {
      member(id).connected = false;
      publish();
    },
    handle,
    tick,
    snapshot,
    /** The night machine hands its film over: the screening belongs to that night. */
    startScreening(film: string, night: string | null, positionS = 0) {
      startFilm(null, film, positionS, night);
    },
    /** For a server restart: the film and its current position, or null if idle/ended. */
    exportSession(): SavedSession | null {
      if (!filmId || state === "idle" || state === "ended") return null;
      return { filmId, positionS: positionAt(now()) };
    },
  };
}

export type Room = ReturnType<typeof createRoom>;
