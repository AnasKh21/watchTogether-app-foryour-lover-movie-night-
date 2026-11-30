// Runs a film's prep plan (plan.ts) with real ffmpeg. The process spawner,
// the probe, the free-space check and the clock are injected; the default
// deps are the real ones.
//
// Approved in the design doc (T6 film prep), applied here:
//   D4  main rendition first, then 720p, one ffmpeg at a time (queue.ts)
//   D5  a transcode's media playlists are written BEFORE encoding, so a
//       night can start while it prepares; a repackage's master appears only
//       once its main rendition is complete
//   D7  refuse to start a conversion with under 20 GiB free (retention.ts)
//   D9  one global queue: two films never encode at once
//
// Chosen here (not in the design doc):
//   - layout: <preparedDir>/<filmId>/{master.m3u8, main/, 720p/, subs/<lang>.vtt}
//   - the served master lists main only until 720p is done (plan.ts), and is
//     always replaced atomically (write + rename)
//   - a subtitle failure never fails the film: it is logged and the film
//     plays without that track. Per language, the first embedded text track
//     wins; external text files (from Jellyfin) fill the languages left.
//   - progress is ffmpeg's -progress out_time against the probed duration,
//     per step and weighted overall (subtitles 5%, a copy 10%, an encode 100%)
//   - a film left "queued"/"preparing" by a server restart is marked
//     "failed" (recover()); asking again prepares it from scratch

import { existsSync, promises as fs } from "node:fs";
import path from "node:path";
import type { FilmStore, Film, PrepState } from "../store/films.js";
import type { ProbeInfo } from "./decide.js";
import { MEDIA_PLAYLIST } from "./ffmpeg.js";
import { LOW_RENDITION, MAIN_RENDITION, MASTER_PLAYLIST, buildPrepPlan, type PrepStep } from "./plan.js";
import { probeFile } from "./probe.js";
import { defaultSpawn, runProcess, type SpawnFn } from "./process.js";
import { createPrepQueue } from "./queue.js";
import { canStartPrep, filmsToDelete } from "./retention.js";

export const SUBS_DIR = "subs";
export const FILM_ID_RE = /^[0-9a-f]{16}$/;
const STEP_WEIGHT = { subtitles: 0.05, copy: 0.1, transcode: 1 };

export interface ExternalSubtitle {
  /** host path of a text subtitle file (.srt, .ass, .vtt) */
  path: string;
  language?: string | null;
}

export interface PrepProgress {
  step: string;
  /** 0..100 for the running step */
  stepPercent: number;
  /** 0..100 for the whole film */
  percent: number;
}

export type PrepFailure = "unknown-duration" | "no-video" | "disk-full" | "ffmpeg" | "probe" | "interrupted" | "missing-source";

export class PrepError extends Error {
  constructor(
    readonly reason: PrepFailure,
    message: string = reason,
  ) {
    super(message);
  }
}

export interface PrepRunnerDeps {
  films: FilmStore;
  /** absolute; one directory per film id below it */
  preparedDir: string;
  /** total bitrate of the main rendition (bitrateCapBps of the measured upload) */
  capBps: () => number;
  spawn?: SpawnFn;
  ffmpegPath?: string;
  probe?: (sourcePath: string) => Promise<ProbeInfo>;
  /** free bytes on the disk holding dir */
  freeBytes?: (dir: string) => Promise<number>;
  externalSubtitles?: (film: Film) => Promise<ExternalSubtitle[]>;
  log?: (line: string) => void;
  /** called on every step start and finish (tests time the steps with it) */
  onStep?: (filmId: string, step: string, phase: "start" | "done") => void;
}

export type PrepareResult =
  | { ok: true; state: PrepState; done: Promise<void> }
  | { ok: false; reason: "unknown-film" | "disk-full" };

export async function statfsFreeBytes(dir: string): Promise<number> {
  const s = await fs.statfs(dir);
  return Number(s.bavail) * Number(s.bsize);
}

/** "eng", "fr" → itself; anything else → "und". */
export function subtitleLang(language: string | null | undefined): string {
  const l = (language ?? "").trim().toLowerCase();
  return /^[a-z]{2,3}$/.test(l) ? l : "und";
}

/** Parse one `-progress` line into seconds of output time, or null. */
export function progressSeconds(line: string): number | null {
  const eq = line.indexOf("=");
  if (eq < 0) return null;
  const key = line.slice(0, eq).trim();
  const value = line.slice(eq + 1).trim();
  if (key === "out_time_us" || key === "out_time_ms") {
    // both are microseconds (ffmpeg's out_time_ms has always been µs)
    const us = Number(value);
    return Number.isFinite(us) && us >= 0 ? us / 1e6 : null;
  }
  if (key === "out_time") {
    const m = /^(-?\d+):(\d{2}):(\d{2}(?:\.\d+)?)$/.exec(value);
    if (!m) return null;
    const s = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
    return s >= 0 ? s : null;
  }
  return null;
}

