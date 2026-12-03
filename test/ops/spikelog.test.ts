import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { main, parseSince, summarize } from "../../server/spikelog.js";

const q = (at: number, by: string, filmId: string | null, videoHeight: number) =>
  JSON.stringify({ at, check: "film", event: "quality", by, data: { filmId, videoHeight, videoWidth: 0, positionS: 0 } });
const st = (at: number, by: string, state: string) => JSON.stringify({ at, check: "sync", event: "state", by, data: { state } });

function run(argv: string[], dataDir: string | undefined, now = 10_000_000) {
  const out: string[] = [];
  const err: string[] = [];
  const env = dataDir === undefined ? {} : { DATA_DIR: dataDir };
  const code = main(argv, env, now, (s) => out.push(s), (s) => err.push(s));
  return { code, out: out.join("\n"), err: err.join("\n") };
}

function dataDirWith(text: string | null) {
  const dir = mkdtempSync(path.join(tmpdir(), "spikelog-"));
  if (text !== null) writeFileSync(path.join(dir, "spike-log.jsonl"), text);
  return dir;
}

describe("summarize", () => {
  it("counts the share of samples at the main (tallest) height per person and film", () => {
    const lines = [q(1, "You", "f1", 1080), q(2, "You", "f1", 1080), q(3, "You", "f1", 720), q(4, "You", "f1", 1080)];
    const [row] = summarize(lines.join("\n")).rows;
    expect(row).toMatchObject({ by: "You", filmId: "f1", samples: 4, mainHeight: 1080, mainSamples: 3, mainPct: 75, holds: 0, pass: false });
  });

  it("passes at ≥ 90% main and ≤ 2 holds, fails on a third hold", () => {
    const samples = Array.from({ length: 10 }, (_, i) => q(i + 1, "Jinane", "f1", 1080));
    const two = [...samples, st(20, "Jinane", "hold"), st(21, "Jinane", "hold")];
    expect(summarize(two.join("\n")).rows[0]).toMatchObject({ holds: 2, pass: true });
    const three = [...two, st(22, "Jinane", "hold")];
    expect(summarize(three.join("\n")).rows[0]).toMatchObject({ holds: 3, pass: false });
  });

  it("charges a hold to the film that person last sampled, never to the other person", () => {
    const lines = [q(1, "You", "a", 1080), q(2, "Jinane", "b", 1080), st(3, "You", "hold"), q(4, "You", "c", 1080), st(5, "You", "hold")];
    const rows = summarize(lines.join("\n")).rows;
    const holds = Object.fromEntries(rows.map((r) => [`${r.by}/${r.filmId}`, r.holds]));
    expect(holds).toEqual({ "You/a": 1, "Jinane/b": 0, "You/c": 1 });
  });

  it("ignores samples before a film is loaded (height 0 or no film id) and other states", () => {
    const lines = [q(1, "You", null, 1080), q(2, "You", "f1", 0), st(3, "You", "playing"), q(4, "You", "f1", 720)];
    const rows = summarize(lines.join("\n")).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ samples: 1, holds: 0 });
  });

  it("uses --main when given, so a film that never reached 1080p is not 100% main", () => {
    const lines = [q(1, "You", "f1", 720), q(2, "You", "f1", 720)];
    expect(summarize(lines.join("\n")).rows[0]?.mainPct).toBe(100);
    expect(summarize(lines.join("\n"), { mainHeight: 1080 }).rows[0]?.mainPct).toBe(0);
  });

  it("drops entries before sinceAt and reports unreadable lines by number", () => {
    const text = [q(1, "You", "old", 1080), "{oops", JSON.stringify({ check: "x" }), q(100, "You", "new", 1080)].join("\n");
    const s = summarize(text, { sinceAt: 50 });
    expect(s.rows.map((r) => r.filmId)).toEqual(["new"]);
    expect(s.badLines).toEqual([
      { line: 2, reason: "not JSON" },
      { line: 3, reason: "no timestamp" },
    ]);
  });
});

describe("parseSince", () => {
  it("reads minutes and hours, rejects anything else", () => {
    expect(parseSince("30m")).toBe(1_800_000);
    expect(parseSince("2h")).toBe(7_200_000);
    expect(parseSince("30")).toBeNull();
    expect(parseSince("-1h")).toBeNull();
  });
});

describe("npm run spikelog (main)", () => {
  it("says 'No samples yet' and exits 0 when the log is missing or has no samples", () => {
    const r = run([], dataDirWith(null));
    expect(r.code).toBe(0);
    expect(r.out).toContain("No samples yet");
  });

  it("prints one verdict line per person × film with the Wave 0 target", () => {
    const lines = Array.from({ length: 10 }, (_, i) => q(i * 5000, "You", "tos", 1080));
    const r = run([], dataDirWith(lines.join("\n")));
    expect(r.code).toBe(0);
    expect(r.out).toContain("main rendition ≥ 90%");
    expect(r.out).toMatch(/You · tos: main \(1080p\) 100% of 10 samples .* holds 0 → PASS/);
  });

  it("--json prints schemaVersion 1 and the rows", () => {
    const r = run(["--json"], dataDirWith(q(1, "You", "tos", 1080)));
    const parsed = JSON.parse(r.out);
    expect(parsed.schemaVersion).toBe(1);
    expect(parsed.rows[0].filmId).toBe("tos");
  });

  it("warns on stderr with file:line for unreadable lines; exits 1 only with --strict", () => {
    const dir = dataDirWith(["{bad", q(1, "You", "tos", 1080)].join("\n"));
    const lenient = run([], dir);
    expect(lenient.code).toBe(0);
    expect(lenient.err).toMatch(/spike-log\.jsonl:1: skipped \(not JSON\)/);
    expect(run(["--strict"], dir).code).toBe(1);
  });

  it("exits 2 with usage on an unknown option or a bad value", () => {
    const dir = dataDirWith(null);
    for (const argv of [["--nope"], ["--since", "soon"], ["--main", "big"]]) {
      const r = run(argv, dir);
      expect(r.code).toBe(2);
      expect(r.err).toContain("usage: npm run -s spikelog");
    }
  });

  it("exits 1 naming the path when DATA_DIR does not exist", () => {
    const r = run([], "/nonexistent/our-cinema-data");
    expect(r.code).toBe(1);
    expect(r.err).toContain("DATA_DIR not found: /nonexistent/our-cinema-data");
  });

  it("--since keeps only recent entries", () => {
    const now = 10_000_000;
    const text = [q(now - 3 * 3_600_000, "You", "old", 1080), q(now - 60_000, "You", "new", 1080)].join("\n");
    const r = run(["--json", "--since", "1h"], dataDirWith(text), now);
    expect(JSON.parse(r.out).rows.map((x: { filmId: string }) => x.filmId)).toEqual(["new"]);
  });
});
