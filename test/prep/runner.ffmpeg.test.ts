// Real ffmpeg: a 12 s clip through probe + the full plan. Skipped only when
// ffmpeg/ffprobe are not installed.

import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MIN_CAP_BPS } from "../../server/prep/bitrate.js";
import { probeFile } from "../../server/prep/probe.js";
import { createPrepRunner } from "../../server/prep/runner.js";
import { createFilmStore, emptyFilmStoreData } from "../../server/store/films.js";

const hasFfmpeg = ["ffmpeg", "ffprobe"].every((b) => spawnSync(b, ["-version"], { stdio: "ignore" }).status === 0);
const GiB = 1024 ** 3;

function makeClip(file: string, codecArgs: string[]): void {
  const r = spawnSync("ffmpeg", [
    "-v", "error", "-y",
    "-f", "lavfi", "-i", "testsrc=size=640x360:rate=24",
    "-f", "lavfi", "-i", "sine=frequency=440",
    "-t", "12",
    ...codecArgs,
    file,
  ]);
  if (r.status !== 0) throw new Error(`could not make test clip: ${r.stderr}`);
}

describe.skipIf(!hasFfmpeg)("prep runner with real ffmpeg", () => {
  let tmp: string;
  const stepMs: Record<string, Record<string, number>> = {};

  beforeAll(() => {
    tmp = mkdtempSync(path.join(tmpdir(), "oc-prep-"));
    // MPEG-4 Part 2 video in MP4, exactly 12.000 s: transcoded (video codec)
    makeClip(path.join(tmp, "old.mp4"), ["-c:v", "mpeg4", "-q:v", "5", "-c:a", "aac"]);
    // the same in AVI with MP3: AVI counts one more frame (12.04 s)
    makeClip(path.join(tmp, "old.avi"), ["-c:v", "mpeg4", "-q:v", "5", "-c:a", "libmp3lame"]);
    // an MKV with an embedded English SRT, plus a French .srt next to it
    const srt = "1\n00:00:01,000 --> 00:00:02,500\nHello there\n\n";
    writeFileSync(path.join(tmp, "en.srt"), srt);
    writeFileSync(path.join(tmp, "subbed.fr.srt"), srt.replace("Hello there", "Bonjour"));
    const r = spawnSync("ffmpeg", [
      "-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=320x180:rate=24", "-f", "lavfi", "-i", "sine",
      "-i", path.join(tmp, "en.srt"), "-t", "4", "-map", "0", "-map", "1", "-map", "2",
      "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-c:s", "srt", "-metadata:s:s:0", "language=eng",
      path.join(tmp, "subbed.mkv"),
    ]);
    if (r.status !== 0) throw new Error(String(r.stderr));
    // H.264/AAC in MP4, far under the 1.5 Mbps cap, a keyframe every 2 s: repackaged
    makeClip(path.join(tmp, "new.mp4"), ["-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "veryfast", "-crf", "30", "-g", "48", "-c:a", "aac", "-b:a", "96k"]);
  });
  afterAll(() => rmSync(tmp, { recursive: true, force: true }));

  function setup(extra: Partial<Parameters<typeof createPrepRunner>[0]> = {}) {
    const films = createFilmStore(emptyFilmStoreData());
    const preparedDir = path.join(tmp, "prepared");
    const started: Record<string, number> = {};
    const runner = createPrepRunner({
      films,
      preparedDir,
      capBps: () => MIN_CAP_BPS,
      freeBytes: async () => 100 * GiB,
      log: () => {},
      onStep: (id, step, phase) => {
        if (phase === "start") started[`${id}/${step}`] = performance.now();
        else (stepMs[id] ??= {})[step] = performance.now() - started[`${id}/${step}`]!;
      },
      ...extra,
    });
    return { films, runner, preparedDir };
  }

  it("probes the clip", async () => {
    const p = await probeFile(path.join(tmp, "old.mp4"));
    expect(p).toMatchObject({ videoCodec: "mpeg4", audioCodec: "aac", width: 640, height: 360, durationS: 12 });
  });

  /** segment names and durations from a media playlist */
  const segmentsOf = (m3u8: string) =>
    [...m3u8.matchAll(/#EXTINF:([\d.]+),\n(\S+)/g)].map((m) => ({ name: m[2]!, seconds: Number(m[1]) }));

  it("transcodes: up-front playlist, 3 segments of 4 s, both renditions, ready", async () => {
    const { films, runner, preparedDir } = setup();
    const film = films.upsertByHash({ fileHash: "a".repeat(64), sourcePath: path.join(tmp, "old.mp4") });
    const r = await runner.prepare(film.id);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    await r.done;

    const dir = path.join(preparedDir, film.id);
    const master = readFileSync(path.join(dir, "master.m3u8"), "utf8");
    expect(master).toContain("main/index.m3u8");
    expect(master).toContain("720p/index.m3u8");

    for (const rendition of ["main", "720p"]) {
      const media = readFileSync(path.join(dir, rendition, "index.m3u8"), "utf8");
      const segs = media.split("\n").filter((l) => l.endsWith(".m4s"));
      expect(segs).toEqual(["seg_00000.m4s", "seg_00001.m4s", "seg_00002.m4s"]);
      expect(media.match(/#EXTINF:4\.000,/g)).toHaveLength(3);
      for (const f of ["init.mp4", ...segs]) expect(existsSync(path.join(dir, rendition, f)), `${rendition}/${f}`).toBe(true);
      // ffmpeg cut where our up-front playlist says: its own side playlist agrees
      const side = segmentsOf(readFileSync(path.join(dir, rendition, "ffmpeg.m3u8"), "utf8"));
      expect(side.map((s) => s.name)).toEqual(segs);
      for (const s of side) expect(s.seconds).toBeCloseTo(4, 1);
    }
    expect(films.get(film.id)).toMatchObject({ prepState: "ready", renditions: ["main", "720p"] });
    expect(runner.progress(film.id)).toBeNull();
  }, 120_000);

  it("cuts an AVI exactly where the up-front playlist says, tiny last segment included", async () => {
    const { films, runner, preparedDir } = setup();
    const film = films.upsertByHash({ fileHash: "c".repeat(64), sourcePath: path.join(tmp, "old.avi") });
    const r = await runner.prepare(film.id);
    if (!r.ok) throw new Error(r.reason);
    await r.done;
    const dir = path.join(preparedDir, film.id, "main");
    const ours = segmentsOf(readFileSync(path.join(dir, "index.m3u8"), "utf8"));
    const theirs = segmentsOf(readFileSync(path.join(dir, "ffmpeg.m3u8"), "utf8"));
    expect(theirs.map((s) => s.name)).toEqual(ours.map((s) => s.name));
    theirs.forEach((s, i) => expect(Math.abs(s.seconds - ours[i]!.seconds)).toBeLessThan(0.01));
    for (const s of ours) expect(existsSync(path.join(dir, s.name))).toBe(true);
  }, 120_000);

  it("repackages an H.264/AAC MP4 under the cap, its main step faster than an encode", async () => {
    const { films, runner, preparedDir } = setup();
    const film = films.upsertByHash({ fileHash: "b".repeat(64), sourcePath: path.join(tmp, "new.mp4") });
    const r = await runner.prepare(film.id);
    if (!r.ok) throw new Error(r.reason);
    await r.done;

    const dir = path.join(preparedDir, film.id);
    const main = readFileSync(path.join(dir, "main", "index.m3u8"), "utf8");
    expect(main).toContain("#EXT-X-ENDLIST");
    expect(main).toContain('#EXT-X-MAP:URI="init.mp4"');
    const segs = readdirSync(path.join(dir, "main")).filter((f) => f.endsWith(".m4s"));
    expect(segs.length).toBeGreaterThanOrEqual(3);
    const master = readFileSync(path.join(dir, "master.m3u8"), "utf8");
    expect(master).toMatch(/CODECS="avc1\.64[0-9a-f]{4},mp4a\.40\.2"/);
    expect(master).toContain("720p/index.m3u8");
    expect(films.get(film.id)!.prepState).toBe("ready");

    const copyMs = stepMs[film.id]!.main!;
    const encodeMs = stepMs["a".repeat(16)]!.main!;
    expect(copyMs).toBeLessThan(encodeMs);
  }, 120_000);

  it("extracts embedded text subtitles and converts external ones to WebVTT", async () => {
    const { films, runner, preparedDir } = setup({
      externalSubtitles: async () => [
        { path: path.join(tmp, "subbed.fr.srt"), language: "fre" },
        { path: path.join(tmp, "nope.srt"), language: "ger" },
      ],
    });
    const film = films.upsertByHash({ fileHash: "d".repeat(64), sourcePath: path.join(tmp, "subbed.mkv") });
    const r = await runner.prepare(film.id);
    if (!r.ok) throw new Error(r.reason);
    await r.done;
    const subs = path.join(preparedDir, film.id, "subs");
    expect(readdirSync(subs).sort()).toEqual(["eng.vtt", "fre.vtt"]);
    expect(readFileSync(path.join(subs, "eng.vtt"), "utf8")).toMatch(/^WEBVTT[\s\S]*00:01\.0\d\d --> 00:02\.5\d\d[\s\S]*Hello there/);
    expect(readFileSync(path.join(subs, "fre.vtt"), "utf8")).toContain("Bonjour");
    expect(films.get(film.id)!.prepState).toBe("ready");
  }, 120_000);
});
