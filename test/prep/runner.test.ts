import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ProbeInfo } from "../../server/prep/decide.js";
import type { SpawnFn, SpawnedProcess } from "../../server/prep/process.js";
import { RETENTION_MS } from "../../server/prep/retention.js";
import { createPrepRunner, progressSeconds, subtitleLang } from "../../server/prep/runner.js";
import { createFilmStore, emptyFilmStoreData } from "../../server/store/films.js";

const GiB = 1024 ** 3;
const flush = () => new Promise((r) => setTimeout(r, 5));

const AVI: ProbeInfo = {
  container: "avi",
  videoCodec: "mpeg4",
  audioCodec: "mp3",
  bitrateBps: 2_000_000,
  width: 1280,
  height: 720,
  durationS: 10,
  subtitles: [],
};
const MP4: ProbeInfo = { ...AVI, container: "mov,mp4", videoCodec: "h264", audioCodec: "aac", bitrateBps: 1_000_000 };

interface Call {
  args: string[];
  /** what the phones could have fetched when this ffmpeg started */
  master: string | null;
  mainPlaylist: boolean;
  child: EventEmitter & SpawnedProcess & { stdout: PassThrough; stderr: PassThrough };
}

/** A fake ffmpeg the test finishes by hand. */
function fakeFfmpeg(filmDir: () => string) {
  const calls: Call[] = [];
  const spawn: SpawnFn = (_cmd, args) => {
    const child = new EventEmitter() as Call["child"];
    Object.assign(child, { stdout: new PassThrough(), stderr: new PassThrough(), kill: () => true });
    const master = path.join(filmDir(), "master.m3u8");
    calls.push({
      args: [...args],
      master: existsSync(master) ? readFileSync(master, "utf8") : null,
      mainPlaylist: existsSync(path.join(filmDir(), "main", "index.m3u8")),
      child,
    });
    return child;
  };
  const finish = async (i: number, code = 0) => {
    await waitFor(() => calls.length > i);
    const c = calls[i]!.child;
    if (code !== 0) c.stderr.write("Conversion failed!\n");
    c.stdout.end();
    c.stderr.end();
    c.emit("close", code, null);
    await flush();
  };
  return { spawn, calls, finish };
}

// A time budget, not a poll count: when the real-ffmpeg tests run in
// parallel the machine is busy, and 200 polls (≈1 s) was sometimes too short.
async function waitFor(cond: () => boolean, budgetMs = 10_000): Promise<void> {
  const deadline = Date.now() + budgetMs;
  while (!cond() && Date.now() < deadline) await flush();
  if (!cond()) throw new Error("timed out waiting");
}

let tmp: string;
beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), "oc-runner-"));
  writeFileSync(path.join(tmp, "film.avi"), "not really a film");
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

function setup(probe: ProbeInfo = AVI, free = 100 * GiB) {
  const films = createFilmStore(emptyFilmStoreData());
  const film = films.upsertByHash({ fileHash: "f".repeat(64), sourcePath: path.join(tmp, "film.avi") });
  const preparedDir = path.join(tmp, "prepared");
  const ff = fakeFfmpeg(() => path.join(preparedDir, film.id));
  let freeBytes = free;
  const runner = createPrepRunner({
    films,
    preparedDir,
    capBps: () => 5_500_000,
    spawn: ff.spawn,
    probe: async () => probe,
    freeBytes: async () => freeBytes,
    log: () => {},
  });
  return { films, film, runner, preparedDir, ff, setFree: (n: number) => (freeBytes = n) };
}

describe("progressSeconds", () => {
  it("reads out_time_us, out_time_ms (also µs) and out_time", () => {
    expect(progressSeconds("out_time_us=2500000")).toBe(2.5);
    expect(progressSeconds("out_time_ms=2500000")).toBe(2.5);
    expect(progressSeconds("out_time=00:01:02.500000")).toBe(62.5);
    expect(progressSeconds("out_time_us=N/A")).toBeNull();
    expect(progressSeconds("frame=12")).toBeNull();
  });
});

describe("subtitleLang", () => {
  it("keeps 2-3 letter codes, else und", () => {
    expect(subtitleLang("ENG")).toBe("eng");
    expect(subtitleLang("pt-BR")).toBe("und");
    expect(subtitleLang(null)).toBe("und");
  });
});

