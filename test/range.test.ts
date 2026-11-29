import { describe, expect, it } from "vitest";
import { parseRange } from "../server/range.js";

// iOS Safari refuses to play a video file unless the server answers byte-range
// requests (it probes with "bytes=0-1" first).
describe("parseRange", () => {
  const size = 1000;

  it("returns the whole file when there is no Range header", () => {
    expect(parseRange(undefined, size)).toEqual({ kind: "full" });
  });

  it("parses Safari's first probe", () => {
    expect(parseRange("bytes=0-1", size)).toEqual({ kind: "partial", start: 0, end: 1 });
  });

  it("parses an open-ended range", () => {
    expect(parseRange("bytes=500-", size)).toEqual({ kind: "partial", start: 500, end: 999 });
  });

  it("parses a suffix range", () => {
    expect(parseRange("bytes=-100", size)).toEqual({ kind: "partial", start: 900, end: 999 });
  });

  it("clamps an end past the file size", () => {
    expect(parseRange("bytes=900-5000", size)).toEqual({ kind: "partial", start: 900, end: 999 });
  });

  it("rejects a start past the end of the file", () => {
    expect(parseRange("bytes=1000-", size)).toEqual({ kind: "unsatisfiable" });
  });

  it("rejects malformed and multi-range headers", () => {
    expect(parseRange("bytes=abc", size)).toEqual({ kind: "unsatisfiable" });
    expect(parseRange("bytes=5-1", size)).toEqual({ kind: "unsatisfiable" });
    expect(parseRange("bytes=0-1,5-9", size)).toEqual({ kind: "unsatisfiable" });
    expect(parseRange("items=0-1", size)).toEqual({ kind: "unsatisfiable" });
  });
});
