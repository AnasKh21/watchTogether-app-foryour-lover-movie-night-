import { describe, expect, it } from "vitest";
import {
  DRIFT_SEEK_THRESHOLD_MS,
  HOLD_BUFFER_S,
  RESUME_BUFFER_S,
  SEEK_COOLDOWN_MS,
  SELF_SEEK_GRACE_MS,
  createDriftState,
  decideDrift,
  shouldEnterHold,
  canLeaveHold,
} from "../../server/room/rules.js";

// Eng review R1 + R7: never change playbackRate; seek only when drift is
// >= 500 ms in 2 consecutive reports, at most once per 30 s, aiming ahead by
// the phone's own measured seek latency.
describe("decideDrift", () => {
  const report = (driftMs: number, nowMs: number) => ({
    driftMs,
    nowMs,
    expectedPositionS: 600,
    seekLatencyMs: 250,
  });

  it("uses the approved thresholds", () => {
    expect(DRIFT_SEEK_THRESHOLD_MS).toBe(500);
    expect(SEEK_COOLDOWN_MS).toBe(30_000);
  });

  it("does nothing below the threshold, however many reports arrive", () => {
    const s = createDriftState();
    for (let t = 0; t < 10; t++) {
      expect(decideDrift(s, report(499, t * 5000)).action).toBe("none");
    }
  });

  it("does not seek on a single noisy report over the threshold", () => {
    const s = createDriftState();
    expect(decideDrift(s, report(800, 0)).action).toBe("none");
  });

  it("seeks on the second consecutive report over the threshold, aiming ahead by seek latency", () => {
    const s = createDriftState();
    decideDrift(s, report(600, 0));
    const d = decideDrift(s, report(-650, 5000));
    expect(d).toEqual({ action: "seek", toPositionS: 600.25 });
  });

  it("resets the streak when a report comes back under the threshold", () => {
    const s = createDriftState();
    decideDrift(s, report(600, 0));
    decideDrift(s, report(100, 5000));
    expect(decideDrift(s, report(600, 10_000)).action).toBe("none");
  });

  it("allows at most one corrective seek per 30 s", () => {
    const s = createDriftState();
    decideDrift(s, report(600, 0));
    expect(decideDrift(s, report(600, 5000)).action).toBe("seek");
    decideDrift(s, report(600, 10_000));
    expect(decideDrift(s, report(600, 15_000)).action).toBe("none");
    decideDrift(s, report(600, 30_000));
    expect(decideDrift(s, report(600, 35_000)).action).toBe("seek");
  });

  it("never returns a rate change", () => {
    const s = createDriftState();
    for (const drift of [0, 120, 499, 500, 2000, -3000]) {
      const d = decideDrift(s, report(drift, 0));
      expect(["none", "seek"]).toContain(d.action);
      expect(d).not.toHaveProperty("rate");
    }
  });
});

// Design: HOLD when either side has < 2 s buffered; auto-resume at >= 5 s
// for both. Eng review Q2: ignore the hold rule for 3 s after a
// self-initiated seek.
describe("hold rules", () => {
  it("uses the approved bounds", () => {
    expect(HOLD_BUFFER_S).toBe(2);
    expect(RESUME_BUFFER_S).toBe(5);
    expect(SELF_SEEK_GRACE_MS).toBe(3000);
  });

  it("enters HOLD when a phone has under 2 s buffered", () => {
    expect(shouldEnterHold({ bufferedAheadS: 1.9, nowMs: 10_000, lastSelfSeekAtMs: null })).toBe(true);
    expect(shouldEnterHold({ bufferedAheadS: 2, nowMs: 10_000, lastSelfSeekAtMs: null })).toBe(false);
  });

  it("ignores a low buffer for 3 s after the app's own seek", () => {
    expect(shouldEnterHold({ bufferedAheadS: 0, nowMs: 12_999, lastSelfSeekAtMs: 10_000 })).toBe(false);
    expect(shouldEnterHold({ bufferedAheadS: 0, nowMs: 13_000, lastSelfSeekAtMs: 10_000 })).toBe(true);
  });

  it("leaves HOLD only when both phones have at least 5 s buffered", () => {
    expect(canLeaveHold([5, 5])).toBe(true);
    expect(canLeaveHold([5, 4.9])).toBe(false);
    expect(canLeaveHold([])).toBe(false);
  });
});
