import { describe, expect, it } from "vitest";
import {
  AUDIO_BITRATE_BPS,
  FFMPEG_SIDE_PLAYLIST,
  FORCE_KEYFRAMES_EXPR,
  MEDIA_PLAYLIST,
  buildRepackageArgs,
  buildSubtitleArgs,
  buildTranscodeArgs,
  copiedAudioCodecString,
  copiedVideoCodecString,
  scaledSize,
  subtitleFileName,
  transcodeVideoBps,
  type TranscodeSpec,
} from "../../server/prep/ffmpeg.js";
import { INIT_SEGMENT, SEGMENT_PATTERN, buildVodPlaylist } from "../../server/prep/playlist.js";

/** value following a flag, e.g. after("-b:v") */
const valueAfter = (args: string[], flag: string) => {
  const i = args.indexOf(flag);
  return i < 0 ? undefined : args[i + 1];
};

const spec = (over: Partial<TranscodeSpec> = {}): TranscodeSpec => ({
  sourcePath: "/media/Film (2001).mkv",
  outDir: "prepared/abc/main",
  totalBps: 5_500_000,
  width: 1920,
  height: 1080,
  sourceWidth: 1920,
  sourceHeight: 1080,
  hasAudio: true,
  ...over,
});

// Design doc D5: forced keyframe every 4 s, fixed 4 s fMP4 segments whose
// names match the up-front playlist.
describe("buildTranscodeArgs", () => {
  it("forces a keyframe every 4 s with the approved expression", () => {
    expect(FORCE_KEYFRAMES_EXPR).toBe("expr:gte(t,n_forced*4)");
    expect(valueAfter(buildTranscodeArgs(spec()), "-force_key_frames")).toBe("expr:gte(t,n_forced*4)");
  });

  it("cuts fixed 4 s fMP4 segments named like the up-front playlist", () => {
    const args = buildTranscodeArgs(spec());
    expect(valueAfter(args, "-f")).toBe("hls");
    expect(valueAfter(args, "-hls_time")).toBe("4");
    expect(valueAfter(args, "-hls_segment_type")).toBe("fmp4");
    expect(valueAfter(args, "-hls_playlist_type")).toBe("vod");
    expect(valueAfter(args, "-start_number")).toBe("0");
    expect(valueAfter(args, "-hls_fmp4_init_filename")).toBe(INIT_SEGMENT);
    expect(valueAfter(args, "-hls_segment_filename")).toBe(`prepared/abc/main/${SEGMENT_PATTERN}`);

    const playlist = buildVodPlaylist(9);
    expect(playlist).toContain(`#EXT-X-MAP:URI="${INIT_SEGMENT}"`);
    const printed = [0, 1, 2].map((n) => SEGMENT_PATTERN.replace("%05d", String(n).padStart(5, "0")));
    for (const name of printed) expect(playlist).toContain(`\n${name}\n`);
  });

  it("writes segments via temp files so a waiting request never reads half a segment", () => {
    expect(valueAfter(buildTranscodeArgs(spec()), "-hls_flags")).toContain("temp_file");
  });

  it("sends ffmpeg's own playlist to a side file, so the up-front one is what gets served", () => {
    const args = buildTranscodeArgs(spec());
    expect(args.at(-1)).toBe(`prepared/abc/main/${FFMPEG_SIDE_PLAYLIST}`);
    expect(FFMPEG_SIDE_PLAYLIST).not.toBe(MEDIA_PLAYLIST);
  });

  it("encodes H.264 + AAC with the audio inside the budget, capped at the peak", () => {
    const args = buildTranscodeArgs(spec());
    expect(valueAfter(args, "-c:v")).toBe("libx264");
    expect(valueAfter(args, "-pix_fmt")).toBe("yuv420p");
    expect(valueAfter(args, "-c:a")).toBe("aac");
    expect(valueAfter(args, "-b:a")).toBe(String(AUDIO_BITRATE_BPS));
    expect(valueAfter(args, "-b:v")).toBe("5372000");
    expect(valueAfter(args, "-maxrate")).toBe("5372000");
    expect(valueAfter(args, "-bufsize")).toBe("10744000");
  });

  it("passes the source path as a single argument (no shell quoting)", () => {
    expect(valueAfter(buildTranscodeArgs(spec()), "-i")).toBe("/media/Film (2001).mkv");
  });

  it("scales only when the size changes", () => {
    expect(buildTranscodeArgs(spec())).not.toContain("-vf");
    const scaled = buildTranscodeArgs(spec({ width: 1280, height: 720 }));
    expect(valueAfter(scaled, "-vf")).toBe("scale=1280:720");
  });

  it("maps no audio and spends the whole budget on video when the file has none", () => {
    const args = buildTranscodeArgs(spec({ hasAudio: false }));
    expect(args).not.toContain("0:a:0");
    expect(args).not.toContain("-c:a");
    expect(valueAfter(args, "-b:v")).toBe("5500000");
  });

  it.each([
    [5_500_000, true, 5_372_000],
    [750_000, true, 622_000],
    [750_000, false, 750_000],
    [100_000, true, 0],
  ])("video budget of %i total (audio %s) is %i", (total, audio, video) => {
    expect(transcodeVideoBps(total, audio)).toBe(video);
  });
});

