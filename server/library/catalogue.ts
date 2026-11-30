// The catalogue the phones see: Jellyfin's films joined with the app's film
// store (eng review O7). Every Jellyfin item is hashed (size + first/last
// MiB, file-hash.ts) and upserted, so a film keeps its id, prep state and
// keep flag when its file is renamed or moved.
//
// Chosen here:
//   - the Jellyfin listing is cached for 30 s; hashes are cached per
//     (path, size, mtime), so a refresh reads 2 MiB only for new files
//   - a Jellyfin item whose file is not on this laptop is left out
//   - when Jellyfin is down the last good listing is served, marked stale

import { existsSync, readdirSync, promises as fs } from "node:fs";
import path from "node:path";
import type { PrepRunner } from "../prep/runner.js";
import { SUBS_DIR } from "../prep/runner.js";
import { computeFileHash } from "../store/file-hash.js";
import type { FilmStore } from "../store/films.js";
import type { JellyfinFilm } from "./jellyfin.js";

export const CATALOGUE_TTL_MS = 30_000;

export interface CatalogueFilm {
  /** the app's film id (stable across renames); use it everywhere */
  id: string;
  name: string;
  year: number | null;
  overview: string | null;
  runtimeS: number | null;
  /** /api/films/<id>/poster, or null when Jellyfin has no poster */
  posterUrl: string | null;
  prepState: "none" | "queued" | "preparing" | "ready" | "failed";
  /** 0..100 while queued or preparing, else null */
  progress: number | null;
  /** why the last preparation failed, else null */
  prepError: string | null;
  keep: boolean;
  /** /films/<id>/master.m3u8 once it exists (a transcode: right after it starts) */
  masterUrl: string | null;
  /** WebVTT languages, each at /films/<id>/subs/<lang>.vtt */
  subtitles: string[];
}

export interface CatalogueDeps {
  listFilms: () => Promise<JellyfinFilm[]>;
  poster: (itemId: string, o: { tag?: string | null }) => Promise<{ body: Buffer; contentType: string } | null>;
  films: FilmStore;
  runner: Pick<PrepRunner, "masterPath" | "filmDir" | "progress" | "lastError">;
  hashFile?: (file: string) => Promise<string>;
  now?: () => number;
  ttlMs?: number;
  log?: (line: string) => void;
}

export async function hashFile(file: string): Promise<string> {
  const fh = await fs.open(file, "r");
  try {
    const { size } = await fh.stat();
    return await computeFileHash({
      size,
      read: async (offset, length) => {
        const buf = Buffer.alloc(length);
        const { bytesRead } = await fh.read(buf, 0, length, offset);
        return buf.subarray(0, bytesRead);
      },
    });
  } finally {
    await fh.close();
  }
}

interface Entry {
  filmId: string;
  jf: JellyfinFilm;
}

export function createCatalogue(deps: CatalogueDeps) {
  const now = deps.now ?? Date.now;
  const ttl = deps.ttlMs ?? CATALOGUE_TTL_MS;
  const hash = deps.hashFile ?? hashFile;
  const log = deps.log ?? ((l: string) => console.log(`[library] ${l}`));
  const hashes = new Map<string, { size: number; mtimeMs: number; hash: string }>();
  const skipped = new Set<string>();
  let entries: Entry[] | null = null;
  let fetchedAt = -Infinity;
  let inflight: Promise<Entry[]> | null = null;

  async function fileHash(file: string): Promise<string | null> {
    let st;
    try {
      st = await fs.stat(file);
    } catch {
      return null;
    }
    if (!st.isFile()) return null;
    const known = hashes.get(file);
    if (known && known.size === st.size && known.mtimeMs === st.mtimeMs) return known.hash;
    const h = await hash(file);
    hashes.set(file, { size: st.size, mtimeMs: st.mtimeMs, hash: h });
    return h;
  }

  async function load(): Promise<Entry[]> {
    const items = await deps.listFilms();
    const out: Entry[] = [];
    const seen = new Set<string>();
    for (const jf of items) {
      const h = jf.hostPath ? await fileHash(jf.hostPath).catch(() => null) : null;
      if (!h) {
        if (!skipped.has(jf.containerPath)) log(`not on this laptop, left out: ${jf.containerPath}`);
        skipped.add(jf.containerPath);
        continue;
      }
      const film = deps.films.upsertByHash({
        fileHash: h,
        sourcePath: jf.hostPath!,
        jellyfinItemId: jf.itemId,
        ...(jf.tmdbId !== undefined ? { tmdbId: jf.tmdbId } : {}),
      });
      if (seen.has(film.id)) continue; // two copies of one file are one film
      seen.add(film.id);
      out.push({ filmId: film.id, jf });
    }
    return out;
  }

  async function current(): Promise<{ entries: Entry[]; stale: boolean }> {
    if (entries && now() - fetchedAt < ttl) return { entries, stale: false };
    inflight ??= load().finally(() => (inflight = null));
    try {
      entries = await inflight;
      fetchedAt = now();
      return { entries, stale: false };
    } catch (err) {
      if (!entries) throw err;
      log(`Jellyfin unavailable, serving the last listing: ${(err as Error).message}`);
      return { entries, stale: true };
    }
  }

  function view(e: Entry): CatalogueFilm | null {
    const film = deps.films.get(e.filmId);
    if (!film) return null;
    const busy = film.prepState === "queued" || film.prepState === "preparing";
    const subsDir = path.join(deps.runner.filmDir(film.id), SUBS_DIR);
    const subtitles = existsSync(subsDir)
      ? readdirSync(subsDir)
          .filter((f) => /^[a-z]{2,3}\.vtt$/.test(f))
          .map((f) => f.slice(0, -4))
          .sort()
      : [];
    return {
      id: film.id,
      name: e.jf.name,
      year: e.jf.year,
      overview: e.jf.overview,
      runtimeS: e.jf.runtimeS,
      posterUrl: e.jf.imageTag ? `/api/films/${film.id}/poster` : null,
      prepState: film.prepState,
      progress: busy ? Math.round((deps.runner.progress(film.id)?.percent ?? 0) * 10) / 10 : null,
      prepError: film.prepState === "failed" ? (deps.runner.lastError(film.id) ?? "unknown") : null,
      keep: film.keep,
      masterUrl: existsSync(deps.runner.masterPath(film.id)) ? `/films/${film.id}/master.m3u8` : null,
      subtitles,
    };
  }

  return {
    async list(): Promise<{ films: CatalogueFilm[]; stale: boolean }> {
      const c = await current();
      return { films: c.entries.map(view).filter((f): f is CatalogueFilm => f !== null), stale: c.stale };
    },

    async poster(filmId: string): Promise<{ body: Buffer; contentType: string } | null> {
      let e = entries?.find((x) => x.filmId === filmId);
      if (!e) e = (await current()).entries.find((x) => x.filmId === filmId);
      if (!e || !e.jf.imageTag) return null;
      return deps.poster(e.jf.itemId, { tag: e.jf.imageTag });
    },

    /** forget the cached listing (e.g. after adding files) */
    invalidate(): void {
      fetchedAt = -Infinity;
    },
  };
}

export type Catalogue = ReturnType<typeof createCatalogue>;
