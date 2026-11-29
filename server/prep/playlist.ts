// HLS playlists for prepared films. Pure text builders.
//
// Approved in the design doc (T6 film prep):
//   D4  a master playlist lists both renditions with BANDWIDTH, RESOLUTION
//       and CODECS
//   D5  transcodes force a keyframe every 4 s and cut fixed 4 s fMP4
//       segments, so the whole VOD media playlist (ENDLIST, PLAYLIST-TYPE:VOD,
//       EXT-X-MAP init segment, EXTINF 4.000 each, last one = the remainder)
//       is written from durationS BEFORE encoding starts.
//
// Durations are counted in whole milliseconds, so a remainder under 0.5 ms
// (ffprobe noise, not a real frame) does not become an empty last segment.

export const SEGMENT_SECONDS = 4;
export const INIT_SEGMENT = "init.mp4";
/** printf pattern handed to ffmpeg; segmentName() must produce the same names */
export const SEGMENT_PATTERN = "seg_%05d.m4s";
/** EXT-X-MAP in a media playlist needs version 6+; 7 is Apple's fMP4 baseline */
export const HLS_VERSION = 7;

export function segmentName(index: number): string {
  return `seg_${String(index).padStart(5, "0")}.m4s`;
}

/** Segment durations in milliseconds. Throws on an unknown or empty film. */
export function segmentDurationsMs(durationS: number, segmentSeconds = SEGMENT_SECONDS): number[] {
  if (!Number.isFinite(segmentSeconds) || segmentSeconds <= 0) {
    throw new RangeError(`segment length must be positive, got ${segmentSeconds}`);
  }
  const totalMs = Number.isFinite(durationS) ? Math.round(durationS * 1000) : 0;
  if (totalMs <= 0) throw new RangeError(`cannot build a playlist for duration ${durationS}`);

  const segMs = Math.round(segmentSeconds * 1000);
  const count = Math.ceil(totalMs / segMs);
  const out = new Array<number>(count).fill(segMs);
  out[count - 1] = totalMs - (count - 1) * segMs;
  return out;
}

export function buildVodPlaylist(durationS: number, segmentSeconds = SEGMENT_SECONDS): string {
  const durations = segmentDurationsMs(durationS, segmentSeconds);
  const lines = [
    "#EXTM3U",
    `#EXT-X-VERSION:${HLS_VERSION}`,
    `#EXT-X-TARGETDURATION:${Math.ceil(segmentSeconds)}`,
    "#EXT-X-MEDIA-SEQUENCE:0",
    "#EXT-X-PLAYLIST-TYPE:VOD",
    "#EXT-X-INDEPENDENT-SEGMENTS",
    `#EXT-X-MAP:URI="${INIT_SEGMENT}"`,
  ];
  durations.forEach((ms, i) => lines.push(`#EXTINF:${(ms / 1000).toFixed(3)},`, segmentName(i)));
  lines.push("#EXT-X-ENDLIST");
  return lines.join("\n") + "\n";
}

export interface Variant {
  /** media playlist URI relative to the master playlist */
  uri: string;
  bandwidthBps: number;
  width: number;
  height: number;
  /** RFC 6381 codec strings, e.g. ["avc1.64002a", "mp4a.40.2"] */
  codecs: string[];
}

/** Variants in the order given; put the main rendition first. */
export function buildMasterPlaylist(variants: readonly Variant[]): string {
  if (variants.length === 0) throw new RangeError("a master playlist needs at least one variant");
  const lines = ["#EXTM3U", `#EXT-X-VERSION:${HLS_VERSION}`, "#EXT-X-INDEPENDENT-SEGMENTS"];
  for (const v of variants) {
    const attrs = [
      `BANDWIDTH=${Math.round(v.bandwidthBps)}`,
      `RESOLUTION=${v.width}x${v.height}`,
      `CODECS="${v.codecs.join(",")}"`,
    ];
    lines.push(`#EXT-X-STREAM-INF:${attrs.join(",")}`, v.uri);
  }
  return lines.join("\n") + "\n";
}
