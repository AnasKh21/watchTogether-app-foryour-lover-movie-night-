// The full prep plan for one film: which ffmpeg runs, in which order, and the
// playlists to write before the first one starts. Pure.
//
// Approved in the design doc (T6 film prep):
//   D1  every film is prepared to HLS by the app server
//   D4  two renditions: main at the cap, then 720p at 50% of the cap,
//       encoded AFTER the main one, never in parallel. For a repackage the
//       main rendition is the copied stream; the 720p one is still a
//       transcode.
//   D5  transcodes get their media playlist up front; a repackage starts
//       only when complete
//
// Not in the design doc (chosen here):
//   - while the 720p rendition is still being encoded, the served master
//     lists the main rendition only (masterWhilePreparing). Listing a
//     variant that has no segments yet would let a phone switch to it and
//     end up in HOLD. Swap in masterWhenReady once every step is done.
//   - the text-subtitle extraction runs first: it is quick and the tracks
//     are wanted from the first minute of the night.

import { posix } from "node:path";
import { lowRenditionBps } from "./bitrate.js";
import { decidePrep, type PrepDecision, type ProbeInfo, type StartPolicy } from "./decide.js";
import {
  LOW_MAX_HEIGHT,
  MAIN_MAX_HEIGHT,
  MEDIA_PLAYLIST,
  TRANSCODE_AUDIO_CODEC,
  TRANSCODE_VIDEO_CODEC,
  buildRepackageArgs,
  buildSubtitleArgs,
  buildTranscodeArgs,
  copiedAudioCodecString,
  copiedVideoCodecString,
  scaledSize,
  subtitleFileName,
} from "./ffmpeg.js";
import { buildMasterPlaylist, buildVodPlaylist, type Variant } from "./playlist.js";

export const MASTER_PLAYLIST = "master.m3u8";
export const MAIN_RENDITION = "main";
export const LOW_RENDITION = "720p";

export interface RenditionPlan {
  name: typeof MAIN_RENDITION | typeof LOW_RENDITION;
  dir: string;
  mode: "copy" | "transcode";
  variant: Variant;
  /** the media playlist to write before encoding; null when ffmpeg writes it (copy) */
  upfrontPlaylist: string | null;
  args: string[];
}

export interface PrepStep {
  name: "subtitles" | typeof MAIN_RENDITION | typeof LOW_RENDITION;
  args: string[];
}

export type PrepPlan =
  | { ok: false; reason: "unknown-duration" | "no-video" }
  | {
      ok: true;
      filmId: string;
      dir: string;
      decision: Extract<PrepDecision, { ok: true }>;
      startPolicy: StartPolicy;
      main: RenditionPlan;
      low: RenditionPlan;
      /** WebVTT files written by the subtitles step, relative to dir */
      subtitleFiles: string[];
      masterWhilePreparing: string;
      masterWhenReady: string;
      /** run strictly in this order, one at a time */
      steps: PrepStep[];
    };

export interface PrepPlanInput {
  filmId: string;
  sourcePath: string;
  /** root of all prepared copies, e.g. "prepared" */
  outRoot: string;
  probe: ProbeInfo;
  capBps: number;
}

export function buildPrepPlan(input: PrepPlanInput): PrepPlan {
  const { probe, capBps, sourcePath } = input;
  const decision = decidePrep(probe, capBps);
  if (!decision.ok) return decision;

  const dir = posix.join(input.outRoot, input.filmId);
  const hasAudio = probe.audioCodec !== null;
  const transcodeCodecs = hasAudio ? [TRANSCODE_VIDEO_CODEC, TRANSCODE_AUDIO_CODEC] : [TRANSCODE_VIDEO_CODEC];

  const transcode = (name: RenditionPlan["name"], totalBps: number, maxHeight: number): RenditionPlan => {
    const outDir = posix.join(dir, name);
    const size = scaledSize(probe.width, probe.height, maxHeight);
    return {
      name,
      dir: outDir,
      mode: "transcode",
      variant: { uri: `${name}/${MEDIA_PLAYLIST}`, bandwidthBps: totalBps, ...size, codecs: transcodeCodecs },
      upfrontPlaylist: buildVodPlaylist(probe.durationS),
      args: buildTranscodeArgs({
        sourcePath,
        outDir,
        totalBps,
        ...size,
        sourceWidth: probe.width,
        sourceHeight: probe.height,
        hasAudio,
      }),
    };
  };

  let main: RenditionPlan;
  if (decision.mode === "repackage") {
    const outDir = posix.join(dir, MAIN_RENDITION);
    const audio = copiedAudioCodecString(probe.audioCodec ?? "");
    main = {
      name: MAIN_RENDITION,
      dir: outDir,
      mode: "copy",
      variant: {
        uri: `${MAIN_RENDITION}/${MEDIA_PLAYLIST}`,
        // the copy's own average; decidePrep guarantees it is under the cap
        bandwidthBps: probe.bitrateBps,
        width: probe.width,
        height: probe.height,
        codecs: [copiedVideoCodecString(probe.videoCodec, probe.videoProfile, probe.videoLevel), ...(audio ? [audio] : [])],
      },
      upfrontPlaylist: null,
      args: buildRepackageArgs({ sourcePath, outDir, videoCodec: probe.videoCodec }),
    };
  } else {
    main = transcode(MAIN_RENDITION, capBps, MAIN_MAX_HEIGHT);
  }
  const low = transcode(LOW_RENDITION, lowRenditionBps(capBps), LOW_MAX_HEIGHT);

  const steps: PrepStep[] = [];
  if (decision.textSubtitles.length > 0) {
    steps.push({ name: "subtitles", args: buildSubtitleArgs(sourcePath, dir, decision.textSubtitles) });
  }
  steps.push({ name: MAIN_RENDITION, args: main.args }, { name: LOW_RENDITION, args: low.args });

  return {
    ok: true,
    filmId: input.filmId,
    dir,
    decision,
    startPolicy: decision.startPolicy,
    main,
    low,
    subtitleFiles: decision.textSubtitles.map(subtitleFileName),
    masterWhilePreparing: buildMasterPlaylist([main.variant]),
    masterWhenReady: buildMasterPlaylist([main.variant, low.variant]),
    steps,
  };
}
