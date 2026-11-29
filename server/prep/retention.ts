// Retention and disk guard for prepared copies. Pure: the caller passes the
// clock and the free space, and does the deleting.
//
// Approved in the design doc (T6 film prep):
//   D7  a prepared copy (both renditions) is deleted 14 days after its film's
//       last night unless keep is true; originals are never touched.
//       Refuse to start a conversion when free disk is under 20 GB.
//
// Chosen here (not in the design doc):
//   - lastNightAt null (prepared but never watched) is never deleted: it was
//     prepared for a night that has not happened yet, and the disk guard
//     already stops new preps from filling the disk.
//   - a film that is queued or preparing is never deleted, even if old:
//     it is being prepared again for an upcoming night.
//   - "20 GB" is 20 GiB (20 * 1024^3 bytes), the stricter reading.

import type { Film } from "../store/films.js";

export const RETENTION_DAYS = 14;
export const RETENTION_MS = RETENTION_DAYS * 24 * 60 * 60 * 1000;
export const MIN_FREE_BYTES = 20 * 1024 ** 3;

export type RetentionFilm = Pick<Film, "id" | "prepState" | "renditions" | "keep" | "lastNightAt">;

/**
 * Films whose prepared copy should be deleted now. The caller removes their
 * prepared directory only (never sourcePath) and sets prepState "none".
 */
export function filmsToDelete<F extends RetentionFilm>(films: readonly F[], nowMs: number): F[] {
  return films.filter(
    (f) =>
      !f.keep &&
      f.lastNightAt !== null &&
      f.prepState !== "queued" &&
      f.prepState !== "preparing" &&
      (f.renditions.length > 0 || f.prepState === "ready" || f.prepState === "failed") &&
      nowMs - f.lastNightAt >= RETENTION_MS,
  );
}

/** True when there is at least 20 GiB free; unknown free space refuses. */
export function canStartPrep(freeBytes: number): boolean {
  return Number.isFinite(freeBytes) && freeBytes >= MIN_FREE_BYTES;
}
