// The minimal metrics log: one JSON line per event, written by the server to
// data/metrics/<nightId>.jsonl (or unattached.jsonl for screenings with no
// night, like the /lab/ bench). The room and the night machine stay pure: they
// hand events to an injected onEvent, and server/metrics/writer.ts does the I/O.
//
// How the First Night reads these (v1-spec, Step 2b):
//   start delay             = playing-both.playAtMs − play-requested.at
//   curtain-to-first-frame  = first playing-both.playAtMs of the screening − curtain-open.openAtMs
//   manual resyncs          = resync events with reason "manual"
//   drift p95               = over drift.ms (one sample per 5 s report)
//
// TODO (later, with client telemetry; needs protocol changes): client-playing,
// face-visible, return-to-face, camera-connected / camera-lost (camera-state),
// rendition (videoHeight on the 5 s report), sound-tap-needed. Client events
// carry serverTsMs, offsetMs and rttMs; the server clamps serverTsMs to
// [receipt − 10 s, receipt] and drops events from people not in the night.

/** What the room can tell today (server/room/room.ts). */
export type RoomMetricsEvent =
  /** A start (or a resume once both are ready) led to a prepare. `by` is null when the night started the film. */
  | { event: "play-requested"; by: string | null; cause: "start" | "resume"; filmId: string | null; positionS: number }
  /** Both phones acked (or both buffered out of a hold): the film plays for both at playAtMs. */
  | { event: "playing-both"; positionS: number; playAtMs: number; after: PrepareCause | "hold" }
  /** The film waits: a phone ran low on buffer (personId), or an ack never came. */
  | { event: "hold"; reason: "buffer" | "ack-timeout"; personId: string | null; positionS: number }
  /** Someone stepped away: the page was hidden, or the server stopped hearing from them. */
  | { event: "away"; personId: string; via: "hidden" | "silence" }
  /** A person's first socket after they had none (page reload, network back). */
  | { event: "reconnect"; personId: string }
  /** Resync tapped. `applied` is false when there was nothing to resync (paused, idle). */
  | { event: "resync"; reason: "manual" | "quality"; by: string; positionS: number; applied: boolean }
  /** A seek from the time bar. Not emitted yet: the room has no seek-request message today. */
  | { event: "seek-request"; by: string; positionS: number }
  /** One sample per 5 s report while playing: phone position minus expected, in ms. */
  | { event: "drift"; personId: string; ms: number; corrected: boolean };

/** Why the room prepared both phones. */
export type PrepareCause = "start" | "resume" | "missed" | "resync";

/** What the night machine can tell today (server/night/night.ts). */
export type NightMetricsEvent =
  | { event: "ticket"; filmId: string; how: string }
  /**
   * The curtain opened. Today the server opens it at once (openAtMs = that
   * moment); when the scheduled curtain lands (openAtMs = now + lead), this
   * carries the scheduled value.
   */
  | { event: "curtain-open"; filmId: string; openAtMs: number; curtainUntilMs: number };

export type MetricsEventBody = RoomMetricsEvent | NightMetricsEvent;

/** One line of the log: server time, the night (or null), the event and its fields. */
export type MetricsEvent = { at: number; nightId: string | null } & MetricsEventBody;

export type OnMetricsEvent = (e: MetricsEvent) => void;

/** Hand an event over; a failing sink never reaches the room or the night. */
export function emitMetric(onEvent: OnMetricsEvent | undefined, e: MetricsEvent): void {
  if (!onEvent) return;
  try {
    onEvent(e);
  } catch {
    // metrics are best-effort: never break a screening over a log line
  }
}

/** Film time in seconds, rounded to the millisecond for the log. */
export const roundS = (s: number) => Math.round(s * 1000) / 1000;
