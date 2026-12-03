import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// web/lib/clock.js is a plain JS module (typed by tsconfig.web.json); it needs
// no DOM, so it loads in Node.
interface Clock {
  measure(): void;
  stop(): void;
  onPong(msg: { type: "pong"; clientSentAt: number; serverTime: number }): void;
  now(): number;
  offsetMs(): number;
}
interface ClockModule {
  CLOCK_PINGS: number;
  CLOCK_PING_GAP_MS: number;
  createClock(opts: { send: (msg: unknown) => boolean; onMeasured?: (m: { bestRttMs: number; offsetMs: number; rtts: number[] }) => void }): Clock;
}
const { createClock, CLOCK_PINGS, CLOCK_PING_GAP_MS } = (await import(new URL("../../web/lib/clock.js", import.meta.url).href)) as ClockModule;

describe("clock offset: best RTT of 5 pings", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
  });
  afterEach(() => vi.useRealTimers());

  /** A pong for a ping sent at `sentAt`, answered by a server `skew` ms ahead, with this round trip. */
  const answer = (clock: Clock, sentAt: number, rtt: number, skew: number) => {
    vi.setSystemTime(sentAt + rtt);
    clock.onPong({ type: "pong", clientSentAt: sentAt, serverTime: sentAt + rtt / 2 + skew });
  };

  it("sends 5 pings, one every 300 ms, then stops", () => {
    const sent: unknown[] = [];
    const clock = createClock({ send: (m) => (sent.push(m), true) });
    clock.measure();
    vi.advanceTimersByTime(CLOCK_PING_GAP_MS * 10);
    expect(CLOCK_PINGS).toBe(5);
    expect(CLOCK_PING_GAP_MS).toBe(300);
    expect(sent).toHaveLength(5);
    expect(sent[0]).toMatchObject({ type: "ping" });
  });

  it("doesn't count pings the closed socket couldn't send", () => {
    let open = false;
    let sent = 0;
    const clock = createClock({ send: () => (open ? (sent++, true) : false) });
    clock.measure();
    vi.advanceTimersByTime(CLOCK_PING_GAP_MS * 3);
    open = true;
    vi.advanceTimersByTime(CLOCK_PING_GAP_MS * 10);
    expect(sent).toBe(5);
  });

  it("keeps the offset of the fastest round trip, and reports the round after the 5th pong", () => {
    const measured: { bestRttMs: number; offsetMs: number; rtts: number[] }[] = [];
    const clock = createClock({ send: () => true, onMeasured: (m) => measured.push(m) });
    clock.measure();
    // The 40 ms sample says the server is 500 ms ahead; the slow ones are skewed by queueing.
    answer(clock, 1_000_000, 200, 620);
    expect(clock.offsetMs()).toBe(620); // best so far
    answer(clock, 1_000_300, 40, 500);
    answer(clock, 1_000_600, 90, 540);
    answer(clock, 1_000_900, 300, 700);
    expect(measured).toHaveLength(0);
    answer(clock, 1_001_200, 41, 450);
    expect(clock.offsetMs()).toBe(500);
    expect(measured).toEqual([{ bestRttMs: 40, offsetMs: 500, rtts: [200, 40, 90, 300, 41] }]);
    expect(clock.now()).toBe(Date.now() + 500);
    answer(clock, 1_001_500, 1, 0); // a 6th pong is not part of the round
    expect(clock.offsetMs()).toBe(500);
  });

  it("starts each round fresh: a reconnect is measured again, not compared with the old best", () => {
    const clock = createClock({ send: () => true });
    clock.measure();
    for (let i = 0; i < 5; i++) answer(clock, 1_000_000 + i * 300, 10, 100);
    expect(clock.offsetMs()).toBe(100);
    clock.measure(); // socket reopened on a slower network, server clock moved
    answer(clock, 1_010_000, 120, 2000);
    expect(clock.offsetMs()).toBe(2000);
  });
});
