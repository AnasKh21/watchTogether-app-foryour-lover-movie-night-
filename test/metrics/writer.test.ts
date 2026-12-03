import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { MetricsEvent } from "../../server/metrics/events.js";
import {
  MAX_PENDING_PER_FILE,
  UNATTACHED_ROTATE_BYTES,
  createMetricsWriter,
  type MetricsFs,
} from "../../server/metrics/writer.js";

const NIGHT_A = "nightaaaa1";
const NIGHT_B = "nightbbbb2";

let root: string;
let dir: string;
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "oc-metrics-"));
  dir = path.join(root, "metrics");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const ev = (nightId: string | null, n: number): MetricsEvent => ({ at: 1000 + n, nightId, event: "drift", personId: "me", ms: n, corrected: false });
const lines = (file: string) =>
  readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as Record<string, unknown>);

/** A real fs whose appends finish in a scrambled order, unless the writer serialises them. */
function slowFs(): MetricsFs & { maxInFlight: Map<string, number> } {
  const inFlight = new Map<string, number>();
  const maxInFlight = new Map<string, number>();
  let n = 0;
  const real = (async () => (await import("node:fs")).promises)();
  return {
    maxInFlight,
    async appendFile(file, data, options) {
      const now = (inFlight.get(file) ?? 0) + 1;
      inFlight.set(file, now);
      maxInFlight.set(file, Math.max(maxInFlight.get(file) ?? 0, now));
      // later calls tend to finish first
      await new Promise((r) => setTimeout(r, (7 * ++n) % 5));
      await (await real).appendFile(file, data, options);
      inFlight.set(file, inFlight.get(file)! - 1);
    },
    mkdir: async (d, o) => (await real).mkdir(d, o),
    chmod: async (f, m) => (await real).chmod(f, m),
    stat: async (f) => (await real).stat(f),
    rename: async (a, b) => (await real).rename(a, b),
  };
}

describe("metrics writer: files and lines", () => {
  it("writes one JSON line per event to <dir>/<nightId>.jsonl, with at, event and nightId first", async () => {
    const w = createMetricsWriter({ dir });
    w.write({ at: 5, nightId: NIGHT_A, event: "hold", reason: "buffer", personId: "her", positionS: 12.5 });
    await w.flush();
    const raw = readFileSync(path.join(dir, `${NIGHT_A}.jsonl`), "utf8");
    expect(raw).toBe(`{"at":5,"event":"hold","nightId":"${NIGHT_A}","reason":"buffer","personId":"her","positionS":12.5}\n`);
  });

  it("sends events with no night to unattached.jsonl, with nightId null", async () => {
    const w = createMetricsWriter({ dir });
    w.write(ev(null, 1));
    await w.flush();
    expect(lines(path.join(dir, "unattached.jsonl"))).toEqual([{ at: 1001, event: "drift", nightId: null, personId: "me", ms: 1, corrected: false }]);
  });

  it("never builds a path from a malformed night id (it goes to unattached.jsonl)", async () => {
    const w = createMetricsWriter({ dir });
    w.write(ev("../../evil", 1));
    w.write(ev("n1", 2));
    await w.flush();
    expect(readdirSync(dir)).toEqual(["unattached.jsonl"]);
    expect(lines(path.join(dir, "unattached.jsonl")).map((l) => l.nightId)).toEqual(["../../evil", "n1"]);
    expect(readdirSync(root)).toEqual(["metrics"]);
  });

  it("creates the folder 0700 and the files 0600", async () => {
    const w = createMetricsWriter({ dir });
    w.write(ev(NIGHT_A, 1));
    w.write(ev(null, 2));
    await w.flush();
    expect(statSync(dir).mode & 0o777).toBe(0o700);
    expect(statSync(path.join(dir, `${NIGHT_A}.jsonl`)).mode & 0o777).toBe(0o600);
    expect(statSync(path.join(dir, "unattached.jsonl")).mode & 0o777).toBe(0o600);
  });

  it("tightens an existing metrics folder to 0700", async () => {
    mkdirSync(dir, { mode: 0o755 });
    const w = createMetricsWriter({ dir });
    w.write(ev(NIGHT_A, 1));
    await w.flush();
    expect(statSync(dir).mode & 0o777).toBe(0o700);
  });
});