// D2 + D5: a repackage is a plain -c copy; it cannot force keyframes, and its
// own playlist (following the source keyframes) is the served one.
describe("buildRepackageArgs", () => {
  it("copies video and audio into fMP4 HLS without re-encoding", () => {
    const args = buildRepackageArgs({ sourcePath: "/media/a.mkv", outDir: "prepared/abc/main", videoCodec: "h264" });
    expect(valueAfter(args, "-c")).toBe("copy");
    expect(args).not.toContain("-force_key_frames");
    expect(args).not.toContain("libx264");
    expect(valueAfter(args, "-hls_segment_type")).toBe("fmp4");
    expect(valueAfter(args, "-hls_segment_filename")).toBe(`prepared/abc/main/${SEGMENT_PATTERN}`);
    expect(args.at(-1)).toBe(`prepared/abc/main/${MEDIA_PLAYLIST}`);
    expect(args).not.toContain("-tag:v");
  });

  it("tags HEVC as hvc1 so iOS plays it", () => {
    const args = buildRepackageArgs({ sourcePath: "/media/a.mkv", outDir: "o", videoCodec: "hevc" });
    expect(valueAfter(args, "-tag:v")).toBe("hvc1");
  });
});

describe("scaledSize", () => {
  it.each([
    [[1920, 1080, 1080], { width: 1920, height: 1080 }],
    [[3840, 2160, 1080], { width: 1920, height: 1080 }],
    [[1920, 1080, 720], { width: 1280, height: 720 }],
    [[1920, 800, 720], { width: 1728, height: 720 }], // scope
    [[1440, 1080, 720], { width: 960, height: 720 }], // 4:3
    [[720, 576, 720], { width: 720, height: 576 }], // smaller than the target: never upscaled
    [[853, 480, 1080], { width: 854, height: 480 }], // odd width rounded to even
  ] as const)("%j -> %j", ([w, h, max], expected) => {
    expect(scaledSize(w, h, max)).toEqual(expected);
  });
});

// D2: text subtitles are extracted to WebVTT.
describe("buildSubtitleArgs", () => {
  it("writes each text track to its own WebVTT file in one run", () => {
    const args = buildSubtitleArgs("/media/a.mkv", "prepared/abc", [
      { index: 2, codec: "subrip", language: "eng" },
      { index: 5, codec: "ass" },
    ]);
    expect(args.slice(-10)).toEqual([
      "-map", "0:2", "-c:s", "webvtt", "prepared/abc/sub_2.eng.vtt",
      "-map", "0:5", "-c:s", "webvtt", "prepared/abc/sub_5.vtt",
    ]);
  });

  it("refuses an empty track list", () => {
    expect(() => buildSubtitleArgs("/media/a.mkv", "o", [])).toThrow(RangeError);
  });

  it("keeps odd language tags out of file names", () => {
    expect(subtitleFileName({ index: 3, codec: "subrip", language: "../x" })).toBe("sub_3.vtt");
    expect(subtitleFileName({ index: 3, codec: "subrip", language: "FRA" })).toBe("sub_3.fra.vtt");
  });
});

// D4: the master playlist carries CODECS; for a copied stream they come from
// the probe.
describe("codec strings for copied streams", () => {
  it.each([
    ["h264", "High", 41, "avc1.640029"],
    ["h264", "High", 40, "avc1.640028"],
    ["h264", "Main", 31, "avc1.4d401f"],
    ["h264", "Constrained Baseline", 30, "avc1.42e01e"],
    ["h264", undefined, undefined, "avc1.64002a"],
    ["hevc", "Main", 120, "hvc1.1.6.L120.B0"],
    ["hevc", "Main 10", 150, "hvc1.2.4.L150.B0"],
    ["hevc", undefined, undefined, "hvc1.2.4.L150.B0"],
  ] as const)("%s %s level %s -> %s", (codec, profile, level, expected) => {
    expect(copiedVideoCodecString(codec, profile, level)).toBe(expected);
  });

  it.each([
    ["aac", "mp4a.40.2"],
    ["ac3", "ac-3"],
    ["eac3", "ec-3"],
    ["mp3", "mp4a.40.34"],
    ["dts", null],
  ])("%s -> %s", (codec, expected) => {
    expect(copiedAudioCodecString(codec)).toBe(expected);
  });
});
