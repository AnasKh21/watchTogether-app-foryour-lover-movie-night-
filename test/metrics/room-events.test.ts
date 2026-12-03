// The room's metrics events (v1-spec Step 2b, "Minimal metrics log"): one test
// per event, with the fake clock harness of test/room/room.test.ts.

import { beforeEach, describe, expect, it } from "vitest";
import type { ServerMessage } from "../../shared/protocol.js";
import type { MetricsEvent } from "../../server/metrics/events.js";
import { createMetricsWriter, type MetricsFs } from "../../server/metrics/writer.js";
import { ACK_TIMEOUT_MS, AWAY_AFTER_MS, PLAY_LEAD_MS, createRoom, type Room, type RoomDeps } from "../../server/room/room.js";

const ME = "me";
const HER = "her";
const NIGHT = "night0001";

let now: number;
let outbox: Record<string, ServerMessage[]>;
let events: MetricsEvent[];
let room: Room;

const of = <T extends MetricsEvent["event"]>(name: T) =>
  events.filter((e) => e.event === name) as Extract<MetricsEvent, { event: T }>[];
const lastPrepare = () => outbox[ME]!.filter((m) => m.type === "prepare").at(-1) as Extract<ServerMessage, { type: "prepare" }>;
const lastPlay = () => outbox[ME]!.filter((m) => m.type === "play").at(-1) as Extract<ServerMessage, { type: "play" }>;

function makeRoom(onEvent: RoomDeps["onEvent"] = (e) => events.push(e)) {
  let n = 0;
  room = createRoom({
    now: () => now,
    people: () => [
      { id: ME, name: "Anas" },
      { id: HER, name: "Lina" },
    ],
    send: (id, msg) => outbox[id]?.push(msg),
    newId: () => `p${++n}`,
    onEvent,
  });
  room.connect(ME);
  room.connect(HER);
}

function ackBoth() {
  const { prepareId } = lastPrepare();
  room.handle(ME, { type: "ack", prepareId, bufferedAheadS: 10 });
  room.handle(HER, { type: "ack", prepareId, bufferedAheadS: 10 });
  return lastPlay();
}

/** The night hands a film over; both phones ack. */
function screen(positionS = 0) {
  room.startScreening("f1", NIGHT, positionS);
  return ackBoth();
}

beforeEach(() => {
  now = 1_000_000;
  outbox = { [ME]: [], [HER]: [] };
  events = [];
  makeRoom();
});

describe("room metrics: night attribution", () => {
  it("events of a screening the night started carry its id; the room emits nothing before", () => {
    expect(events).toEqual([]);
    screen();
    expect(events.length).toBeGreaterThan(0);
    expect(events.every((e) => e.nightId === NIGHT && e.at === now)).toBe(true);
  });

  it("a start from a page (the /lab/ bench) belongs to no night", () => {
    screen();
    room.handle(ME, { type: "start", filmId: "f2" });
    expect(of("play-requested").at(-1)).toMatchObject({ nightId: null, by: ME, filmId: "f2" });
  });
});

