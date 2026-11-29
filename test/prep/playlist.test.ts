import { describe, expect, it } from "vitest";
import {
  INIT_SEGMENT,
  SEGMENT_PATTERN,
  SEGMENT_SECONDS,
  buildMasterPlaylist,
  buildVodPlaylist,
  segmentDurationsMs,
  segmentName,
} from "../../server/prep/playlist.js";

const extinfs = (text: string) => [...text.matchAll(/^#EXTINF:([\d.]+),$/gm)].map((m) => m[1]);
const uris = (text: string) => text.split("\n").filter((l) => l !== "" && !l.startsWith("#"));

// Design doc D5: fixed 4 s fMP4 segments, so the full VOD playlist can be
// written from durationS before encoding.
describe("segment naming", () => {
  it("uses 4 s segments", () => {
    expect(SEGMENT_SECONDS).toBe(4);
  });

  it("names segments exactly like the ffmpeg pattern does", () => {
    const printf = (pattern: string, n: number) =>
      pattern.replace(/%05d/, String(n).padStart(5, "0"));
    for (const n of [0, 1, 42, 1499, 99_999]) expect(segmentName(n)).toBe(printf(SEGMENT_PATTERN, n));
  });
});

describe("segmentDurationsMs", () => {
  it.each([
    [4, [4000]],
    [8, [4000, 4000]],
    [10, [4000, 4000, 2000]],
    [9.5, [4000, 4000, 1500]],
    [0.04, [40]],
    [3.999, [3999]],
    [4.001, [4000, 1]],
    [8.0004, [4000, 4000]], // sub-millisecond noise is not a segment
  ])("%s s -> %j", (durationS, expected) => {
    expect(segmentDurationsMs(durationS)).toEqual(expected);
  });

  it("covers the whole film", () => {
    const d = segmentDurationsMs(5423.317);
    expect(d).toHaveLength(1356);
    expect(d.reduce((a, b) => a + b, 0)).toBe(5_423_317);
    expect(d.at(-1)).toBe(3317);
  });

  it.each([0, -3, 0.0004, Number.NaN, Number.POSITIVE_INFINITY])("rejects duration %s", (durationS) => {
    expect(() => segmentDurationsMs(durationS)).toThrow(RangeError);
  });

  it.each([0, -4, Number.NaN])("rejects segment length %s", (seg) => {
    expect(() => segmentDurationsMs(60, seg)).toThrow(RangeError);
  });
});

describe("buildVodPlaylist", () => {
  it("writes a complete VOD playlist up front", () => {
    expect(buildVodPlaylist(10)).toBe(
      [
        "#EXTM3U",
        "#EXT-X-VERSION:7",
        "#EXT-X-TARGETDURATION:4",
        "#EXT-X-MEDIA-SEQUENCE:0",
        "#EXT-X-PLAYLIST-TYPE:VOD",
        "#EXT-X-INDEPENDENT-SEGMENTS",
        `#EXT-X-MAP:URI="${INIT_SEGMENT}"`,
        "#EXTINF:4.000,",
        "seg_00000.m4s",
        "#EXTINF:4.000,",
        "seg_00001.m4s",
        "#EXTINF:2.000,",
        "seg_00002.m4s",
        "#EXT-X-ENDLIST",
        "",
      ].join("\n"),
    );
  });

  it.each([
    [7200, 1800, "4.000"], // a multiple of 4
    [7201.5, 1801, "1.500"], // not a multiple of 4: last segment is the remainder
    [6123.042, 1531, "3.042"],
    [2, 1, "2.000"], // shorter than one segment
  ])("%s s -> %i segments, last EXTINF %s", (durationS, count, last) => {
    const text = buildVodPlaylist(durationS);
    const ext = extinfs(text);
    expect(ext).toHaveLength(count);
    expect(ext.slice(0, -1).every((e) => e === "4.000")).toBe(true);
    expect(ext.at(-1)).toBe(last);
    expect(uris(text)).toEqual(Array.from({ length: count }, (_, i) => segmentName(i)));
    expect(text.trimEnd().endsWith("#EXT-X-ENDLIST")).toBe(true);
  });

  it("honours another segment length", () => {
    const text = buildVodPlaylist(13, 6);
    expect(text).toContain("#EXT-X-TARGETDURATION:6");
    expect(extinfs(text)).toEqual(["6.000", "6.000", "1.000"]);
  });

  it.each([0, -1, Number.NaN])("rejects a 0-length or unknown duration (%s)", (durationS) => {
    expect(() => buildVodPlaylist(durationS)).toThrow(RangeError);
  });
});

// D4: the master playlist lists both renditions with BANDWIDTH, RESOLUTION
// and CODECS.
describe("buildMasterPlaylist", () => {
  it("lists each variant with BANDWIDTH, RESOLUTION and CODECS in order", () => {
    const text = buildMasterPlaylist([
      { uri: "main/index.m3u8", bandwidthBps: 5_500_000, width: 1920, height: 1080, codecs: ["avc1.64002a", "mp4a.40.2"] },
      { uri: "720p/index.m3u8", bandwidthBps: 2_750_000, width: 1280, height: 720, codecs: ["avc1.64002a", "mp4a.40.2"] },
    ]);
    expect(text).toBe(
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

  it("refuses an empty master playlist", () => {
    expect(() => buildMasterPlaylist([])).toThrow(RangeError);
  });
});
