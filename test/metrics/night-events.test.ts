// The night machine's metrics events: ticket and curtain-open, attributed to
// the night's (in-memory) id, and the id handed to the room with the film.

import { beforeEach, describe, expect, it } from "vitest";
import type { NightFilm } from "../../shared/night-protocol.js";
import type { MetricsEvent } from "../../server/metrics/events.js";
import { CURTAIN_MS, createNight, type Night, type NightDeps, type PrepStatus } from "../../server/night/night.js";

const ME = "me";
const HER = "her";
const flush = () => new Promise((r) => setTimeout(r, 0));

let now: number;
let events: MetricsEvent[];
let screened: { filmId: string; nightId: string | null }[];
let prep: Map<string, PrepStatus>;
let night: Night;

const films: NightFilm[] = [1, 2, 3].map((n) => ({ id: `f${n}`, name: `Film ${n}`, year: 2000 + n, posterUrl: null, prepState: "ready" }));
const of = <T extends MetricsEvent["event"]>(name: T) =>
  events.filter((e) => e.event === name) as Extract<MetricsEvent, { event: T }>[];

function makeNight(onEvent: NightDeps["onEvent"] = (e) => events.push(e)) {
  let n = 0;
  night = createNight({
    now: () => now,
    random: () => 0,
    people: () => [
      { id: ME, name: "Anas" },
      { id: HER, name: "Lina" },
    ],
    send: () => {},
    films: () => films,
    prepare: () => ({ ok: true }),
    prepStatus: (filmId) => prep.get(filmId) ?? null,
    notify: () => {},
    startScreening: (filmId, nightId) => screened.push({ filmId, nightId }),
    newId: () => `night000${++n}`,
    onEvent,
  });
}

/** Lobby → Film Match → one match (f1) → ticket. */
async function toTicket() {
  night.handle(ME, "c-me", { type: "night-join" });
  night.handle(HER, "c-her", { type: "night-join" });
  night.handle(ME, "c-me", { type: "night-call" });
  await flush();
  const deck = night.snapshot(ME).deck!.map((f) => f.id);
  for (const who of [ME, HER]) for (const id of deck) night.handle(who, `c-${who}`, { type: "night-vote", filmId: id, vote: id === "f1" ? "yes" : "no" });
  expect(night.state()).not.toBe("choosing");
}

beforeEach(() => {
  now = 5_000_000;
  events = [];
  screened = [];
  prep = new Map([["f1", { prepState: "queued", progress: 0 }]]);
  makeNight();
});

describe("night metrics", () => {
  it("ticket when the film is chosen, with the night's id", async () => {
    await toTicket();
    expect(night.state()).toBe("ticket");
    expect(of("ticket")).toEqual([{ at: now, nightId: "night0001", event: "ticket", filmId: "f1", how: "match" }]);
    expect(of("curtain-open")).toEqual([]);
  });

  it("curtain-open when the film is ready and both are here, with openAtMs and curtainUntilMs", async () => {
    await toTicket();
    now += 60_000;
    prep.set("f1", { prepState: "ready", progress: 100 });
    night.tick();
    expect(night.state()).toBe("curtain");
    expect(of("curtain-open")).toEqual([
      { at: now, nightId: "night0001", event: "curtain-open", filmId: "f1", openAtMs: now, curtainUntilMs: now + CURTAIN_MS },
    ]);
  });

  it("hands the night's id to the room with the film", async () => {
    prep.set("f1", { prepState: "ready", progress: 100 });
    await toTicket();
    expect(night.state()).toBe("curtain");
    now += CURTAIN_MS;
    night.tick();
    expect(screened).toEqual([{ filmId: "f1", nightId: "night0001" }]);
  });

  it("a practice duel logs nothing", () => {
    night.handle(ME, "c-me", { type: "night-join" });
    night.handle(HER, "c-her", { type: "night-join" });
    night.handle(ME, "c-me", { type: "night-practice" });
    expect(night.snapshot(ME).practice).toBe(true);
    expect(events).toEqual([]);
  });

  it("a throwing onEvent does not stop the ticket, the curtain or the screening", async () => {
    makeNight(() => {
      throw new Error("disk on fire");
    });
    prep.set("f1", { prepState: "ready", progress: 100 });
    await toTicket();
    expect(night.state()).toBe("curtain");
    now += CURTAIN_MS;
    night.tick();
    expect(night.state()).toBe("screening");
    expect(screened).toHaveLength(1);
  });
});
