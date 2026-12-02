import { beforeEach, describe, expect, it } from "vitest";
import type { ServerMessage } from "../../shared/protocol.js";
import {
  ACK_MIN_BUFFER_S,
  ACK_TIMEOUT_MS,
  AWAY_AFTER_MS,
  END_AFTER_AWAY_MS,
  PLAY_LEAD_MS,
  createRoom,
  type Room,
} from "../../server/room/room.js";

const ME = "me";
const HER = "her";

let now: number;
let outbox: Record<string, ServerMessage[]>;
let room: Room;

function sent(id: string, type: ServerMessage["type"]) {
  return outbox[id]!.filter((m) => m.type === type);
}
function last<T extends ServerMessage["type"]>(id: string, type: T) {
  const list = sent(id, type);
  return list[list.length - 1] as Extract<ServerMessage, { type: T }> | undefined;
}
function clear() {
  outbox = { [ME]: [], [HER]: [] };
}
const advance = (ms: number) => {
  now += ms;
  room.tick();
};

/** Start a film and have both phones ack with enough buffer. Returns play time. */
function startPlaying(positionS = 0) {
  room.handle(ME, { type: "start", filmId: "f1", positionS });
  const prep = last(ME, "prepare")!;
  room.handle(ME, { type: "ack", prepareId: prep.prepareId, bufferedAheadS: 10 });
  room.handle(HER, { type: "ack", prepareId: prep.prepareId, bufferedAheadS: 10 });
  return last(ME, "play")!;
}

beforeEach(() => {
  now = 1_000_000;
  clear();
  room = createRoom({
    now: () => now,
    people: () => [
      { id: ME, name: "Anas" },
      { id: HER, name: "Lina" },
    ],
    send: (id, msg) => outbox[id]?.push(msg),
    newId: (() => {
      let n = 0;
      return () => `p${++n}`;
    })(),
  });
  room.connect(ME);
  room.connect(HER);
});

describe("start: prepare, both ack, then a scheduled play", () => {
  it("uses the approved bounds", () => {
    expect(ACK_MIN_BUFFER_S).toBe(3);
    expect(PLAY_LEAD_MS).toBe(800);
    expect(ACK_TIMEOUT_MS).toBe(15_000);
    expect(AWAY_AFTER_MS).toBe(10_000);
    expect(END_AFTER_AWAY_MS).toBe(30 * 60_000);
  });

  it("sends the same prepare to both phones", () => {
    room.handle(ME, { type: "start", filmId: "f1", positionS: 12 });
    expect(last(ME, "prepare")).toEqual({ type: "prepare", prepareId: "p1", filmId: "f1", positionS: 12 });
    expect(last(HER, "prepare")).toEqual(last(ME, "prepare"));
    expect(room.snapshot().state).toBe("preparing");
  });

  it("waits for both acks, then schedules play 800 ms ahead for both", () => {
    room.handle(ME, { type: "start", filmId: "f1" });
    room.handle(ME, { type: "ack", prepareId: "p1", bufferedAheadS: 5 });
    expect(sent(ME, "play")).toHaveLength(0);
    room.handle(HER, { type: "ack", prepareId: "p1", bufferedAheadS: 5 });
    const play = { type: "play", positionS: 0, atServerTime: now + 800 };
    expect(last(ME, "play")).toEqual(play);
    expect(last(HER, "play")).toEqual(play);
    expect(room.snapshot().state).toBe("playing");
  });

  it("doesn't count an ack with under 3 s buffered, or for an old prepare", () => {
    room.handle(ME, { type: "start", filmId: "f1" });
    room.handle(ME, { type: "ack", prepareId: "p1", bufferedAheadS: 2.9 });
    room.handle(HER, { type: "ack", prepareId: "old", bufferedAheadS: 10 });
    room.handle(HER, { type: "ack", prepareId: "p1", bufferedAheadS: 10 });
    expect(sent(ME, "play")).toHaveLength(0);
    room.handle(ME, { type: "ack", prepareId: "p1", bufferedAheadS: 3 });
    expect(sent(ME, "play")).toHaveLength(1);
  });

  it("goes to HOLD if not both acked within 15 s, and still plays when the ack arrives", () => {
    room.handle(ME, { type: "start", filmId: "f1" });
    room.handle(ME, { type: "ack", prepareId: "p1", bufferedAheadS: 5 });
    // Real phones send a heartbeat every 2 s, so nobody counts as away.
    const beatFor = (ms: number) => {
      for (let t = 0; t < ms; t += 1000) {
        room.handle(ME, { type: "beat" });
        room.handle(HER, { type: "beat" });
        advance(Math.min(1000, ms - t));
      }
    };
    beatFor(14_999);
    expect(room.snapshot().state).toBe("preparing");
    beatFor(1);
    expect(room.snapshot()).toMatchObject({ state: "hold", hold: { reason: "ack-timeout" } });
    room.handle(HER, { type: "ack", prepareId: "p1", bufferedAheadS: 5 });
    expect(room.snapshot().state).toBe("playing");
  });

  it("re-prepares both phones when one misses the scheduled start", () => {
    startPlaying();
    clear();
    now += 2000;
    room.handle(HER, { type: "missed", prepareId: "p1" });
    const prep = last(ME, "prepare")!;
    expect(prep.prepareId).toBe("p2");
    expect(prep.positionS).toBeCloseTo(1.2, 5); // 2 s later, minus the 800 ms lead
    expect(last(HER, "prepare")).toEqual(prep);
    expect(room.snapshot().state).toBe("preparing");
  });
});

