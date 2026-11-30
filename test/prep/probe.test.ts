import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { decidePrep } from "../../server/prep/decide.js";
import { FFPROBE_ARGS, mapFfprobe, probeFile, type FfprobeOutput } from "../../server/prep/probe.js";
import type { SpawnFn, SpawnedProcess } from "../../server/prep/process.js";

// Recorded with: ffprobe -v error -print_format json -show_format -show_streams
// on tiny clips made by ffmpeg. The MKV's first subtitle stream was recorded as
// SRT and relabelled hdmv_pgs_subtitle (ffmpeg cannot encode PGS).
const fixture = (name: string) =>
  JSON.parse(readFileSync(new URL(`../fixtures/ffprobe/${name}.json`, import.meta.url), "utf8")) as FfprobeOutput;

const CAP = 5_500_000;

describe("mapFfprobe", () => {
  it("maps an H.264/AAC MP4", () => {
    const p = mapFfprobe(fixture("h264-aac.mp4"));
    expect(p).toEqual({
      container: "mov,mp4,m4a,3gp,3g2,mj2",
      videoCodec: "h264",
      videoProfile: "High",
      videoLevel: 12,
      audioCodec: "aac",
      bitrateBps: 118612,
      width: 320,
      height: 180,
      durationS: 2,
      subtitles: [],
    });
    expect(decidePrep(p, CAP)).toMatchObject({ ok: true, mode: "repackage" });
  });

  it("maps an HEVC 10-bit MKV with a PGS and an SRT track", () => {
    const p = mapFfprobe(fixture("hevc10-pgs-srt.mkv"));
    expect(p).toMatchObject({
      container: "matroska,webm",
      videoCodec: "hevc",
      videoProfile: "Main 10",
      videoLevel: 60,
      audioCodec: "eac3",
      durationS: 2.001,
      subtitles: [
        { index: 2, codec: "hdmv_pgs_subtitle", language: "fre" },
        { index: 3, codec: "subrip", language: "eng" },
      ],
    });
    const d = decidePrep(p, CAP);
    expect(d).toMatchObject({ ok: true, mode: "repackage", needsTextSubtitles: true });
    if (d.ok) expect(d.textSubtitles.map((s) => s.index)).toEqual([3]);
  });

  it("maps an AVI with MP3 (transcoded for its container and codec)", () => {
    const p = mapFfprobe(fixture("mpeg4-mp3.avi"));
    expect(p).toMatchObject({ container: "avi", videoCodec: "mpeg4", audioCodec: "mp3", bitrateBps: 407525, durationS: 2.041667 });
    expect(decidePrep(p, CAP)).toMatchObject({ ok: true, mode: "transcode", transcodeReasons: ["video-codec", "container"] });
  });

  it("maps a file without audio to audioCodec null", () => {
    const p = mapFfprobe(fixture("no-audio.mp4"));
    expect(p.audioCodec).toBeNull();
    expect(decidePrep(p, CAP)).toMatchObject({ ok: true, mode: "transcode", transcodeReasons: ["no-audio"] });
  });

  it("skips cover art, drops 'und' and falls back to the video duration", () => {
    const p = mapFfprobe({
      streams: [
        { index: 0, codec_type: "video", codec_name: "mjpeg", width: 600, height: 900, disposition: { attached_pic: 1 } },
        { index: 1, codec_type: "video", codec_name: "H264", width: 1920, height: 1080, duration: "60.5" },
        { index: 2, codec_type: "subtitle", codec_name: "ass", tags: { language: "und" } },
      ],
      format: { format_name: "matroska,webm", bit_rate: "N/A" },
    });
    expect(p).toMatchObject({ videoCodec: "h264", width: 1920, durationS: 60.5, bitrateBps: 0, audioCodec: null });
    expect(p.subtitles).toEqual([{ index: 2, codec: "ass" }]);
    expect(p.videoProfile).toBeUndefined();
  });

  it("gives zeros for an empty probe, which decidePrep refuses", () => {
    expect(decidePrep(mapFfprobe({}), CAP)).toEqual({ ok: false, reason: "unknown-duration" });
  });
});

function fakeSpawn(stdout: string, code = 0): { spawn: SpawnFn; calls: string[][] } {
  const calls: string[][] = [];
  const spawn: SpawnFn = (cmd, args) => {
    calls.push([cmd, ...args]);
    const child = new EventEmitter() as EventEmitter & SpawnedProcess;
    const out = new PassThrough();
    const err = new PassThrough();
    Object.assign(child, { stdout: out, stderr: err, kill: () => true });
    setImmediate(() => {
      out.end(stdout);
      err.end(code === 0 ? "" : "Invalid data found when processing input\n");
      setImmediate(() => child.emit("close", code, null));
    });
    return child;
  };
  return { spawn, calls };
}

describe("probeFile", () => {
  it("runs ffprobe with JSON output and maps it", async () => {
    const { spawn, calls } = fakeSpawn(JSON.stringify(fixture("h264-aac.mp4")));
    const p = await probeFile("/media/Day.mp4", { spawn });
    expect(calls).toEqual([["ffprobe", ...FFPROBE_ARGS, "/media/Day.mp4"]]);
    expect(p.videoCodec).toBe("h264");
  });

  it("rejects with ffprobe's error when it fails", async () => {
    const { spawn } = fakeSpawn("", 1);
    await expect(probeFile("/media/broken.mkv", { spawn })).rejects.toThrow(/Invalid data/);
  });
});