describe("room metrics: one test per event", () => {
  it("play-requested when the night starts the film (cause start, by nobody)", () => {
    room.startScreening("f1", NIGHT, 12);
    expect(of("play-requested")).toEqual([
      { at: now, nightId: NIGHT, event: "play-requested", by: null, cause: "start", filmId: "f1", positionS: 12 },
    ]);
  });

  it("play-requested when both are ready after a pause (cause resume, by the last to be ready)", () => {
    const play = screen();
    now = play.atServerTime + 20_000;
    room.handle(ME, { type: "pause" });
    room.handle(ME, { type: "ready" });
    expect(of("play-requested")).toHaveLength(1); // one ready is not a request
    room.handle(HER, { type: "ready" });
    expect(of("play-requested").at(-1)).toEqual({
      at: now,
      nightId: NIGHT,
      event: "play-requested",
      by: HER,
      cause: "resume",
      filmId: "f1",
      positionS: 20,
    });
  });

  it("playing-both once both acked, with the scheduled start (start delay = playAtMs − play-requested.at)", () => {
    room.startScreening("f1", NIGHT);
    const requestedAt = now;
    now += 1200;
    const play = ackBoth();
    const [ev] = of("playing-both");
    expect(ev).toEqual({ at: now, nightId: NIGHT, event: "playing-both", positionS: 0, playAtMs: now + PLAY_LEAD_MS, after: "start" });
    expect(ev!.playAtMs).toBe(play.atServerTime);
    expect(ev!.playAtMs - requestedAt).toBe(1200 + PLAY_LEAD_MS);
  });

  it("playing-both after a hold names the hold", () => {
    const play = screen();
    now = play.atServerTime + 30_000;
    room.handle(HER, { type: "report", positionS: 30, bufferedAheadS: 1 });
    room.handle(HER, { type: "report", positionS: 30, bufferedAheadS: 6 });
    room.handle(ME, { type: "report", positionS: 30, bufferedAheadS: 6 });
    expect(of("playing-both").at(-1)).toMatchObject({ after: "hold", positionS: 30 });
  });

  it("hold with reason buffer names the phone that ran low", () => {
    const play = screen();
    now = play.atServerTime + 30_000;
    room.handle(HER, { type: "report", positionS: 30, bufferedAheadS: 1.5 });
    expect(of("hold")).toEqual([{ at: now, nightId: NIGHT, event: "hold", reason: "buffer", personId: HER, positionS: 30 }]);
  });

  it("hold with reason ack-timeout when an ack never comes", () => {
    room.startScreening("f1", NIGHT);
    now += ACK_TIMEOUT_MS;
    room.tick();
    room.tick();
    expect(of("hold")).toEqual([{ at: now, nightId: NIGHT, event: "hold", reason: "ack-timeout", personId: null, positionS: 0 }]);
  });

  it("away when her page is hidden, once", () => {
    screen();
    room.handle(HER, { type: "hidden" });
    room.handle(HER, { type: "hidden" });
    expect(of("away")).toEqual([{ at: now, nightId: NIGHT, event: "away", personId: HER, via: "hidden" }]);
  });

  it("away when the server stops hearing from her", () => {
    screen();
    now += AWAY_AFTER_MS / 2;
    room.handle(ME, { type: "beat" });
    now += AWAY_AFTER_MS / 2 + 1;
    room.tick();
    room.tick();
    expect(of("away")).toEqual([{ at: now, nightId: NIGHT, event: "away", personId: HER, via: "silence" }]);
  });

  it("reconnect when a person who had dropped connects again (not on the first connect)", () => {
    expect(of("reconnect")).toEqual([]);
    screen();
    room.disconnect(HER);
    now += 3000;
    room.connect(HER);
    room.connect(HER); // a second screen while connected is not a reconnect
    expect(of("reconnect")).toEqual([{ at: now, nightId: NIGHT, event: "reconnect", personId: HER }]);
  });

  it("resync with reason manual at the current position", () => {
    const play = screen();
    now = play.atServerTime + 42_000;
    room.handle(HER, { type: "resync" });
    expect(of("resync")).toEqual([{ at: now, nightId: NIGHT, event: "resync", reason: "manual", by: HER, positionS: 42, applied: true }]);
    expect(room.snapshot().state).toBe("preparing");
    ackBoth();
    expect(of("playing-both").at(-1)).toMatchObject({ after: "resync" });
  });

  it("resync tapped during a pause is logged as not applied", () => {
    const play = screen();
    now = play.atServerTime + 5000;
    room.handle(ME, { type: "pause" });
    room.handle(ME, { type: "resync" });
    expect(of("resync").at(-1)).toMatchObject({ by: ME, applied: false });
  });

  it("drift: one sample per report while playing, in ms, marking the report that triggered a seek", () => {
    const play = screen();
    now = play.atServerTime + 60_000;
    room.handle(HER, { type: "report", positionS: 59.25, bufferedAheadS: 10 });
    now += 5000;
    room.handle(HER, { type: "report", positionS: 64.3, bufferedAheadS: 10 });
    room.handle(ME, { type: "report", positionS: 65.01, bufferedAheadS: 10 });
    expect(of("drift").map(({ personId, ms, corrected }) => ({ personId, ms, corrected }))).toEqual([
      { personId: HER, ms: -750, corrected: false },
      { personId: HER, ms: -700, corrected: true },
      { personId: ME, ms: 10, corrected: false },
    ]);
  });

  it("no drift sample before the scheduled start or while paused", () => {
    screen();
    room.handle(HER, { type: "report", positionS: 0, bufferedAheadS: 10 }); // before atServerTime
    now += 10_000;
    room.handle(ME, { type: "pause" });
    room.handle(HER, { type: "report", positionS: 9, bufferedAheadS: 10 });
    expect(of("drift")).toEqual([]);
  });
});

describe("room metrics: a broken log never touches the film", () => {
  it("a throwing onEvent does not stop startScreening or playback", () => {
    makeRoom(() => {
      throw new Error("disk on fire");
    });
    outbox = { [ME]: [], [HER]: [] };
    const play = screen();
    expect(play).toMatchObject({ type: "play", positionS: 0 });
    expect(room.snapshot().state).toBe("playing");
    now = play.atServerTime + 30_000;
    room.handle(HER, { type: "report", positionS: 30, bufferedAheadS: 1 });
    expect(room.snapshot().state).toBe("hold");
  });

  it("a writer whose fs throws does not stop startScreening or playback, and counts the drops", async () => {
    const fs: MetricsFs = {
      appendFile: () => {
        throw Object.assign(new Error("EROFS"), { code: "EROFS" });
      },
      mkdir: async () => undefined,
      chmod: async () => {},
      stat: async () => ({ size: 0 }),
      rename: async () => {},
    };
    const writer = createMetricsWriter({ dir: "/nowhere/metrics", fs, log: () => {} });
    makeRoom(writer.write);
    outbox = { [ME]: [], [HER]: [] };
    const play = screen();
    expect(room.snapshot().state).toBe("playing");
    expect(play.atServerTime).toBe(now + PLAY_LEAD_MS);
    await writer.flush();
    expect(writer.droppedCount(NIGHT)).toBe(2); // play-requested + playing-both
  });
});
