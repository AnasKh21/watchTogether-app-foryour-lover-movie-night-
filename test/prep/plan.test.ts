import { describe, expect, it } from "vitest";
import type { ProbeInfo } from "../../server/prep/decide.js";
import { buildPrepPlan, type PrepPlanInput } from "../../server/prep/plan.js";

const CAP = 5_500_000;

const probe = (over: Partial<ProbeInfo> = {}): ProbeInfo => ({
  container: "matroska,webm",
  videoCodec: "h264",
  videoProfile: "High",
  videoLevel: 41,
  audioCodec: "aac",
  bitrateBps: 4_000_000,
  width: 1920,
  height: 1080,
  durationS: 6001.5,
  subtitles: [],
  ...over,
});

const plan = (p: Partial<ProbeInfo> = {}, over: Partial<PrepPlanInput> = {}) => {
  const out = buildPrepPlan({ filmId: "f1", sourcePath: "/media/f.mkv", outRoot: "prepared", probe: probe(p), capBps: CAP, ...over });
  if (!out.ok) throw new Error(out.reason);
  return out;
};

const flagValue = (args: string[], flag: string) => args[args.indexOf(flag) + 1];

// Design doc D4: main at the cap, then 720p at 50% of the cap, never in
// parallel; for a repackage the main rendition is copied and the 720p one is
// still a transcode.
describe("buildPrepPlan: renditions", () => {
  it("transcodes both renditions when the source needs it, main first", () => {
    const p = plan({ audioCodec: "dts" });
    expect(p.steps.map((s) => s.name)).toEqual(["main", "720p"]);
    expect(p.main.mode).toBe("transcode");
    expect(p.low.mode).toBe("transcode");
    expect(p.main.variant).toMatchObject({ bandwidthBps: 5_500_000, width: 1920, height: 1080 });
    expect(p.low.variant).toMatchObject({ bandwidthBps: 2_750_000, width: 1280, height: 720 });
    expect(flagValue(p.main.args, "-hls_segment_filename")).toBe("prepared/f1/main/seg_%05d.m4s");
    expect(flagValue(p.low.args, "-hls_segment_filename")).toBe("prepared/f1/720p/seg_%05d.m4s");
  });

  it("copies the main rendition of a repackage and still transcodes the 720p one", () => {
    const p = plan();
    expect(p.decision.mode).toBe("repackage");
    expect(p.main.mode).toBe("copy");
    expect(flagValue(p.main.args, "-c")).toBe("copy");
    expect(p.low.mode).toBe("transcode");
    expect(p.low.args).toContain("libx264");
    expect(p.steps.map((s) => s.name)).toEqual(["main", "720p"]);
  });

  it("scales a 4K source down to 1080 lines for the main rendition", () => {
    const p = plan({ videoCodec: "vp9", width: 3840, height: 2160 });
    expect(p.main.variant).toMatchObject({ width: 1920, height: 1080 });
    expect(flagValue(p.main.args, "-vf")).toBe("scale=1920:1080");
  });

  it("keeps a source smaller than 720p at its own size in both renditions", () => {
    const p = plan({ videoCodec: "mpeg4", width: 720, height: 576 });
    expect(p.main.variant).toMatchObject({ width: 720, height: 576 });
    expect(p.low.variant).toMatchObject({ width: 720, height: 576, bandwidthBps: 2_750_000 });
  });
});

// D5: up-front VOD playlist for transcodes; a repackage starts only when
// complete.
describe("buildPrepPlan: playlists and start policy", () => {
  it("writes both media playlists up front for a transcode and allows starting while preparing", () => {
    const p = plan({ bitrateBps: 9_000_000 });
    expect(p.startPolicy).toBe("while-preparing");
    expect(p.main.upfrontPlaylist).toContain("#EXT-X-ENDLIST");
    expect(p.main.upfrontPlaylist).toContain("#EXTINF:1.500,\nseg_01500.m4s");
    expect(p.low.upfrontPlaylist).toBe(p.main.upfrontPlaylist);
  });

  it("lets ffmpeg write the copied playlist and waits for it to complete", () => {
    const p = plan();
    expect(p.startPolicy).toBe("when-complete");
    expect(p.main.upfrontPlaylist).toBeNull();
    expect(p.low.upfrontPlaylist).not.toBeNull();
  });

  it("lists only the main rendition while preparing and both once ready", () => {
    const p = plan({ audioCodec: "dts" });
    expect(p.masterWhilePreparing).toContain("main/index.m3u8");
    expect(p.masterWhilePreparing).not.toContain("720p/index.m3u8");
    expect(p.masterWhenReady).toBe(
      [
        "#EXTM3U",
        "#EXT-X-VERSION:7",
        "#EXT-X-INDEPENDENT-SEGMENTS",
        '#EXT-X-STREAM-INF:BANDWIDTH=5500000,RESOLUTION=1920x1080,CODECS="avc1.64002a,mp4a.40.2"',
        "main/index.m3u8",
        '#EXT-X-STREAM-INF:BANDWIDTH=2750000,RESOLUTION=1280x720,CODECS="avc1.64002a,mp4a.40.2"',
        "720p/index.m3u8",
        "",
      ].join("\n"),
    );
  });

  it("declares the copied stream's own codecs and bitrate for a repackage", () => {
    const p = plan({ videoCodec: "hevc", videoProfile: "Main 10", videoLevel: 120, audioCodec: "eac3" });
    expect(p.masterWhenReady).toContain('BANDWIDTH=4000000,RESOLUTION=1920x1080,CODECS="hvc1.2.4.L120.B0,ec-3"');
    expect(p.masterWhenReady).toContain('BANDWIDTH=2750000,RESOLUTION=1280x720,CODECS="avc1.64002a,mp4a.40.2"');
  });

  it("leaves audio out of CODECS when the file has no audio", () => {
    const p = plan({ audioCodec: null });
    expect(p.masterWhenReady).toContain('CODECS="avc1.64002a"\n');
  });
});

describe("buildPrepPlan: subtitles", () => {
  it("extracts text tracks first and lists the files", () => {
    const p = plan({
      subtitles: [
        { index: 2, codec: "subrip", language: "eng" },
        { index: 3, codec: "hdmv_pgs_subtitle", language: "fra" },
      ],
    });
    expect(p.steps.map((s) => s.name)).toEqual(["subtitles", "main", "720p"]);
    expect(p.subtitleFiles).toEqual(["sub_2.eng.vtt"]);
    expect(p.steps[0]?.args.at(-1)).toBe("prepared/f1/sub_2.eng.vtt");
    expect(p.decision.needsTextSubtitles).toBe(true);
  });

  it("has no subtitles step when only image tracks exist", () => {
    const p = plan({ subtitles: [{ index: 3, codec: "dvd_subtitle" }] });
    expect(p.steps.map((s) => s.name)).toEqual(["main", "720p"]);
    expect(p.decision.needsTextSubtitles).toBe(true);
  });
});

describe("buildPrepPlan: unusable input", () => {
  it.each([0, Number.NaN])("refuses a film of duration %s", (durationS) => {
    const out = buildPrepPlan({ filmId: "f1", sourcePath: "/m", outRoot: "prepared", probe: probe({ durationS }), capBps: CAP });
    expect(out).toEqual({ ok: false, reason: "unknown-duration" });
  });
});
