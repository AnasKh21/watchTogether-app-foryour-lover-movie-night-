// ffmpeg argument builders. Pure: nothing here spawns a process; the queue's
// injected runner does (see queue.ts).
//
// Approved in the design doc (T6 film prep):
//   D2  repackage = -c copy into fMP4 HLS; transcode = H.264/AAC at the cap;
//       text subtitles are extracted to WebVTT
//   D5  transcodes force a keyframe every 4 s and cut fixed 4 s fMP4
//       segments named exactly like buildVodPlaylist() names them; the
//       served index.m3u8 is the one we wrote up front, ffmpeg's own
//       playlist goes to a side file and is never served. A repackage keeps
//       ffmpeg's playlist (its segment boundaries follow the source keyframes).
//
// Not in the design doc (chosen here):
//   - the main rendition is scaled down to at most 1080 lines (never up):
//     a phone gains nothing from 4K at a few Mbps
//   - audio is stereo AAC at 128 kb/s, counted inside the rendition's budget
//   - segments are written with hls_flags temp_file (write + rename), so a
//     held request never sees a half-written segment

import { posix } from "node:path";
import { INIT_SEGMENT, SEGMENT_PATTERN, SEGMENT_SECONDS } from "./playlist.js";
import type { SubtitleTrack } from "./decide.js";

export const MEDIA_PLAYLIST = "index.m3u8";
export const FFMPEG_SIDE_PLAYLIST = "ffmpeg.m3u8";
export const AUDIO_BITRATE_BPS = 128_000;
export const MAIN_MAX_HEIGHT = 1080;
export const LOW_MAX_HEIGHT = 720;
export const H264_PROFILE = "high";
export const H264_LEVEL = "4.2";
export const X264_PRESET = "veryfast";
export const FORCE_KEYFRAMES_EXPR = `expr:gte(t,n_forced*${SEGMENT_SECONDS})`;

/** CODECS strings for what our own transcodes produce. */
export const TRANSCODE_VIDEO_CODEC = "avc1.64002a"; // High, level 4.2
export const TRANSCODE_AUDIO_CODEC = "mp4a.40.2"; // AAC-LC

const even = (n: number) => Math.max(2, 2 * Math.round(n / 2));

/** Fit inside maxHeight keeping the aspect ratio, even sides, never upscaled. */
export function scaledSize(width: number, height: number, maxHeight: number): { width: number; height: number } {
  if (height <= maxHeight) return { width: even(width), height: even(height) };
  return { width: even((width * maxHeight) / height), height: even(maxHeight) };
}

const HLS_COMMON = (outDir: string) => [
  "-f", "hls",
  "-hls_time", String(SEGMENT_SECONDS),
  "-hls_playlist_type", "vod",
  "-hls_segment_type", "fmp4",
  "-hls_fmp4_init_filename", INIT_SEGMENT,
  "-hls_flags", "independent_segments+temp_file",
  "-start_number", "0",
  "-hls_segment_filename", posix.join(outDir, SEGMENT_PATTERN),
];

const INPUT = (sourcePath: string) => ["-nostdin", "-hide_banner", "-y", "-i", sourcePath];

export interface TranscodeSpec {
  sourcePath: string;
  outDir: string;
  /** whole rendition budget, video + audio */
  totalBps: number;
  /** output size from scaledSize() */
  width: number;
  height: number;
  /** the source's own size, to skip a no-op scale */
  sourceWidth: number;
  sourceHeight: number;
  hasAudio: boolean;
}

export function transcodeVideoBps(totalBps: number, hasAudio: boolean): number {
  return Math.max(0, Math.floor(totalBps) - (hasAudio ? AUDIO_BITRATE_BPS : 0));
}

export function buildTranscodeArgs(s: TranscodeSpec): string[] {
  const videoBps = transcodeVideoBps(s.totalBps, s.hasAudio);
  const scale = s.width !== s.sourceWidth || s.height !== s.sourceHeight ? ["-vf", `scale=${s.width}:${s.height}`] : [];
  return [
    ...INPUT(s.sourcePath),
    "-map", "0:v:0",
    ...(s.hasAudio ? ["-map", "0:a:0"] : []),
    "-c:v", "libx264",
    "-preset", X264_PRESET,
    "-profile:v", H264_PROFILE,
    "-level:v", H264_LEVEL,
    "-pix_fmt", "yuv420p",
    ...scale,
    "-b:v", String(videoBps),
    "-maxrate", String(videoBps),
    "-bufsize", String(2 * videoBps),
    "-force_key_frames", FORCE_KEYFRAMES_EXPR,
    "-sc_threshold", "0",
    ...(s.hasAudio ? ["-c:a", "aac", "-b:a", String(AUDIO_BITRATE_BPS), "-ac", "2"] : []),
    ...HLS_COMMON(s.outDir),
    posix.join(s.outDir, FFMPEG_SIDE_PLAYLIST),
  ];
}

export interface RepackageSpec {
  sourcePath: string;
  outDir: string;
  videoCodec: string;
}

export function buildRepackageArgs(s: RepackageSpec): string[] {
  // iOS only plays HEVC in fMP4 when it is tagged hvc1, not hev1
  const tag = s.videoCodec.toLowerCase() === "hevc" ? ["-tag:v", "hvc1"] : [];
  return [
    ...INPUT(s.sourcePath),
    "-map", "0:v:0",
    "-map", "0:a:0",
    "-c", "copy",
    ...tag,
    ...HLS_COMMON(s.outDir),
    posix.join(s.outDir, MEDIA_PLAYLIST),
  ];
}

export function subtitleFileName(track: SubtitleTrack): string {
  const lang = track.language && /^[a-z]{2,3}$/i.test(track.language) ? `.${track.language.toLowerCase()}` : "";
  return `sub_${track.index}${lang}.vtt`;
}

/** One ffmpeg run writing every text track to its own WebVTT file. */
export function buildSubtitleArgs(sourcePath: string, outDir: string, tracks: readonly SubtitleTrack[]): string[] {
  if (tracks.length === 0) throw new RangeError("no text subtitle tracks to extract");
  const outputs = tracks.flatMap((t) => ["-map", `0:${t.index}`, "-c:s", "webvtt", posix.join(outDir, subtitleFileName(t))]);
  return [...INPUT(sourcePath), ...outputs];
}

const H264_PROFILE_IDC: Record<string, string> = {
  "constrained baseline": "42e0",
  baseline: "4200",
  main: "4d40",
  high: "6400",
};

/** RFC 6381 string for a copied video stream, from ffprobe profile/level. */
export function copiedVideoCodecString(codec: string, profile?: string, level?: number): string {
  const p = profile?.toLowerCase();
  if (codec.toLowerCase() === "hevc") {
    // unknown profile or level: declare Main 10 at level 5.0, a safe superset
    const main10 = p === undefined || p.includes("10");
    const lvl = level !== undefined && level > 0 ? level : 150;
    return main10 ? `hvc1.2.4.L${lvl}.B0` : `hvc1.1.6.L${lvl}.B0`;
  }
  const idc = (p && H264_PROFILE_IDC[p]) ?? "6400";
  const lvl = level !== undefined && level > 0 ? level : 42;
  return `avc1.${idc}${lvl.toString(16).padStart(2, "0")}`;
}

const AUDIO_CODEC_STRING: Record<string, string> = {
  aac: "mp4a.40.2",
  ac3: "ac-3",
  eac3: "ec-3",
  mp3: "mp4a.40.34",
};

export function copiedAudioCodecString(codec: string): string | null {
  return AUDIO_CODEC_STRING[codec.toLowerCase()] ?? null;
}
