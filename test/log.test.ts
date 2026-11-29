import { describe, expect, it } from "vitest";
import { MAX_LOG_BYTES, parseClientLog } from "../server/log.js";

// Eng review O3: with no Mac there is no Safari Web Inspector, so the phone
// sends its logs to the server. The server must accept well-formed entries and
// refuse junk without crashing.
describe("parseClientLog", () => {
  it("accepts a spike result and stamps the server time", () => {
    const raw = JSON.stringify({ check: "S6", event: "seek-latency", data: { ms: 412 } });
    const entry = parseClientLog(raw, 1_700_000_000_000);
    expect(entry).toEqual({
      ok: true,
      entry: { at: 1_700_000_000_000, check: "S6", event: "seek-latency", data: { ms: 412 } },
    });
  });

  it("rejects bodies over the size limit", () => {
    const raw = JSON.stringify({ check: "S1", event: "x", data: "a".repeat(MAX_LOG_BYTES) });
    expect(parseClientLog(raw, 0)).toEqual({ ok: false, reason: "too-large" });
  });

  it("rejects invalid JSON", () => {
    expect(parseClientLog("{nope", 0)).toEqual({ ok: false, reason: "invalid-json" });
  });

  it("rejects entries without a check id and event name", () => {
    expect(parseClientLog(JSON.stringify({ event: "x" }), 0)).toEqual({ ok: false, reason: "missing-fields" });
    expect(parseClientLog(JSON.stringify({ check: "S1" }), 0)).toEqual({ ok: false, reason: "missing-fields" });
  });

  it("rejects a check id that isn't a short label", () => {
    const raw = JSON.stringify({ check: "<script>", event: "x" });
    expect(parseClientLog(raw, 0)).toEqual({ ok: false, reason: "missing-fields" });
  });
});