describe("drift (seek-only, eng review R1 + R7)", () => {
  it("sends a seek only to the drifting phone, after 2 reports over 500 ms", () => {
    const play = startPlaying();
    now = play.atServerTime + 60_000; // 60 s into the film
    clear();
    room.handle(HER, { type: "report", positionS: 59.3, bufferedAheadS: 10, seekLatencyMs: 300 });
    expect(sent(HER, "seek")).toHaveLength(0);
    now += 5000;
    room.handle(HER, { type: "report", positionS: 64.3, bufferedAheadS: 10, seekLatencyMs: 300 });
    expect(last(HER, "seek")).toEqual({ type: "seek", toPositionS: 65.3 });
    expect(sent(ME, "seek")).toHaveLength(0);
  });

  it("leaves phones within 500 ms alone", () => {
    const play = startPlaying();
    now = play.atServerTime + 10_000;
    clear();
    for (let i = 0; i < 5; i++) {
      room.handle(ME, { type: "report", positionS: (now - play.atServerTime) / 1000 + 0.4, bufferedAheadS: 10 });
      now += 5000;
    }
    expect(sent(ME, "seek")).toHaveLength(0);
  });
});

describe("HOLD on low buffer, automatic resume", () => {
  it("freezes both when a phone drops under 2 s buffered", () => {
    const play = startPlaying();
    now = play.atServerTime + 30_000;
    room.handle(HER, { type: "report", positionS: 30, bufferedAheadS: 1.5 });
    const s = room.snapshot();
    expect(s).toMatchObject({ state: "hold", hold: { reason: "buffer" } });
    expect(s.anchor).toEqual({ positionS: 30, atServerTime: now, playing: false });
  });

  it("ignores a low buffer for 3 s after the app's own corrective seek", () => {
    const play = startPlaying();
    now = play.atServerTime + 60_000;
    room.handle(HER, { type: "report", positionS: 58, bufferedAheadS: 10 });
    now += 5000;
    room.handle(HER, { type: "report", positionS: 63, bufferedAheadS: 10 });
    expect(sent(HER, "seek")).toHaveLength(1);
    now += 1000;
    room.handle(HER, { type: "report", positionS: 66, bufferedAheadS: 0 });
    expect(room.snapshot().state).toBe("playing");
    now += 2000;
    room.handle(HER, { type: "report", positionS: 68, bufferedAheadS: 0 });
    expect(room.snapshot().state).toBe("hold");
  });

  it("resumes by itself once both have 5 s buffered, with a scheduled play", () => {
    const play = startPlaying();
    now = play.atServerTime + 30_000;
    room.handle(HER, { type: "report", positionS: 30, bufferedAheadS: 1 });
    clear();
    room.handle(HER, { type: "report", positionS: 30, bufferedAheadS: 6 });
    expect(sent(ME, "play")).toHaveLength(0); // still waiting for my buffer
    room.handle(ME, { type: "report", positionS: 30, bufferedAheadS: 5 });
    expect(last(ME, "play")).toEqual({ type: "play", positionS: 30, atServerTime: now + 800 });
    expect(room.snapshot().state).toBe("playing");
  });
});

describe("pause: big faces, both ready", () => {
  it("pauses both at the current position, opens both mics and keeps the reason", () => {
    const play = startPlaying();
    now = play.atServerTime + 10_000;
    room.handle(HER, { type: "pause", reason: "snack break" });
    const s = room.snapshot();
    expect(s).toMatchObject({ state: "paused", pause: { by: HER, reason: "snack break" } });
    expect(s.anchor).toEqual({ positionS: 10, atServerTime: now, playing: false });
    expect(s.people.map((p) => p.mic)).toEqual(["open", "open"]);
  });

  it("resumes only when both are ready, through a new prepare", () => {
    const play = startPlaying();
    now = play.atServerTime + 10_000;
    room.handle(HER, { type: "pause" });
    clear();
    room.handle(ME, { type: "ready" });
    expect(sent(ME, "prepare")).toHaveLength(0);
    room.handle(HER, { type: "ready" });
    const prep = last(ME, "prepare")!;
    expect(prep.positionS).toBe(10);
    room.handle(ME, { type: "ack", prepareId: prep.prepareId, bufferedAheadS: 5 });
    room.handle(HER, { type: "ack", prepareId: prep.prepareId, bufferedAheadS: 5 });
    expect(room.snapshot().state).toBe("playing");
    expect(room.snapshot().people.map((p) => p.mic)).toEqual(["muted", "muted"]);
  });
});

