// Best-effort async writer for the metrics log (v1-spec, Step 2b).
//
//   <dir>/<nightId>.jsonl   one file per night
//   <dir>/unattached.jsonl  screenings with no night (the /lab/ bench), rotated
//                           at 10 MB to unattached-<timestamp>.jsonl
//
// write() never throws and never waits: it queues the line and returns, so the
// 500 ms room tick and the 250 ms night tick are never blocked. Each file has
// one ordered append queue (a promise chain), so lines never interleave or
// reorder. A failed append drops that event: the first failure per file is
// logged with its path and errno, every dropped event is counted per night.
//
// Directory 0700, files 0600 (both may hold the two names and film titles).

import { promises as nodeFs } from "node:fs";
import path from "node:path";
import type { MetricsEvent } from "./events.js";

export const UNATTACHED_ROTATE_BYTES = 10 * 1024 * 1024;
/** Lines waiting on one file before new ones are dropped (a stuck disk must not eat memory). */
export const MAX_PENDING_PER_FILE = 10_000;
/** v1-spec night id; anything else never becomes a path. */
export const NIGHT_ID = /^[a-z0-9]{8,16}$/;
const UNATTACHED = "unattached.jsonl";

/** The slice of node:fs/promises the writer uses (injectable for tests). */
export interface MetricsFs {
  appendFile(file: string, data: string, options: { mode: number }): Promise<void>;
  mkdir(dir: string, options: { recursive: true; mode: number }): Promise<unknown>;
  chmod(file: string, mode: number): Promise<void>;
  stat(file: string): Promise<{ size: number }>;
  rename(from: string, to: string): Promise<void>;
}

export interface MetricsWriterOptions {
  /** <DATA_DIR>/metrics */
  dir: string;
  fs?: MetricsFs;
  /** unattached.jsonl rotation threshold (bytes) */
  rotateBytes?: number;
  maxPendingPerFile?: number;
  /** where the one-per-file failure line goes */
  log?: (line: string) => void;
  /** wall clock for rotated file names */
  now?: () => number;
}

export interface MetricsWriter {
  /** Queue one event. Never throws, never blocks. */
  write(e: MetricsEvent): void;
  /** Events dropped for this night (null = unattached) since boot. */
  droppedCount(nightId: string | null): number;
  /** Resolves when every queued line has been written or dropped. */
  flush(): Promise<void>;
}

interface FileQueue {
  tail: Promise<void>;
  pending: number;
  failureLogged: boolean;
}

const errno = (err: unknown) => (err as NodeJS.ErrnoException | null)?.code ?? "UNKNOWN";
const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** 2026-12-03T09:26:00.123Z → 20261203T092600123Z (sortable, safe in a file name). */
const stamp = (ms: number) => new Date(ms).toISOString().replace(/[-:.]/g, "");

export function createMetricsWriter(opts: MetricsWriterOptions): MetricsWriter {
  const fs: MetricsFs = opts.fs ?? nodeFs;
  const dir = opts.dir;
  const rotateBytes = opts.rotateBytes ?? UNATTACHED_ROTATE_BYTES;
  const maxPending = opts.maxPendingPerFile ?? MAX_PENDING_PER_FILE;
  const logTo = opts.log ?? ((line: string) => console.error(line));
  const log = (line: string) => {
    try {
      logTo(line);
    } catch {
      // a broken logger must not break the queue
    }
  };
  const now = opts.now ?? Date.now;
  const unattachedFile = path.join(dir, UNATTACHED);

  const queues = new Map<string, FileQueue>();
  const dropped = new Map<string | null, number>();
  let dirReady: Promise<void> | null = null;
  /** bytes in unattached.jsonl; null until read from disk (it survives restarts) */
  let unattachedSize: number | null = null;
  let lastStamp = "";
  let stampRepeat = 0;
  let rotateFailureLogged = false;

  const drop = (night: string | null) => dropped.set(night, (dropped.get(night) ?? 0) + 1);

  function ensureDir(): Promise<void> {
    dirReady ??= (async () => {
      await fs.mkdir(dir, { recursive: true, mode: 0o700 });
      // mkdir leaves an existing folder's mode alone; the metrics folder is ours.
      await fs.chmod(dir, 0o700).catch(() => {});
    })().catch((err: unknown) => {
      dirReady = null; // try again with the next event
      throw err;
    });
    return dirReady;
  }

  function rotatedName(): string {
    const s = stamp(now());
    stampRepeat = s === lastStamp ? stampRepeat + 1 : 0;
    lastStamp = s;
    return path.join(dir, `unattached-${s}${stampRepeat ? `-${stampRepeat}` : ""}.jsonl`);
  }

  async function rotateIfFull(incoming: number): Promise<void> {
    if (unattachedSize === null) {
      unattachedSize = await fs.stat(unattachedFile).then((s) => s.size, () => 0);
    }
    if (unattachedSize === 0 || unattachedSize + incoming <= rotateBytes) return;
    const to = rotatedName();
    try {
      await fs.rename(unattachedFile, to);
      unattachedSize = 0;
    } catch (err) {
      if (errno(err) === "ENOENT") {
        unattachedSize = 0;
        return;
      }
      // Keep appending to the full file rather than lose events.
      if (!rotateFailureLogged) {
        rotateFailureLogged = true;
        log(`[metrics] couldn't rotate ${unattachedFile} → ${to} (${errno(err)}): ${message(err)}`);
      }
    }
  }

  async function append(file: string, line: string): Promise<void> {
    await ensureDir();
    const bytes = Buffer.byteLength(line);
    if (file === unattachedFile) await rotateIfFull(bytes);
    await fs.appendFile(file, line, { mode: 0o600 });
    if (file === unattachedFile && unattachedSize !== null) unattachedSize += bytes;
  }

  function write(e: MetricsEvent): void {
    try {
      const night = e.nightId !== null && NIGHT_ID.test(e.nightId) ? e.nightId : null;
      const file = night ? path.join(dir, `${night}.jsonl`) : unattachedFile;
      let line: string;
      try {
        // at, event, nightId first, then the event's own fields.
        const { at, event, nightId, ...fields } = e;
        line = JSON.stringify({ at, event, nightId, ...fields }) + "\n";
      } catch {
        drop(night);
        return;
      }

      let q = queues.get(file);
      if (!q) queues.set(file, (q = { tail: Promise.resolve(), pending: 0, failureLogged: false }));
      if (q.pending >= maxPending) {
        drop(night);
        return;
      }
      const queue = q;
      queue.pending++;
      queue.tail = queue.tail
        .then(() => append(file, line))
        .catch((err: unknown) => {
          drop(night);
          if (!queue.failureLogged) {
            queue.failureLogged = true;
            log(`[metrics] couldn't write ${file} (${errno(err)}): ${message(err)}. Later failures for this file are only counted.`);
          }
        })
        .finally(() => {
          queue.pending--;
        });
    } catch {
      // never into the room
    }
  }

  return {
    write,
    droppedCount: (nightId) => dropped.get(nightId !== null && NIGHT_ID.test(nightId) ? nightId : null) ?? 0,
    async flush() {
      await Promise.all([...queues.values()].map((q) => q.tail));
    },
  };
}