describe("metrics writer: one ordered queue per file", () => {
  it("keeps every line in write order under many concurrent appends, one append in flight per file", async () => {
    const fs = slowFs();
    const w = createMetricsWriter({ dir, fs });
    for (let i = 0; i < 200; i++) {
      w.write(ev(NIGHT_A, i));
      w.write(ev(NIGHT_B, i));
      w.write(ev(null, i));
    }
    await w.flush();
    for (const name of [`${NIGHT_A}.jsonl`, `${NIGHT_B}.jsonl`, "unattached.jsonl"]) {
      const got = lines(path.join(dir, name)).map((l) => l.ms);
      expect(got).toEqual([...Array(200).keys()]);
      expect(fs.maxInFlight.get(path.join(dir, name))).toBe(1);
    }
  });

  it("returns before the disk does (never blocks the tick)", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const appended: string[] = [];
    const fs: MetricsFs = {
      appendFile: async (_f, data) => {
        await gate;
        appended.push(data);
      },
      mkdir: async () => undefined,
      chmod: async () => {},
      stat: async () => ({ size: 0 }),
      rename: async () => {},
    };
    const w = createMetricsWriter({ dir, fs });
    const t0 = performance.now();
    for (let i = 0; i < 1000; i++) w.write(ev(NIGHT_A, i));
    expect(performance.now() - t0).toBeLessThan(250);
    expect(appended).toEqual([]);
    release();
    await w.flush();
    expect(appended).toHaveLength(1000);
  });

  it("drops (and counts) lines beyond the pending cap while the disk is stuck", async () => {
    const fs: MetricsFs = {
      appendFile: () => new Promise(() => {}), // never answers
      mkdir: async () => undefined,
      chmod: async () => {},
      stat: async () => ({ size: 0 }),
      rename: async () => {},
    };
    const w = createMetricsWriter({ dir, fs, maxPendingPerFile: 3 });
    for (let i = 0; i < 10; i++) w.write(ev(NIGHT_A, i));
    expect(w.droppedCount(NIGHT_A)).toBe(7);
    expect(MAX_PENDING_PER_FILE).toBe(10_000);
  });
});

describe("metrics writer: failures", () => {
  function failingFs(how: "throw" | "reject", code = "ENOSPC"): MetricsFs & { calls: number } {
    const err = Object.assign(new Error(`${code}: no space left on device`), { code });
    const fs = {
      calls: 0,
      appendFile(): Promise<void> {
        fs.calls++;
        if (how === "throw") throw err;
        return Promise.reject(err);
      },
      mkdir: async () => undefined,
      chmod: async () => {},
      stat: async () => ({ size: 0 }),
      rename: async () => {},
    };
    return fs;
  }

  for (const how of ["throw", "reject"] as const) {
    it(`a fs that ${how}s never reaches the caller; every lost event is counted`, async () => {
      const logged: string[] = [];
      const w = createMetricsWriter({ dir, fs: failingFs(how), log: (l) => logged.push(l) });
      expect(() => {
        for (let i = 0; i < 5; i++) w.write(ev(NIGHT_A, i));
        w.write(ev(null, 9));
      }).not.toThrow();
      await w.flush();
      expect(w.droppedCount(NIGHT_A)).toBe(5);
      expect(w.droppedCount(null)).toBe(1);
      expect(w.droppedCount(NIGHT_B)).toBe(0);
    });
  }

  it("logs the first failure per file once, with the path and the errno", async () => {
    const logged: string[] = [];
    const w = createMetricsWriter({ dir, fs: failingFs("reject", "EACCES"), log: (l) => logged.push(l) });
    for (let i = 0; i < 4; i++) w.write(ev(NIGHT_A, i));
    for (let i = 0; i < 3; i++) w.write(ev(NIGHT_B, i));
    await w.flush();
    expect(logged).toHaveLength(2);
    expect(logged[0]).toContain(path.join(dir, `${NIGHT_A}.jsonl`));
    expect(logged[0]).toContain("EACCES");
    expect(logged[1]).toContain(path.join(dir, `${NIGHT_B}.jsonl`));
    w.write(ev(NIGHT_A, 9));
    await w.flush();
    expect(logged).toHaveLength(2);
    expect(w.droppedCount(NIGHT_A)).toBe(5);
  });

  it("keeps writing after a failed append (one bad line does not stop the queue)", async () => {
    const real = (await import("node:fs")).promises;
    let fail = true;
    const fs: MetricsFs = {
      appendFile: (f, d, o) => (fail ? ((fail = false), Promise.reject(Object.assign(new Error("EIO"), { code: "EIO" }))) : real.appendFile(f, d, o)),
      mkdir: (d, o) => real.mkdir(d, o),
      chmod: (f, m) => real.chmod(f, m),
      stat: (f) => real.stat(f),
      rename: (a, b) => real.rename(a, b),
    };
    const w = createMetricsWriter({ dir, fs, log: () => {} });
    for (let i = 0; i < 3; i++) w.write(ev(NIGHT_A, i));
    await w.flush();
    expect(lines(path.join(dir, `${NIGHT_A}.jsonl`)).map((l) => l.ms)).toEqual([1, 2]);
    expect(w.droppedCount(NIGHT_A)).toBe(1);
  });

  it("a folder it cannot create drops the event and tries again next time", async () => {
    const real = (await import("node:fs")).promises;
    let mkdirFails = true;
    const fs: MetricsFs = {
      appendFile: (f, d, o) => real.appendFile(f, d, o),
      mkdir: (d, o) => (mkdirFails ? ((mkdirFails = false), Promise.reject(Object.assign(new Error("EACCES"), { code: "EACCES" }))) : real.mkdir(d, o)),
      chmod: (f, m) => real.chmod(f, m),
      stat: (f) => real.stat(f),
      rename: (a, b) => real.rename(a, b),
    };
    const logged: string[] = [];
    const w = createMetricsWriter({ dir, fs, log: (l) => logged.push(l) });
    w.write(ev(NIGHT_A, 0));
    await w.flush();
    w.write(ev(NIGHT_A, 1));
    await w.flush();
    expect(w.droppedCount(NIGHT_A)).toBe(1);
    expect(logged[0]).toContain("EACCES");
    expect(lines(path.join(dir, `${NIGHT_A}.jsonl`)).map((l) => l.ms)).toEqual([1]);
  });

  it("an event that can't be serialised is dropped and counted, not thrown", async () => {
    const w = createMetricsWriter({ dir });
    const bad = { ...ev(NIGHT_A, 0), ms: 10n } as unknown as MetricsEvent;
    expect(() => w.write(bad)).not.toThrow();
    await w.flush();
    expect(w.droppedCount(NIGHT_A)).toBe(1);
  });
});