describe("whisper: a per-person mic layer (eng review R2)", () => {
  it("lets both whisper at once and ducks the film while either whispers", () => {
    startPlaying();
    room.handle(ME, { type: "mic", state: "whispering" });
    room.handle(HER, { type: "mic", state: "whispering" });
    expect(room.snapshot().people.map((p) => p.mic)).toEqual(["whispering", "whispering"]);
    expect(room.snapshot().duck).toBe(true);
    room.handle(ME, { type: "mic", state: "muted" });
    expect(room.snapshot().duck).toBe(true);
    room.handle(HER, { type: "mic", state: "muted" });
    expect(room.snapshot().duck).toBe(false);
  });

  it("a pause while whispering opens both mics; the whisper can't override it", () => {
    startPlaying();
    room.handle(ME, { type: "mic", state: "whispering" });
    room.handle(HER, { type: "pause" });
    room.handle(ME, { type: "mic", state: "muted" });
    expect(room.snapshot().people.map((p) => p.mic)).toEqual(["open", "open"]);
  });
});

describe("absent partner", () => {
  it("auto-pauses as 'away' when a phone is silent for more than 10 s (network drop)", () => {
    startPlaying();
    room.handle(ME, { type: "beat" });
    advance(10_000);
    expect(room.snapshot().state).toBe("playing");
    room.handle(ME, { type: "beat" });
    advance(1);
    expect(room.snapshot()).toMatchObject({ state: "paused", pause: { by: HER, reason: "away" } });
    expect(room.snapshot().people.find((p) => p.id === HER)?.away).toBe(true);
  });

  it("marks her back on any message; resume still needs both ready", () => {
    startPlaying();
    room.handle(ME, { type: "beat" });
    advance(10_001);
    room.handle(HER, { type: "beat" });
    expect(room.snapshot().people.find((p) => p.id === HER)?.away).toBe(false);
    expect(room.snapshot().state).toBe("paused");
  });

  it("pauses at once when her app is hidden (app switch, screen locked)", () => {
    startPlaying();
    room.handle(HER, { type: "hidden" });
    expect(room.snapshot()).toMatchObject({ state: "paused", pause: { by: HER, reason: "away" } });
    expect(room.snapshot().people.find((p) => p.id === HER)?.away).toBe(true);
    room.handle(HER, { type: "beat" }); // back in the app
    expect(room.snapshot().people.find((p) => p.id === HER)?.away).toBe(false);
  });

  it("a 6 s gap while changing pages (evening → theatre) does not pause the film", () => {
    startPlaying();
    for (let t = 0; t < 6; t++) {
      room.handle(ME, { type: "beat" });
      advance(1000); // she is between pages: no beats
    }
    expect(room.snapshot().state).toBe("playing");
    expect(room.snapshot().people.find((p) => p.id === HER)?.away).toBe(false);
  });

  it("ends the night after 30 minutes away", () => {
    startPlaying();
    for (let t = 0; t < 30 * 60; t += 2) {
      room.handle(ME, { type: "beat" });
      advance(2000);
    }
    expect(room.snapshot().state).toBe("ended");
  });

  it("sends the full snapshot to a phone that reconnects", () => {
    startPlaying();
    room.disconnect(HER);
    clear();
    room.connect(HER);
    const snap = last(HER, "snapshot")!;
    expect(snap.room.state).toBe("playing");
    expect(snap.room.filmId).toBe("f1");
  });
});

