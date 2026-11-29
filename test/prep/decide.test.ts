import { describe, expect, it } from "vitest";
import {
  COPY_VIDEO_CODECS,
  IMAGE_SUBTITLE_CODECS,
  IOS_SAFE_AUDIO_CODECS,
  TEXT_SUBTITLE_CODECS,
  decidePrep,
  isCopySafeContainer,
  type ProbeInfo,
} from "../../server/prep/decide.js";

const CAP = 5_500_000;

const probe = (over: Partial<ProbeInfo> = {}): ProbeInfo => ({
  container: "matroska,webm",
  videoCodec: "h264",
  audioCodec: "aac",
  bitrateBps: 4_000_000,
  width: 1920,
  height: 1080,
  durationS: 6000,
  subtitles: [],
  ...over,
});

const decided = (p: ProbeInfo) => {
  const d = decidePrep(p, CAP);
  if (!d.ok) throw new Error(`expected a decision, got ${d.reason}`);
  return d;
};

// Design doc D2: repackage (-c copy) only for H.264/HEVC + iOS-safe audio
// under the cap; everything else is transcoded to H.264/AAC at the cap.
describe("decidePrep: repackage or transcode", () => {
  it("uses the approved codec lists", () => {
    expect(COPY_VIDEO_CODECS).toEqual(["h264", "hevc"]);
    expect(IOS_SAFE_AUDIO_CODECS).toEqual(["aac", "ac3", "eac3", "mp3"]);
  });

  it.each([
    ["H.264 + AAC under the cap", {}, "repackage", []],
    ["HEVC + AAC (fMP4 only, and we always write fMP4)", { videoCodec: "hevc" }, "repackage", []],
    ["H.264 + AC3", { audioCodec: "ac3" }, "repackage", []],
    ["H.264 + EAC3", { audioCodec: "eac3" }, "repackage", []],
    ["H.264 + MP3", { audioCodec: "mp3" }, "repackage", []],
    ["MP4 container", { container: "mov,mp4,m4a,3gp,3g2,mj2" }, "repackage", []],
    ["MPEG-TS container", { container: "mpegts" }, "repackage", []],
    ["upper-case codec names", { videoCodec: "H264", audioCodec: "AAC" }, "repackage", []],
    ["1 bps under the cap", { bitrateBps: CAP - 1 }, "repackage", []],
    ["bitrate exactly at the cap", { bitrateBps: CAP }, "transcode", ["bitrate"]],
    ["bitrate over the cap", { bitrateBps: 12_000_000 }, "transcode", ["bitrate"]],
    ["unknown bitrate (0)", { bitrateBps: 0 }, "transcode", ["bitrate"]],
    ["unknown bitrate (NaN)", { bitrateBps: Number.NaN }, "transcode", ["bitrate"]],
    ["VP9 video", { videoCodec: "vp9" }, "transcode", ["video-codec"]],
    ["AV1 video", { videoCodec: "av1" }, "transcode", ["video-codec"]],
    ["MPEG-4 part 2 video", { videoCodec: "mpeg4" }, "transcode", ["video-codec"]],
    ["DTS audio", { audioCodec: "dts" }, "transcode", ["audio-codec"]],
    ["TrueHD audio", { audioCodec: "truehd" }, "transcode", ["audio-codec"]],
    ["FLAC audio", { audioCodec: "flac" }, "transcode", ["audio-codec"]],
    ["Opus audio", { audioCodec: "opus" }, "transcode", ["audio-codec"]],
    ["missing audio track", { audioCodec: null }, "transcode", ["no-audio"]],
    ["AVI container", { container: "avi" }, "transcode", ["container"]],
    [
      "several problems at once",
      { videoCodec: "vc1", audioCodec: "dts", bitrateBps: 30_000_000 },
      "transcode",
      ["video-codec", "audio-codec", "bitrate"],
    ],
  ] as const)("%s -> %s", (_name, over, mode, reasons) => {
    const d = decided(probe(over));
    expect(d.mode).toBe(mode);
    expect(d.transcodeReasons).toEqual(reasons);
  });

  // D5: -c copy cannot force keyframes, so the segment list is only known
  // once ffmpeg finishes.
  it("marks a repackage 'start only when complete' and a transcode 'while preparing'", () => {
    expect(decided(probe()).startPolicy).toBe("when-complete");
    expect(decided(probe({ audioCodec: "dts" })).startPolicy).toBe("while-preparing");
  });
});

