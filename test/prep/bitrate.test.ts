import { describe, expect, it } from "vitest";
import {
  CAMERA_BUDGET_BPS,
  LOW_RENDITION_PERCENT,
  MIN_CAP_BPS,
  UPLOAD_SHARE_PERCENT,
  bitrateCapBps,
  lowRenditionBps,
} from "../../server/prep/bitrate.js";

// Design doc D3: cap = 70% of measured upload - 1.5 Mbps camera budget,
// floored at 1.5 Mbps. D4: the 720p rendition gets 50% of the cap.
describe("bitrateCapBps", () => {
  it("uses the approved numbers", () => {
    expect(UPLOAD_SHARE_PERCENT).toBe(70);
    expect(CAMERA_BUDGET_BPS).toBe(1_500_000);
    expect(MIN_CAP_BPS).toBe(1_500_000);
    expect(LOW_RENDITION_PERCENT).toBe(50);
  });

  it.each([
    [10_000_000, 5_500_000], // the design doc's example
    [20_000_000, 12_500_000],
    [100_000_000, 68_500_000],
    [7_000_000, 3_400_000],
    [4_300_000, 1_510_000], // just above the floor
    [4_285_715, 1_500_000], // lands on the floor
    [3_000_000, 1_500_000], // 0.6 Mbps after the camera: floored
    [1_000_000, 1_500_000], // would be negative: floored
  ])("upload %i bps -> cap %i bps", (up, cap) => {
    expect(bitrateCapBps(up)).toBe(cap);
  });

  it.each([0, -5, Number.NaN, Number.POSITIVE_INFINITY])("an unusable measurement (%s) gets the floor", (up) => {
    expect(bitrateCapBps(up)).toBe(MIN_CAP_BPS);
  });

  it("returns whole bits per second", () => {
    for (const up of [3_333_333, 9_876_543, 12_345_678]) expect(Number.isInteger(bitrateCapBps(up))).toBe(true);
  });
});

describe("lowRenditionBps", () => {
  it.each([
    [5_500_000, 2_750_000],
    [MIN_CAP_BPS, 750_000],
    [1_500_001, 750_000],
  ])("cap %i -> 720p %i", (cap, low) => {
    expect(lowRenditionBps(cap)).toBe(low);
  });
});