// The real-ffmpeg tests run in parallel and load the CPU: keep the test limit
// above waitFor's 10 s budget so a stuck wait reports its own clear error.
describe("createPrepRunner", { timeout: 20_000 }, () => {
  it("writes the up-front playlist and a main-only master before encoding, then both renditions", async () => {
    const { films, film, runner, preparedDir, ff } = setup();
    const r = await runner.prepare(film.id);
    expect(r).toMatchObject({ ok: true, state: "queued" });

    await waitFor(() => ff.calls.length === 1);
    expect(films.get(film.id)!.prepState).toBe("preparing");
    const first = ff.calls[0]!;
    expect(first.args.slice(0, 3)).toEqual(["-progress", "pipe:1", "-nostats"]);
    expect(first.args).toContain("libx264");
    expect(first.mainPlaylist).toBe(true);
    expect(first.master).toContain("main/index.m3u8");
    expect(first.master).not.toContain("720p");

    // progress: 5 of 10 s of the main encode
    first.child.stdout.write("out_time_us=5000000\nprogress=continue\n");
    await flush();
    const p = runner.progress(film.id)!;
    expect(p.step).toBe("main");
    expect(p.stepPercent).toBe(50);
    expect(p.percent).toBeCloseTo(((0.05 + 0.5) / 2.05) * 100, 5);

    await ff.finish(0);
    expect(films.get(film.id)!.renditions).toEqual(["main"]);
    await waitFor(() => ff.calls.length >= 2); // the next step starts asynchronously
    expect(ff.calls[1]!.master).not.toContain("720p");
    await ff.finish(1);
    if (r.ok) await r.done;

    const master = readFileSync(path.join(preparedDir, film.id, "master.m3u8"), "utf8");
    expect(master).toContain("720p/index.m3u8");
    expect(films.get(film.id)).toMatchObject({ prepState: "ready", renditions: ["main", "720p"] });
    expect(runner.progress(film.id)).toBeNull();
  });

  it("writes a repackage's master only once its main rendition is complete", async () => {
    const { film, runner, ff, preparedDir } = setup(MP4);
    await runner.prepare(film.id);
    await waitFor(() => ff.calls.length === 1);
    expect(ff.calls[0]!.args).toContain("copy");
    expect(ff.calls[0]!.master).toBeNull();
    expect(ff.calls[0]!.mainPlaylist).toBe(false);
    await ff.finish(0);
    await waitFor(() => ff.calls.length >= 2); // the next step starts asynchronously
    expect(ff.calls[1]!.master).toContain("main/index.m3u8");
    await ff.finish(1);
    expect(existsSync(path.join(preparedDir, film.id, "720p", "index.m3u8"))).toBe(true);
  });

  it("is idempotent while queued or running, and for a ready film", async () => {
    const { film, runner, ff } = setup();
    const a = await runner.prepare(film.id);
    const b = await runner.prepare(film.id);
    expect(b).toMatchObject({ ok: true });
    await ff.finish(0);
    await ff.finish(1);
    if (a.ok) await a.done;
    expect(await runner.prepare(film.id)).toMatchObject({ ok: true, state: "ready" });
    expect(ff.calls).toHaveLength(2);
  });

  it("marks the film failed and stops after a failed main encode", async () => {
    const { films, film, runner, ff } = setup();
    const r = await runner.prepare(film.id);
    await ff.finish(0, 1);
    if (r.ok) await expect(r.done).rejects.toThrow(/Conversion failed/);
    expect(films.get(film.id)!.prepState).toBe("failed");
    expect(runner.lastError(film.id)).toBe("ffmpeg");
    expect(ff.calls).toHaveLength(1);
  });

  it("refuses to queue under 20 GiB free, and re-checks when the job starts", async () => {
    const { films, film, runner, ff, setFree } = setup(AVI, 19 * GiB);
    expect(await runner.prepare(film.id)).toEqual({ ok: false, reason: "disk-full" });
    expect(films.get(film.id)!.prepState).toBe("none");

    setFree(25 * GiB);
    const other = films.upsertByHash({ fileHash: "e".repeat(64), sourcePath: path.join(tmp, "film.avi") });
    await runner.prepare(other.id);
    const r = await runner.prepare(film.id); // queued behind `other`
    // `other` checks the disk asynchronously: wait until it is past that check
    // (its ffmpeg started) before the disk "fills up", or it gets refused too
    // and the test waits forever for an ffmpeg that never starts.
    await waitFor(() => ff.calls.length >= 1);
    setFree(1 * GiB);
    await ff.finish(0);
    await ff.finish(1);
    if (r.ok) await expect(r.done).rejects.toThrow(/20 GiB/);
    expect(runner.lastError(film.id)).toBe("disk-full");
    expect(ff.calls).toHaveLength(2);
  });

  it("fails a film whose probe says it has no duration", async () => {
    const { films, film, runner } = setup({ ...AVI, durationS: 0 });
    const r = await runner.prepare(film.id);
    if (r.ok) await expect(r.done).rejects.toThrow();
    expect(films.get(film.id)!.prepState).toBe("failed");
    expect(runner.lastError(film.id)).toBe("unknown-duration");
  });

  it("recover() fails films a restart left preparing, and forgets ready copies that are gone", () => {
    const { films, film, runner } = setup();
    const gone = films.upsertByHash({ fileHash: "1".repeat(64), sourcePath: "/x" });
    films.setPrepState(film.id, "preparing", ["main"]);
    films.setPrepState(gone.id, "ready", ["main", "720p"]);
    runner.recover();
    expect(films.get(film.id)!.prepState).toBe("failed");
    expect(runner.lastError(film.id)).toBe("interrupted");
    expect(films.get(gone.id)).toMatchObject({ prepState: "none", renditions: [] });
  });
});

describe("sweepRetention", () => {
  it("deletes old prepared copies only, never the original or kept films", async () => {
    const { films, film, runner, preparedDir } = setup();
    const kept = films.upsertByHash({ fileHash: "2".repeat(64), sourcePath: path.join(tmp, "film.avi") });
    for (const f of [film, kept]) {
      mkdirSync(path.join(preparedDir, f.id, "main"), { recursive: true });
      writeFileSync(path.join(preparedDir, f.id, "master.m3u8"), "#EXTM3U\n");
      films.setPrepState(f.id, "ready", ["main", "720p"]);
      films.markNight(f.id, 1_000);
    }
    films.setKeep(kept.id, true);

    expect(await runner.sweepRetention(1_000 + RETENTION_MS - 1)).toEqual([]);
    expect(await runner.sweepRetention(1_000 + RETENTION_MS)).toEqual([film.id]);
    expect(existsSync(path.join(preparedDir, film.id))).toBe(false);
    expect(existsSync(path.join(preparedDir, kept.id))).toBe(true);
    expect(existsSync(path.join(tmp, "film.avi"))).toBe(true);
    expect(films.get(film.id)).toMatchObject({ prepState: "none", renditions: [] });
  });
});
