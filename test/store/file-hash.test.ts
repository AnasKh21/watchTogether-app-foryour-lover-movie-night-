import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  FILM_ID_LENGTH,
  HASH_CHUNK_BYTES,
  bufferReader,
  computeFileHash,
  filmIdFromHash,
  type FileReader,
} from "../../server/store/file-hash.js";

/** deterministic pseudo-random bytes */
function bytes(size: number, seed = 1): Buffer {
  const b = Buffer.alloc(size);
  let x = seed;
  for (let i = 0; i < size; i++) {
    x = (x * 1103515245 + 12345) >>> 0;
    b[i] = x >>> 24;
  }
  return b;
}

/** a reader that records what was read */
function spyReader(buf: Buffer) {
  const reads: Array<[number, number]> = [];
  const r: FileReader = {
    size: buf.length,
    read: async (offset, length) => {
      reads.push([offset, length]);
      return buf.subarray(offset, offset + length);
    },
  };
  return { r, reads };
}

// Eng review O7: the film id is stable across media-path changes because it
// comes from a hash of size + first and last 1 MiB.
describe("computeFileHash", () => {
  it("reads only the first and the last MiB", async () => {
    expect(HASH_CHUNK_BYTES).toBe(1024 * 1024);
    const size = 5 * HASH_CHUNK_BYTES + 17;
    const { r, reads } = spyReader(bytes(size));
    await computeFileHash(r);
    expect(reads).toEqual([
      [0, HASH_CHUNK_BYTES],
      [size - HASH_CHUNK_BYTES, HASH_CHUNK_BYTES],
    ]);
  });

  it("is the sha256 of the size, the head and the tail", async () => {
    const buf = bytes(3 * HASH_CHUNK_BYTES);
    const expected = createHash("sha256")
      .update(`size:${buf.length}\n`)
      .update(buf.subarray(0, HASH_CHUNK_BYTES))
      .update(buf.subarray(buf.length - HASH_CHUNK_BYTES))
      .digest("hex");
    expect(await computeFileHash(bufferReader(buf))).toBe(expected);
  });

  it("is the same for the same content, whatever the reader (path)", async () => {
    const buf = bytes(2 * HASH_CHUNK_BYTES + 5);
    expect(await computeFileHash(bufferReader(buf))).toBe(await computeFileHash(bufferReader(Buffer.from(buf))));
  });

  it.each([
    ["a byte in the head", (b: Buffer) => (b[10] = (b[10]! + 1) & 0xff)],
    ["a byte in the tail", (b: Buffer) => (b[b.length - 1] = (b[b.length - 1]! + 1) & 0xff)],
  ])("changes when %s changes", async (_name, mutate) => {
    const buf = bytes(3 * HASH_CHUNK_BYTES);
    const before = await computeFileHash(bufferReader(buf));
    const copy = Buffer.from(buf);
    mutate(copy);
    expect(await computeFileHash(bufferReader(copy))).not.toBe(before);
  });

  it("changes with the size even when head and tail match", async () => {
    const a = Buffer.alloc(3 * HASH_CHUNK_BYTES);
    const b = Buffer.alloc(4 * HASH_CHUNK_BYTES);
    expect(await computeFileHash(bufferReader(a))).not.toBe(await computeFileHash(bufferReader(b)));
  });

  it.each([0, 1, 1000, HASH_CHUNK_BYTES, HASH_CHUNK_BYTES + 1])("handles a %i-byte file", async (size) => {
    expect(await computeFileHash(bufferReader(bytes(size)))).toMatch(/^[0-9a-f]{64}$/);
  });

  it("refuses a short read instead of hashing garbage", async () => {
    const r: FileReader = { size: 10, read: () => new Uint8Array(3) };
    await expect(computeFileHash(r)).rejects.toThrow(/short read/);
  });

  it.each([-1, 1.5, Number.NaN])("refuses size %s", async (size) => {
    await expect(computeFileHash({ size, read: () => new Uint8Array() })).rejects.toThrow(RangeError);
  });
});

describe("filmIdFromHash", () => {
  it("takes the first 16 hex characters", () => {
    expect(FILM_ID_LENGTH).toBe(16);
    expect(filmIdFromHash("0123456789abcdef" + "f".repeat(48))).toBe("0123456789abcdef");
  });

  it.each(["", "xyz", "ABCDEF0123456789", "0123"])("refuses %j", (h) => {
    expect(() => filmIdFromHash(h)).toThrow(RangeError);
  });
});