describe("self-mute (the mute button)", () => {
  it("keeps my mic off when the film pauses, while the other's opens", () => {
    startPlaying();
    room.handle(ME, { type: "self-mute", muted: true });
    room.handle(HER, { type: "pause" });
    const people = room.snapshot().people;
    expect(people.map((p) => p.mic)).toEqual(["muted", "open"]);
    expect(people.find((p) => p.id === ME)?.selfMuted).toBe(true);
  });

  it("unmuting during a pause opens my mic again; muting closes it", () => {
    startPlaying();
    room.handle(HER, { type: "pause" });
    room.handle(ME, { type: "self-mute", muted: true });
    expect(room.snapshot().people.find((p) => p.id === ME)?.mic).toBe("muted");
    room.handle(ME, { type: "self-mute", muted: false });
    expect(room.snapshot().people.find((p) => p.id === ME)?.mic).toBe("open");
  });

  it("still lets me hold whisper on purpose while muted", () => {
    startPlaying();
    room.handle(ME, { type: "self-mute", muted: true });
    room.handle(ME, { type: "mic", state: "whispering" });
    expect(room.snapshot().people.find((p) => p.id === ME)?.mic).toBe("whispering");
  });

  it("stays muted across a resume and the next pause", () => {
    const play = startPlaying();
    room.handle(ME, { type: "self-mute", muted: true });
    now = play.atServerTime + 5000;
    room.handle(HER, { type: "pause" });
    room.handle(ME, { type: "ready" });
    room.handle(HER, { type: "ready" });
    const prep = last(ME, "prepare")!;
    room.handle(ME, { type: "ack", prepareId: prep.prepareId, bufferedAheadS: 5 });
    room.handle(HER, { type: "ack", prepareId: prep.prepareId, bufferedAheadS: 5 });
    room.handle(HER, { type: "pause" });
    expect(room.snapshot().people.find((p) => p.id === ME)?.mic).toBe("muted");
  });
});

describe("resync, leave and restart (the recovery buttons)", () => {
  it("resync re-prepares both phones at the current position", () => {
    const play = startPlaying();
    now = play.atServerTime + 20_000;
    clear();
    room.handle(HER, { type: "resync" });
    const prep = last(ME, "prepare")!;
    expect(prep.positionS).toBeCloseTo(20, 5);
    expect(last(HER, "prepare")).toEqual(prep);
    expect(room.snapshot().state).toBe("preparing");
  });

  it("resync while paused keeps the pause (nothing to catch up)", () => {
    const play = startPlaying();
    now = play.atServerTime + 5000;
    room.handle(HER, { type: "pause" });
    clear();
    room.handle(ME, { type: "resync" });
    expect(sent(ME, "prepare")).toHaveLength(0);
    expect(room.snapshot().state).toBe("paused");
  });

  it("leave pauses the film for both, marks who left, and keeps the position", () => {
    const play = startPlaying();
    now = play.atServerTime + 30_000;
    room.handle(HER, { type: "leave" });
    const s = room.snapshot();
    expect(s).toMatchObject({ state: "paused", pause: { by: HER, reason: "left" } });
    expect(s.anchor.positionS).toBeCloseTo(30, 5);
    expect(s.people.find((p) => p.id === HER)).toMatchObject({ left: true });
  });

  it("someone who left stays out (heartbeats don't bring them back) until they rejoin", () => {
    startPlaying();
    room.handle(HER, { type: "leave" });
    room.handle(HER, { type: "beat" });
    expect(room.snapshot().people.find((p) => p.id === HER)?.left).toBe(true);
    room.handle(ME, { type: "ready" });
    room.handle(HER, { type: "ready" }); // can't ready while left
    expect(sent(ME, "prepare").length).toBe(1); // only the original start
    room.handle(HER, { type: "rejoin" });
    expect(room.snapshot().people.find((p) => p.id === HER)?.left).toBe(false);
    expect(room.snapshot().state).toBe("paused");
  });

  it("after rejoining, both ready resumes at the same spot (not the beginning)", () => {
    const play = startPlaying();
    now = play.atServerTime + 42_000;
    room.handle(HER, { type: "leave" });
    room.handle(HER, { type: "rejoin" });
    clear();
    room.handle(ME, { type: "ready" });
    room.handle(HER, { type: "ready" });
    expect(last(ME, "prepare")!.positionS).toBeCloseTo(42, 5);
  });

  it("exports the session and a new room restores it paused at the same spot", () => {
    const play = startPlaying();
    now = play.atServerTime + 61_000;
    const saved = room.exportSession();
    expect(saved).toMatchObject({ filmId: "f1" });
    expect(saved!.positionS).toBeCloseTo(61, 5);

    const restored = createRoom({
      now: () => now,
      people: () => [{ id: ME, name: "Anas" }, { id: HER, name: "Lina" }],
      send: () => {},
      restore: saved,
    });
    expect(restored.snapshot()).toMatchObject({ state: "paused", filmId: "f1", pause: { reason: "restart" } });
    expect(restored.snapshot().anchor.positionS).toBeCloseTo(61, 5);
  });

  it("has no session to export when nothing is playing", () => {
    expect(room.exportSession()).toBeNull();
  });
});

describe("resume needs both people back", () => {
  it("my ready alone doesn't restart the film while she is away", () => {
    startPlaying();
    room.handle(ME, { type: "beat" });
    advance(10_001); // she goes silent → away
    expect(room.snapshot().state).toBe("paused");
    clear();
    room.handle(ME, { type: "ready" });
    expect(sent(ME, "prepare")).toHaveLength(0);
    room.handle(HER, { type: "beat" }); // she's back
    room.handle(HER, { type: "ready" });
    expect(sent(ME, "prepare")).toHaveLength(1);
  });
});