describe("decidePrep: unusable input is rejected", () => {
  it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY])("duration %s -> unknown-duration", (durationS) => {
    expect(decidePrep(probe({ durationS }), CAP)).toEqual({ ok: false, reason: "unknown-duration" });
  });

  it.each([
    ["no video codec", { videoCodec: "" }],
    ["zero width", { width: 0 }],
    ["zero height", { height: 0 }],
  ] as const)("%s -> no-video", (_name, over) => {
    expect(decidePrep(probe(over), CAP)).toEqual({ ok: false, reason: "no-video" });
  });
});

// D2: image subtitles never become text (flag only, no burn-in); text
// subtitles are listed for extraction to WebVTT.
describe("decidePrep: subtitles", () => {
  it("uses the approved subtitle codec lists", () => {
    expect(IMAGE_SUBTITLE_CODECS).toEqual(["hdmv_pgs_subtitle", "dvd_subtitle"]);
    expect(TEXT_SUBTITLE_CODECS).toEqual(["subrip", "ass", "ssa", "mov_text", "webvtt"]);
  });

  it.each(["subrip", "ass", "ssa", "mov_text", "webvtt"])("lists a %s track for extraction", (codec) => {
    const d = decided(probe({ subtitles: [{ index: 3, codec, language: "eng" }] }));
    expect(d.textSubtitles).toEqual([{ index: 3, codec, language: "eng" }]);
    expect(d.imageSubtitles).toEqual([]);
    expect(d.needsTextSubtitles).toBe(false);
  });

  it.each(["hdmv_pgs_subtitle", "dvd_subtitle"])("flags a %s track without listing it as text", (codec) => {
    const d = decided(probe({ subtitles: [{ index: 2, codec, language: "fra" }] }));
    expect(d.textSubtitles).toEqual([]);
    expect(d.imageSubtitles).toEqual([{ index: 2, codec, language: "fra" }]);
    expect(d.needsTextSubtitles).toBe(true);
  });

  it("still flags image tracks when text tracks exist too (they may be other languages)", () => {
    const d = decided(
      probe({
        subtitles: [
          { index: 2, codec: "subrip", language: "eng" },
          { index: 3, codec: "hdmv_pgs_subtitle", language: "ara" },
        ],
      }),
    );
    expect(d.textSubtitles.map((s) => s.index)).toEqual([2]);
    expect(d.imageSubtitles.map((s) => s.index)).toEqual([3]);
    expect(d.needsTextSubtitles).toBe(true);
  });

  it("ignores subtitle codecs it does not know, and never changes the video decision", () => {
    const d = decided(probe({ subtitles: [{ index: 4, codec: "eia_608" }] }));
    expect(d.textSubtitles).toEqual([]);
    expect(d.imageSubtitles).toEqual([]);
    expect(d.needsTextSubtitles).toBe(false);
    expect(d.mode).toBe("repackage");
  });

  it("has no subtitles to do for a file without any", () => {
    const d = decided(probe());
    expect(d.textSubtitles).toEqual([]);
    expect(d.needsTextSubtitles).toBe(false);
  });
});

describe("isCopySafeContainer", () => {
  it.each([
    ["matroska,webm", true],
    ["mov,mp4,m4a,3gp,3g2,mj2", true],
    ["mpegts", true],
    ["avi", false],
    ["flv", false],
    ["", false],
  ])("%s -> %s", (container, ok) => {
    expect(isCopySafeContainer(container)).toBe(ok);
  });
});
