// ffprobe a source file and map its JSON to ProbeInfo (see decide.ts).
// The mapping is pure (mapFfprobe) and tested against recorded ffprobe output;
// probeFile only runs the process.
//
// Chosen here:
//   - cover art (disposition.attached_pic, common in MKV and MP4) is not the
//     video stream: the first real video stream is
//   - language "und" is no language
//   - duration: the container's, else the video stream's

import type { ProbeInfo, SubtitleTrack } from "./decide.js";
import { defaultSpawn, runProcess, type SpawnFn } from "./process.js";

export const FFPROBE_ARGS = ["-v", "error", "-print_format", "json", "-show_format", "-show_streams"] as const;

interface FfprobeStream {
  index?: number;
  codec_type?: string;
  codec_name?: string;
  profile?: string;
  level?: number;
  width?: number;
  height?: number;
  duration?: string;
  disposition?: { attached_pic?: number };
  tags?: Record<string, string>;
}

export interface FfprobeOutput {
  streams?: FfprobeStream[];
  format?: { format_name?: string; duration?: string; bit_rate?: string };
}

const num = (v: unknown): number => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : NaN;
};

function language(tags: Record<string, string> | undefined): string | undefined {
  const raw = tags?.language ?? tags?.LANGUAGE;
  if (!raw) return undefined;
  const lang = raw.trim().toLowerCase();
  return lang && lang !== "und" ? lang : undefined;
}

export function mapFfprobe(json: FfprobeOutput): ProbeInfo {
  const streams = json.streams ?? [];
  const video = streams.find((s) => s.codec_type === "video" && s.disposition?.attached_pic !== 1);
  const audio = streams.find((s) => s.codec_type === "audio");

  const formatDuration = num(json.format?.duration);
  const durationS = formatDuration > 0 ? formatDuration : num(video?.duration);
  const bitrate = num(json.format?.bit_rate);

  const subtitles: SubtitleTrack[] = streams
    .filter((s) => s.codec_type === "subtitle" && typeof s.index === "number")
    .map((s) => {
      const lang = language(s.tags);
      return { index: s.index!, codec: (s.codec_name ?? "unknown").toLowerCase(), ...(lang ? { language: lang } : {}) };
    });

  const info: ProbeInfo = {
    container: json.format?.format_name ?? "",
    videoCodec: (video?.codec_name ?? "").toLowerCase(),
    audioCodec: audio?.codec_name ? audio.codec_name.toLowerCase() : null,
    bitrateBps: Number.isFinite(bitrate) && bitrate > 0 ? bitrate : 0,
    width: video?.width ?? 0,
    height: video?.height ?? 0,
    durationS: Number.isFinite(durationS) ? durationS : 0,
    subtitles,
  };
  if (video?.profile) info.videoProfile = video.profile;
  if (typeof video?.level === "number" && video.level > 0) info.videoLevel = video.level;
  return info;
}

export interface ProbeDeps {
  spawn?: SpawnFn;
  ffprobePath?: string;
}

export async function probeFile(sourcePath: string, deps: ProbeDeps = {}): Promise<ProbeInfo> {
  const out = await runProcess(deps.spawn ?? defaultSpawn, deps.ffprobePath ?? "ffprobe", [...FFPROBE_ARGS, sourcePath], {
    collectStdout: true,
  });
  let json: FfprobeOutput;
  try {
    json = JSON.parse(out) as FfprobeOutput;
  } catch {
    throw new Error(`ffprobe gave no JSON for ${sourcePath}`);
  }
  return mapFfprobe(json);
}
