import { describe, expect, it } from "vitest";
import { MIN_FREE_BYTES, RETENTION_DAYS, RETENTION_MS, canStartPrep, filmsToDelete } from "../../server/prep/retention.js";
import type { Film } from "../../server/store/films.js";

const DAY = 24 * 60 * 60 * 1000;
const NOW = 1_800_000_000_000;

const film = (over: Partial<Film> = {}): Film => ({
  id: "f",
  fileHash: "f".repeat(64),
  sourcePath: "/media/f.mkv",
  prepState: "ready",
  renditions: ["main", "720p"],
  keep: false,
  lastNightAt: NOW - 20 * DAY,
  ...over,
});

// Design doc D7: delete a prepared copy 14 days after the film's last night
// unless keep is true; originals are never touched.
describe("filmsToDelete", () => {
  it("uses the approved retention", () => {
    expect(RETENTION_DAYS).toBe(14);
    expect(RETENTION_MS).toBe(14 * DAY);
  });

  it.each<[string, Partial<Film>, boolean]>([
    ["watched 20 days ago", {}, true],
    ["watched exactly 14 days ago", { lastNightAt: NOW - 14 * DAY }, true],
    ["watched 1 ms short of 14 days ago", { lastNightAt: NOW - 14 * DAY + 1 }, false],
    ["watched yesterday", { lastNightAt: NOW - DAY }, false],
    ["keep=true, watched a year ago", { keep: true, lastNightAt: NOW - 365 * DAY }, false],
    ["never watched (lastNightAt null)", { lastNightAt: null }, false],
    ["never watched, keep=false, nothing else", { lastNightAt: null, keep: false, renditions: [] }, false],
    ["being prepared again for a new night", { prepState: "preparing", renditions: ["main"] }, false],
    ["queued again for a new night", { prepState: "queued" }, false],
    ["failed prep that left a rendition behind", { prepState: "failed", renditions: ["main"] }, true],
    ["failed prep with nothing listed (partial files may exist)", { prepState: "failed", renditions: [] }, true],
    ["already deleted (state none, no renditions)", { prepState: "none", renditions: [] }, false],
  ])("%s -> %s", (_name, over, deleted) => {
    expect(filmsToDelete([film(over)], NOW)).toHaveLength(deleted ? 1 : 0);
  });

  it("returns only the films to delete, in order, as the same objects", () => {
    const a = film({ id: "a" });
    const b = film({ id: "b", keep: true });
    const c = film({ id: "c", lastNightAt: NOW - 15 * DAY });
    const out = filmsToDelete([a, b, c], NOW);
    expect(out.map((f) => f.id)).toEqual(["a", "c"]);
    expect(out[0]).toBe(a);
  });

  it("does not change the films it is given (originals untouched)", () => {
    const a = film();
    const before = JSON.stringify(a);
    filmsToDelete([a], NOW);
    expect(JSON.stringify(a)).toBe(before);
  });
});

// D7: refuse to start a conversion with under 20 GB free.
describe("canStartPrep", () => {
  const GIB = 1024 ** 3;

  it("uses the approved threshold (20 GiB)", () => {
    expect(MIN_FREE_BYTES).toBe(20 * GIB);
  });

  it.each([
    [20 * GIB, true], // exactly 20 GB
    [20 * GIB + 1, true],
    [20 * GIB - 1, false],
    [500 * GIB, true],
    [0, false],
    [-1, false],
    [Number.NaN, false],
    [Number.POSITIVE_INFINITY, false],
  ])("%s free bytes -> %s", (free, ok) => {
    expect(canStartPrep(free)).toBe(ok);
  });
});
