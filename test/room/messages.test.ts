import { describe, expect, it } from "vitest";
import { parseClientMessage } from "../../server/room/messages.js";

// Phones are trusted to be who their token says, not to send well-formed
// messages. Anything malformed is dropped before it reaches the room.
describe("parseClientMessage", () => {
  it.each([
    [{ type: "beat" }],
    [{ type: "ping", clientSentAt: 5 }],
    [{ type: "start", filmId: "f1" }],
    [{ type: "start", filmId: "f1", positionS: 12.5 }],
    [{ type: "ack", prepareId: "p1", bufferedAheadS: 4 }],
    [{ type: "missed", prepareId: "p1" }],
    [{ type: "report", positionS: 10, bufferedAheadS: 3 }],
    [{ type: "report", positionS: 10, bufferedAheadS: 3, seekLatencyMs: 280 }],
    [{ type: "pause" }],
    [{ type: "pause", reason: "snack break" }],
    [{ type: "ready" }],
    [{ type: "turn-refresh" }],
    [{ type: "self-mute", muted: true }],
    [{ type: "resync" }],
    [{ type: "leave" }],
    [{ type: "rejoin" }],
    [{ type: "hidden" }],
    [{ type: "self-mute", muted: false }],
    [{ type: "mic", state: "whispering" }],
    [{ type: "mic", state: "muted" }],
    [{ type: "log", check: "S1", event: "answer", data: { a: 1 } }],
  ])("accepts %j", (msg) => {
    expect(parseClientMessage(JSON.stringify(msg))).toEqual(msg);
  });

  it.each([
    ["not json", "{"],
    ["unknown type", JSON.stringify({ type: "launch-missiles" })],
    ["start without a film", JSON.stringify({ type: "start" })],
    ["negative position", JSON.stringify({ type: "report", positionS: -1, bufferedAheadS: 3 })],
    ["NaN-ish buffer", JSON.stringify({ type: "report", positionS: 1, bufferedAheadS: "lots" })],
    ["mic set to open by a phone", JSON.stringify({ type: "mic", state: "open" })],
    ["absurd seek latency", JSON.stringify({ type: "report", positionS: 1, bufferedAheadS: 1, seekLatencyMs: 600_000 })],
    ["huge film id", JSON.stringify({ type: "start", filmId: "x".repeat(200) })],
    ["array", JSON.stringify([1, 2])],
    ["self-mute without a boolean", JSON.stringify({ type: "self-mute", muted: "yes" })],
  ])("rejects %s", (_label, raw) => {
    expect(parseClientMessage(raw)).toBeNull();
  });

  it("trims a pause reason to 60 characters", () => {
    const msg = parseClientMessage(JSON.stringify({ type: "pause", reason: "a".repeat(100) }));
    expect(msg).toEqual({ type: "pause", reason: "a".repeat(60) });
  });
});