describe("metrics writer: unattached.jsonl rotation", () => {
  it("rotates at the threshold (10 MB by default) to unattached-<timestamp>.jsonl, keeping every line", async () => {
    expect(UNATTACHED_ROTATE_BYTES).toBe(10 * 1024 * 1024);
    let clock = Date.UTC(2026, 11, 3, 21, 0, 0);
    const w = createMetricsWriter({ dir, rotateBytes: 300, now: () => (clock += 1000) });
    for (let i = 0; i < 20; i++) w.write(ev(null, i));
    w.write(ev(NIGHT_A, 99)); // night files never rotate
    await w.flush();

    const files = readdirSync(dir).sort();
    const rotated = files.filter((f) => /^unattached-\d{8}T\d{9}Z\.jsonl$/.test(f));
    expect(rotated.length).toBeGreaterThanOrEqual(2);
    expect(files).toContain("unattached.jsonl");
    expect(files).toContain(`${NIGHT_A}.jsonl`);
    for (const f of [...rotated, "unattached.jsonl"]) expect(statSync(path.join(dir, f)).size).toBeLessThanOrEqual(300);
    const all = [...rotated, "unattached.jsonl"].flatMap((f) => lines(path.join(dir, f)).map((l) => l.ms));
    expect(all).toEqual([...Array(20).keys()]);
  });

  it("two rotations in the same millisecond never overwrite each other", async () => {
    const w = createMetricsWriter({ dir, rotateBytes: 80, now: () => 0 });
    for (let i = 0; i < 6; i++) w.write(ev(null, i));
    await w.flush();
    const all = readdirSync(dir)
      .sort()
      .flatMap((f) => lines(path.join(dir, f)).map((l) => l.ms));
    expect(all.sort()).toEqual([0, 1, 2, 3, 4, 5]);
  });
});

describe("metrics writer: after a server restart", () => {
  it("appends to tonight's existing file instead of starting it again", async () => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, `${NIGHT_A}.jsonl`), `{"at":1,"event":"ticket","nightId":"${NIGHT_A}"}\n`);
    const w = createMetricsWriter({ dir });
    w.write(ev(NIGHT_A, 1));
    await w.flush();
    expect(lines(path.join(dir, `${NIGHT_A}.jsonl`)).map((l) => l.event)).toEqual(["ticket", "drift"]);
  });

  it("counts the bytes unattached.jsonl already has, so rotation carries over", async () => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "unattached.jsonl"), "x".repeat(250) + "\n");
    const w = createMetricsWriter({ dir, rotateBytes: 300 });
    w.write(ev(null, 1));
    await w.flush();
    const files = readdirSync(dir);
    expect(files).toHaveLength(2);
    expect(lines(path.join(dir, "unattached.jsonl")).map((l) => l.ms)).toEqual([1]);
  });
});
