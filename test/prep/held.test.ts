import { describe, expect, it } from "vitest";
import { HOLD_SEGMENT_POLL_MS, HOLD_SEGMENT_TIMEOUT_MS, waitForSegment } from "../../server/prep/held.js";

/** A fake world: a clock moved only by sleep(), a file that appears at a given time. */
function world(opts: { appearsAtMs?: number; preparingUntilMs?: number; asyncExists?: boolean } = {}) {
  let now = 0;
  const sleeps: number[] = [];
  const checkedAt: number[] = [];
  const present = () => opts.appearsAtMs !== undefined && now >= opts.appearsAtMs;
  return {
    sleeps,
    checkedAt,
    elapsed: () => now,
    deps: {
      exists: (path: string) => {
        expect(path).toBe("prepared/f1/main/seg_00042.m4s");
        checkedAt.push(now);
        return opts.asyncExists ? Promise.resolve(present()) : present();
      },
      isPreparing: () => opts.preparingUntilMs === undefined || now < opts.preparingUntilMs,
      sleep: async (ms: number) => {
        sleeps.push(ms);
        now += ms;
      },
      now: () => now,
    },
  };
}

const SEG = "prepared/f1/main/seg_00042.m4s";

// Design doc D6: a request for a segment that is not written yet is held for
// up to 20 s while the film is preparing, then the phone goes to HOLD.
describe("waitForSegment", () => {
  it("uses the approved timeout", () => {
    expect(HOLD_SEGMENT_TIMEOUT_MS).toBe(20_000);
    expect(HOLD_SEGMENT_POLL_MS).toBeLessThan(HOLD_SEGMENT_TIMEOUT_MS);
  });

  it("serves a segment that already exists without sleeping", async () => {
    const w = world({ appearsAtMs: 0 });
    expect(await waitForSegment(SEG, w.deps)).toBe("ready");
    expect(w.sleeps).toEqual([]);
  });

  it("does not hold when the film is not preparing", async () => {
    const w = world({ preparingUntilMs: 0 });
    expect(await waitForSegment(SEG, w.deps)).toBe("missing");
    expect(w.sleeps).toEqual([]);
  });

  it.each([
    // [appears at, poll interval, result, elapsed when answered]
    [1_000, 250, "ready", 1_000],
    [19_900, 250, "ready", 20_000], // 19.9 s: caught by the last check, at the deadline
    [19_900, 100, "ready", 19_900],
    [19_900, 3_000, "ready", 20_000], // a coarse poll still checks at the deadline
    [20_000, 250, "ready", 20_000], // exactly at the deadline counts
    [20_100, 250, "timeout", 20_000], // 20.1 s: too late
    [20_100, 100, "timeout", 20_000],
    [undefined, 250, "timeout", 20_000], // never appears
  ] as const)("segment at %s ms, poll %i ms -> %s after %i ms", async (appearsAtMs, pollMs, result, elapsed) => {
    const w = world({ appearsAtMs });
    expect(await waitForSegment(SEG, { ...w.deps, pollMs })).toBe(result);
    expect(w.elapsed()).toBe(elapsed);
  });

  it("never sleeps past the deadline", async () => {
    const w = world();
    await waitForSegment(SEG, { ...w.deps, pollMs: 3_000 });
    expect(w.sleeps.reduce((a, b) => a + b, 0)).toBe(20_000);
    expect(w.sleeps.at(-1)).toBe(2_000);
    expect(w.checkedAt.at(-1)).toBe(20_000);
  });

  it("stops holding as soon as the prep stops (e.g. ffmpeg failed)", async () => {
    const w = world({ preparingUntilMs: 5_000 });
    expect(await waitForSegment(SEG, { ...w.deps, pollMs: 1_000 })).toBe("missing");
    expect(w.elapsed()).toBe(5_000);
  });

  it("works with an async exists()", async () => {
    const w = world({ appearsAtMs: 2_000, asyncExists: true });
    expect(await waitForSegment(SEG, w.deps)).toBe("ready");
  });

  it("honours an injected timeout", async () => {
    const w = world();
    expect(await waitForSegment(SEG, { ...w.deps, timeoutMs: 1_000, pollMs: 300 })).toBe("timeout");
    expect(w.sleeps).toEqual([300, 300, 300, 100]);
  });
});