async function writeAtomic(file: string, text: string): Promise<void> {
  const tmp = `${file}.tmp`;
  await fs.writeFile(tmp, text);
  await fs.rename(tmp, file);
}

export function createPrepRunner(deps: PrepRunnerDeps) {
  const { films, preparedDir } = deps;
  const spawn = deps.spawn ?? defaultSpawn;
  const ffmpeg = deps.ffmpegPath ?? "ffmpeg";
  const probe = deps.probe ?? ((p: string) => probeFile(p, { spawn }));
  const freeBytes = deps.freeBytes ?? statfsFreeBytes;
  const log = deps.log ?? ((line: string) => console.log(`[prep] ${line}`));
  const progress = new Map<string, PrepProgress>();
  const errors = new Map<string, PrepFailure>();

  const filmDir = (id: string) => path.join(preparedDir, id);
  const masterPath = (id: string) => path.join(filmDir(id), MASTER_PLAYLIST);

  function runFfmpeg(args: readonly string[], durationS: number, onPercent: (p: number) => void): Promise<string> {
    return runProcess(spawn, ffmpeg, ["-progress", "pipe:1", "-nostats", "-loglevel", "warning", ...args], {
      onStdoutLine: (line) => {
        if (line === "progress=end") return onPercent(100);
        const s = progressSeconds(line);
        if (s !== null && durationS > 0) onPercent(Math.min(100, (s / durationS) * 100));
      },
    });
  }

  /** Move each language's first extracted track to subs/<lang>.vtt; add external ones. */
  async function organiseSubtitles(film: Film, dir: string, extracted: { file: string; language?: string }[]): Promise<void> {
    const subsDir = path.join(dir, SUBS_DIR);
    await fs.mkdir(subsDir, { recursive: true });
    const have = new Set<string>();
    for (const t of extracted) {
      const from = path.join(dir, t.file);
      const lang = subtitleLang(t.language);
      if (have.has(lang) || !existsSync(from)) continue;
      await fs.rename(from, path.join(subsDir, `${lang}.vtt`));
      have.add(lang);
    }
    const external = deps.externalSubtitles ? await deps.externalSubtitles(film).catch(() => []) : [];
    for (const ext of external) {
      const lang = subtitleLang(ext.language);
      if (have.has(lang)) continue;
      try {
        await runProcess(spawn, ffmpeg, ["-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-i", ext.path, "-c:s", "webvtt", path.join(subsDir, `${lang}.vtt`)]);
        have.add(lang);
      } catch (err) {
        log(`${film.id}: external subtitle ${ext.path} skipped: ${(err as Error).message}`);
      }
    }
  }

  async function runFilm(id: string): Promise<void> {
    const film = films.get(id);
    if (!film || !FILM_ID_RE.test(id)) throw new PrepError("missing-source", `no film ${id}`);
    films.setPrepState(id, "preparing", []);
    progress.set(id, { step: "probe", stepPercent: 0, percent: 0 });
    errors.delete(id);
    try {
      await fs.mkdir(preparedDir, { recursive: true });
      if (!canStartPrep(await freeBytes(preparedDir).catch(() => NaN))) {
        throw new PrepError("disk-full", "under 20 GiB free, not starting");
      }
      if (!existsSync(film.sourcePath)) throw new PrepError("missing-source", `source missing: ${film.sourcePath}`);

      let info: ProbeInfo;
      try {
        info = await probe(film.sourcePath);
      } catch (err) {
        throw new PrepError("probe", (err as Error).message);
      }
      const plan = buildPrepPlan({ filmId: id, sourcePath: film.sourcePath, outRoot: preparedDir, probe: info, capBps: deps.capBps() });
      if (!plan.ok) throw new PrepError(plan.reason);
      log(`${id}: ${plan.decision.mode}${plan.decision.transcodeReasons.length ? ` (${plan.decision.transcodeReasons.join(", ")})` : ""}`);

      const dir = filmDir(id);
      await fs.rm(dir, { recursive: true, force: true });
      for (const r of [plan.main, plan.low]) {
        await fs.mkdir(r.dir, { recursive: true });
        // D5: the whole VOD playlist exists before the first segment does
        if (r.upfrontPlaylist !== null) await writeAtomic(path.join(r.dir, MEDIA_PLAYLIST), r.upfrontPlaylist);
      }
      if (plan.main.mode === "transcode") await writeAtomic(masterPath(id), plan.masterWhilePreparing);

      const weight = (s: PrepStep) =>
        s.name === "subtitles" ? STEP_WEIGHT.subtitles : s.name === MAIN_RENDITION && plan.main.mode === "copy" ? STEP_WEIGHT.copy : STEP_WEIGHT.transcode;
      const total = plan.steps.reduce((sum, s) => sum + weight(s), 0) + (plan.steps.some((s) => s.name === "subtitles") ? 0 : STEP_WEIGHT.subtitles);
      let doneWeight = 0;
      const subtitleTracks = plan.decision.textSubtitles.map((t, i) => ({ file: plan.subtitleFiles[i]!, language: t.language }));

      if (!plan.steps.some((s) => s.name === "subtitles")) {
        await organiseSubtitles(film, dir, []);
        doneWeight += STEP_WEIGHT.subtitles;
      }
      for (const step of plan.steps) {
        const w = weight(step);
        const report = (stepPercent: number) =>
          progress.set(id, { step: step.name, stepPercent, percent: Math.min(100, ((doneWeight + (w * stepPercent) / 100) / total) * 100) });
        report(0);
        deps.onStep?.(id, step.name, "start");
        if (step.name === "subtitles") {
          try {
            await runFfmpeg(step.args, info.durationS, report);
          } catch (err) {
            log(`${id}: subtitle extraction failed, playing without: ${(err as Error).message}`);
          }
          await organiseSubtitles(film, dir, subtitleTracks);
        } else {
          try {
            await runFfmpeg(step.args, info.durationS, report);
          } catch (err) {
            throw new PrepError("ffmpeg", `${step.name}: ${(err as Error).message}`);
          }
          if (step.name === MAIN_RENDITION) {
            films.setPrepState(id, "preparing", [MAIN_RENDITION]);
            if (plan.main.mode === "copy") await writeAtomic(masterPath(id), plan.masterWhilePreparing);
          } else if (step.name === LOW_RENDITION) {
            await writeAtomic(masterPath(id), plan.masterWhenReady);
          }
        }
        doneWeight += w;
        report(100);
        deps.onStep?.(id, step.name, "done");
      }
      films.setPrepState(id, "ready", [MAIN_RENDITION, LOW_RENDITION]);
      log(`${id}: ready`);
    } catch (err) {
      const reason = err instanceof PrepError ? err.reason : "ffmpeg";
      errors.set(id, reason);
      films.setPrepState(id, "failed");
      log(`${id}: failed (${reason}): ${(err as Error).message}`);
      throw err;
    } finally {
      progress.delete(id);
    }
  }

  const queue = createPrepQueue<string, void>(runFilm);
  const inQueue = (id: string) => queue.running() === id || queue.waiting().includes(id);

  return {
    queue,
    filmDir,
    masterPath,
    progress: (id: string): PrepProgress | null => progress.get(id) ?? null,
    lastError: (id: string): PrepFailure | null => errors.get(id) ?? null,
    /** queued or encoding right now (held segment requests wait only then) */
    isBusy: inQueue,

    /** Queue a film; idempotent for a film already queued, preparing or ready. */
    async prepare(id: string): Promise<PrepareResult> {
      const film = films.get(id);
      if (!film) return { ok: false, reason: "unknown-film" };
      if (inQueue(id)) return { ok: true, state: film.prepState, done: queue.enqueue(id, id) };
      if (film.prepState === "ready" && existsSync(masterPath(id))) return { ok: true, state: "ready", done: Promise.resolve() };
      await fs.mkdir(preparedDir, { recursive: true });
      if (!canStartPrep(await freeBytes(preparedDir).catch(() => NaN))) return { ok: false, reason: "disk-full" };
      if (inQueue(id)) return { ok: true, state: film.prepState, done: queue.enqueue(id, id) };
      errors.delete(id);
      films.setPrepState(id, "queued", []);
      const done = queue.enqueue(id, id);
      done.catch(() => {}); // the failure is recorded in the store and lastError
      return { ok: true, state: "queued", done };
    },

    /**
     * D7 retention, meant to run hourly: delete prepared copies 14 days after
     * their last night unless kept. Only <preparedDir>/<id> is removed, never
     * the original. Returns the ids swept.
     */
    async sweepRetention(nowMs: number = Date.now()): Promise<string[]> {
      const swept: string[] = [];
      for (const f of filmsToDelete(films.all().filter((x) => !inQueue(x.id)), nowMs)) {
        const dir = filmDir(f.id);
        const source = path.resolve(f.sourcePath);
        if (!FILM_ID_RE.test(f.id) || source === dir || source.startsWith(dir + path.sep)) continue;
        await fs.rm(dir, { recursive: true, force: true });
        films.setPrepState(f.id, "none");
        errors.delete(f.id);
        swept.push(f.id);
      }
      if (swept.length) log(`retention: removed prepared copies of ${swept.join(", ")}`);
      return swept;
    },

    /** After a restart: nothing is encoding, whatever the store says. */
    recover(): void {
      for (const f of films.all()) {
        if (inQueue(f.id)) continue;
        if (f.prepState === "queued" || f.prepState === "preparing") {
          errors.set(f.id, "interrupted");
          films.setPrepState(f.id, "failed");
        } else if (f.prepState === "ready" && !existsSync(masterPath(f.id))) {
          films.setPrepState(f.id, "none");
        }
      }
    },
  };
}

export type PrepRunner = ReturnType<typeof createPrepRunner>;
