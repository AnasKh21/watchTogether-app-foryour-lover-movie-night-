// What to do with one source file. Pure: the caller runs ffprobe and passes
// the result in as ProbeInfo.
//
// Approved in the design doc (T6 film prep):
//   D1  one playback path: every film is prepared to HLS by the app server;
//       Jellyfin is only for library, metadata and subtitles
//   D2  "repackage" (-c copy into fMP4 HLS) only when the video is H.264 or
//       HEVC (HEVC is fine because we always write fMP4), the audio is
//       iOS-safe (AAC, AC3, EAC3, MP3) and the source bitrate is under the
//       cap; otherwise "transcode" to H.264/AAC at the cap.
//       Image subtitles never become text here: flag needsTextSubtitles and
//       let the app fetch a text track elsewhere. Text subtitles are listed
//       for extraction to WebVTT.
//   D5  a repackage cannot force keyframes, so its segment list is unknown
//       until ffmpeg is done: start the night only when it is complete.

export const COPY_VIDEO_CODECS = ["h264", "hevc"] as const;
export const IOS_SAFE_AUDIO_CODECS = ["aac", "ac3", "eac3", "mp3"] as const;
export const IMAGE_SUBTITLE_CODECS = ["hdmv_pgs_subtitle", "dvd_subtitle"] as const;
export const TEXT_SUBTITLE_CODECS = ["subrip", "ass", "ssa", "mov_text", "webvtt"] as const;
/**
 * ffprobe format_name parts we trust with -c copy. Not in the design doc:
 * AVI and friends often carry H.264 without usable timestamps, which breaks a
 * stream copy into fMP4, so they are transcoded instead.
 */
export const COPY_SAFE_CONTAINERS = ["matroska", "webm", "mov", "mp4", "mpegts"] as const;

export interface SubtitleTrack {
  /** absolute ffprobe stream index (used as -map 0:<index>) */
  index: number;
  codec: string;
  language?: string;
}

export interface ProbeInfo {
  /** ffprobe format_name, e.g. "matroska,webm" or "mov,mp4,m4a,3gp,3g2,mj2" */
  container: string;
  videoCodec: string;
  /** ffprobe profile name, e.g. "High", "Main 10"; used only for CODECS */
  videoProfile?: string;
  /** ffprobe level, e.g. 41 for H.264 4.1, 120 for HEVC 4.0; used only for CODECS */
  videoLevel?: number;
  /** first audio stream, or null when the file has none */
  audioCodec: string | null;
  /** overall bitrate of the file; 0 or NaN when ffprobe does not know */
  bitrateBps: number;
  width: number;
  height: number;
  durationS: number;
  subtitles: SubtitleTrack[];
}

export type TranscodeReason = "video-codec" | "audio-codec" | "no-audio" | "bitrate" | "container";
export type StartPolicy = "while-preparing" | "when-complete";

export type PrepDecision =
  | { ok: false; reason: "unknown-duration" | "no-video" }
  | {
      ok: true;
      mode: "repackage" | "transcode";
      /** empty for a repackage */
      transcodeReasons: TranscodeReason[];
      /** of the main rendition; the 720p one is always a transcode */
      startPolicy: StartPolicy;
      textSubtitles: SubtitleTrack[];
      imageSubtitles: SubtitleTrack[];
      needsTextSubtitles: boolean;
    };

const includes = (list: readonly string[], value: string | null | undefined) =>
  value != null && list.includes(value.toLowerCase());

export function isCopySafeContainer(container: string): boolean {
  return container
    .toLowerCase()
    .split(",")
    .some((part) => includes(COPY_SAFE_CONTAINERS, part.trim()));
}

export function decidePrep(probe: ProbeInfo, capBps: number): PrepDecision {
  if (!Number.isFinite(probe.durationS) || probe.durationS <= 0) return { ok: false, reason: "unknown-duration" };
  if (!probe.videoCodec || !(probe.width > 0) || !(probe.height > 0)) return { ok: false, reason: "no-video" };

  const reasons: TranscodeReason[] = [];
  if (!includes(COPY_VIDEO_CODECS, probe.videoCodec)) reasons.push("video-codec");
  if (probe.audioCodec === null) reasons.push("no-audio");
  else if (!includes(IOS_SAFE_AUDIO_CODECS, probe.audioCodec)) reasons.push("audio-codec");
  // strictly under the cap; an unknown bitrate cannot be shown to be under it
  if (!(Number.isFinite(probe.bitrateBps) && probe.bitrateBps > 0 && probe.bitrateBps < capBps)) {
    reasons.push("bitrate");
  }
  if (!isCopySafeContainer(probe.container)) reasons.push("container");

  const textSubtitles = probe.subtitles.filter((s) => includes(TEXT_SUBTITLE_CODECS, s.codec));
  const imageSubtitles = probe.subtitles.filter((s) => includes(IMAGE_SUBTITLE_CODECS, s.codec));
  const mode = reasons.length === 0 ? "repackage" : "transcode";

  return {
    ok: true,
    mode,
    transcodeReasons: reasons,
    startPolicy: mode === "repackage" ? "when-complete" : "while-preparing",
    textSubtitles,
    imageSubtitles,
    needsTextSubtitles: imageSubtitles.length > 0,
  };
}
