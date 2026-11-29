// Content fingerprint of a film file (eng review O7). Reading a whole 20 GB
// file would take minutes, so the hash covers the size plus the first and the
// last 1 MiB. It does not depend on the path, so moving or renaming the file
// keeps the same hash, and therefore the same film id.
//
// The file reader is injected: tests pass a Buffer, the server passes an
// fs.FileHandle wrapper.

import { createHash } from "node:crypto";

export const HASH_CHUNK_BYTES = 1024 * 1024;
export const FILM_ID_LENGTH = 16;

export interface FileReader {
  size: number;
  /** read exactly `length` bytes starting at `offset` */
  read: (offset: number, length: number) => Uint8Array | Promise<Uint8Array>;
}

/** sha256 hex of "size:<n>" + first MiB + last MiB (overlapping for small files). */
export async function computeFileHash(file: FileReader): Promise<string> {
  if (!Number.isSafeInteger(file.size) || file.size < 0) throw new RangeError(`bad file size ${file.size}`);
  const len = Math.min(HASH_CHUNK_BYTES, file.size);
  const head = await file.read(0, len);
  const tail = await file.read(file.size - len, len);
  if (head.length !== len || tail.length !== len) throw new Error("short read while hashing");
  return createHash("sha256").update(`size:${file.size}\n`).update(head).update(tail).digest("hex");
}

/** The app's film id: stable for as long as the file content is the same. */
export function filmIdFromHash(fileHash: string): string {
  if (!/^[0-9a-f]{16,}$/.test(fileHash)) throw new RangeError("film hash must be lowercase hex");
  return fileHash.slice(0, FILM_ID_LENGTH);
}

/** A FileReader over an in-memory buffer (tests, small files). */
export function bufferReader(buf: Uint8Array): FileReader {
  return { size: buf.length, read: (offset, length) => buf.subarray(offset, offset + length) };
}
