// The app-owned film store (eng review O7). Jellyfin knows the library; the
// app owns what it prepared, when it was last watched and whether to keep it.
//
// The id is derived from the content hash (see file-hash.ts), so it survives
// media-path changes: upserting a known hash at a new path keeps the id and
// only updates sourcePath. Two copies of the same file are one film.
//
// Storage: like identity.ts, one small JSON document (data/films.json) read
// and written whole; every change calls the injected save().

import { filmIdFromHash } from "./file-hash.js";

export type PrepState = "none" | "queued" | "preparing" | "ready" | "failed";
export const PREP_STATES: readonly PrepState[] = ["none", "queued", "preparing", "ready", "failed"];

export interface Film {
  id: string;
  tmdbId?: number;
  fileHash: string;
  jellyfinItemId?: string;
  sourcePath: string;
  prepState: PrepState;
  /** names of the renditions written so far, e.g. ["main", "720p"] */
  renditions: string[];
  keep: boolean;
  /** end of the last night this film was watched; null = never watched */
  lastNightAt: number | null;
}

export interface FilmStoreData {
  films: Film[];
}

export interface FilmUpsert {
  fileHash: string;
  sourcePath: string;
  tmdbId?: number;
  jellyfinItemId?: string;
}

export interface FilmStoreDeps {
  save: (data: FilmStoreData) => void;
}

export function emptyFilmStoreData(): FilmStoreData {
  return { films: [] };
}

export function createFilmStore(data: FilmStoreData, deps: Partial<FilmStoreDeps> = {}) {
  const save = deps.save ?? (() => {});
  const byId = (id: string) => data.films.find((f) => f.id === id) ?? null;

  function change(id: string, apply: (f: Film) => void): Film | null {
    const film = byId(id);
    if (!film) return null;
    apply(film);
    save(data);
    return film;
  }

  return {
    data: () => data,
    all: (): readonly Film[] => data.films,
    get: byId,
    byHash: (fileHash: string) => data.films.find((f) => f.fileHash === fileHash) ?? null,

    /** Add a film, or refresh a known one (same content, maybe a new path). */
    upsertByHash(u: FilmUpsert): Film {
      const id = filmIdFromHash(u.fileHash);
      const known = data.films.find((f) => f.fileHash === u.fileHash);
      if (known) {
        const before = JSON.stringify(known);
        known.sourcePath = u.sourcePath;
        if (u.tmdbId !== undefined) known.tmdbId = u.tmdbId;
        if (u.jellyfinItemId !== undefined) known.jellyfinItemId = u.jellyfinItemId;
        if (JSON.stringify(known) !== before) save(data);
        return known;
      }
      if (byId(id)) throw new Error(`film id collision for ${id}`);
      const film: Film = {
        id,
        fileHash: u.fileHash,
        sourcePath: u.sourcePath,
        prepState: "none",
        renditions: [],
        keep: false,
        lastNightAt: null,
        ...(u.tmdbId !== undefined ? { tmdbId: u.tmdbId } : {}),
        ...(u.jellyfinItemId !== undefined ? { jellyfinItemId: u.jellyfinItemId } : {}),
      };
      data.films.push(film);
      save(data);
      return film;
    },

    /** A night with this film ended at atMs; only ever moves forward. */
    markNight(id: string, atMs: number): Film | null {
      return change(id, (f) => {
        if (f.lastNightAt === null || atMs > f.lastNightAt) f.lastNightAt = atMs;
      });
    },

    setKeep(id: string, keep: boolean): Film | null {
      return change(id, (f) => {
        f.keep = keep;
      });
    },

    /**
     * Move the prep state. `renditions` replaces the list when given;
     * "none" always clears it (the prepared copy is gone).
     */
    setPrepState(id: string, state: PrepState, renditions?: readonly string[]): Film | null {
      if (!PREP_STATES.includes(state)) throw new RangeError(`unknown prep state ${state}`);
      return change(id, (f) => {
        f.prepState = state;
        if (state === "none") f.renditions = [];
        else if (renditions) f.renditions = [...renditions];
      });
    },
  };
}

export type FilmStore = ReturnType<typeof createFilmStore>;
