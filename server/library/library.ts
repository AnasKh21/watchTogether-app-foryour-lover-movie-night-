// Everything the server needs for films, built from paths: the film store
// (data/films.json), the Jellyfin client and its first-run setup
// (data/jellyfin.json, 0600), the prep runner (data/prepared/<filmId>/),
// the catalogue and the HTTP routes. server/index.ts mounts `handle` and runs
// `sweepRetention` hourly.
//
// Jellyfin may start after the app: setup is retried on demand (each
// catalogue request) until it succeeds; until then /api/films answers 503.

import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createPrepRunner } from "../prep/runner.js";
import type { SpawnFn } from "../prep/process.js";
import { createFilmStore, emptyFilmStoreData, type FilmStoreData } from "../store/films.js";
import { createCatalogue } from "./catalogue.js";
import {
  createJellyfinClient,
  ensureJellyfin,
  loadCredentials,
  saveCredentials,
  JellyfinError,
  type FetchFn,
} from "./jellyfin.js";
import { createLibraryRoutes } from "./routes.js";

export interface LibraryOptions {
  /** media folder on this laptop, mounted read-only at /media in Jellyfin */
  mediaDir: string;
  /** prepared HLS copies, e.g. data/prepared */
  preparedDir: string;
  /** e.g. data/films.json */
  filmsFile: string;
  /** e.g. data/jellyfin.json (written 0600) */
  credentialsFile: string;
  /** e.g. http://10.77.77.10:8096 */
  jellyfinUrl: string;
  /** main rendition budget: bitrateCapBps(measured upload) */
  capBps: () => number;
  fetch?: FetchFn;
  spawn?: SpawnFn;
  freeBytes?: (dir: string) => Promise<number>;
  log?: (line: string) => void;
}

function loadFilms(file: string): FilmStoreData {
  if (!existsSync(file)) return emptyFilmStoreData();
  const v = JSON.parse(readFileSync(file, "utf8")) as FilmStoreData;
  return Array.isArray(v?.films) ? v : emptyFilmStoreData();
}

function saveJsonAtomic(file: string, value: unknown): void {
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 2) + "\n");
  renameSync(tmp, file);
}

export function createLibrary(o: LibraryOptions) {
  const log = o.log ?? ((l: string) => console.log(`[library] ${l}`));
  const preparedDir = path.resolve(o.preparedDir);
  const mediaDir = path.resolve(o.mediaDir);

  const films = createFilmStore(loadFilms(o.filmsFile), { save: (d) => saveJsonAtomic(o.filmsFile, d) });
  const saved = loadCredentials(o.credentialsFile);
  const deviceId = saved?.deviceId || randomBytes(16).toString("hex");
  const jellyfin = createJellyfinClient({ baseUrl: o.jellyfinUrl, hostMediaDir: mediaDir, deviceId, ...(o.fetch ? { fetch: o.fetch } : {}) });

  let connecting: Promise<void> | null = null;
  /** Resolves once Jellyfin is set up and the client holds a key; retried after a failure. */
  function connect(): Promise<void> {
    if (jellyfin.hasAuth()) return Promise.resolve();
    connecting ??= ensureJellyfin({
      client: jellyfin,
      load: () => {
        const c = loadCredentials(o.credentialsFile);
        return c ? { ...c, deviceId: c.deviceId || deviceId } : { deviceId, userName: "ourcinema" };
      },
      save: (c) => saveCredentials(o.credentialsFile, c),
      randomBytes,
      log,
    })
      .then(() => log(`Jellyfin ready at ${o.jellyfinUrl}`))
      .finally(() => (connecting = null));
    return connecting;
  }

  /** Run a Jellyfin call; a refused key is dropped so the next call sets up again. */
  async function withJellyfin<T>(call: () => Promise<T>): Promise<T> {
    await connect();
    try {
      return await call();
    } catch (err) {
      if (err instanceof JellyfinError && err.status === 401) jellyfin.setAuth(undefined);
      throw err;
    }
  }

  const runner = createPrepRunner({
    films,
    preparedDir,
    capBps: o.capBps,
    log: (l) => log(`prep ${l}`),
    ...(o.spawn ? { spawn: o.spawn } : {}),
    ...(o.freeBytes ? { freeBytes: o.freeBytes } : {}),
    externalSubtitles: async (film) => {
      if (!film.jellyfinItemId) return [];
      const tracks = await withJellyfin(() => jellyfin.subtitleFiles(film.jellyfinItemId!));
      return tracks.filter((t) => t.external && t.hostPath).map((t) => ({ path: t.hostPath!, language: t.language }));
    },
  });
  runner.recover();

  const catalogue = createCatalogue({
    listFilms: () => withJellyfin(() => jellyfin.listFilms()),
    poster: (itemId, opts) => withJellyfin(() => jellyfin.poster(itemId, opts)),
    films,
    runner,
    log,
  });

  const routes = createLibraryRoutes({ catalogue, runner, films, preparedDir, log });

  return {
    films,
    runner,
    catalogue,
    jellyfin,
    /** start Jellyfin setup now instead of on the first catalogue request */
    connect,
    handle: routes.handle,
    /** D7: run hourly; deletes old prepared copies, never originals */
    sweepRetention: (nowMs?: number) => runner.sweepRetention(nowMs),
  };
}

export type Library = ReturnType<typeof createLibrary>;
