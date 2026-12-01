import { describe, expect, it } from "vitest";
import { parseNightMessage } from "../../server/night/messages.js";

// The night page is trusted to be who its token says, not to send
// well-formed messages. Anything malformed is dropped (null) and falls
// through to the room parser in server/index.ts.
describe("parseNightMessage", () => {
  it.each([
    [{ type: "night-join" }],
    [{ type: "night-call" }],
    [{ type: "night-leave" }],
    [{ type: "night-done" }],
    [{ type: "night-practice" }],
    [{ type: "night-practice-stop" }],
    [{ type: "night-vote", filmId: "0123456789abcdef", vote: "no" }],
    [{ type: "night-vote", filmId: "f1", vote: "yes" }],
    [{ type: "night-vote", filmId: "f1", vote: "cuddle" }],
    [{ type: "night-nominate", filmId: "f1" }],
    [{ type: "night-draw", seq: 1, reactionMs: 231.5 }],
    [{ type: "night-draw", seq: 7, falseStart: true }],
    [{ type: "night-taps", seq: 2, count: 0, final: false }],
    [{ type: "night-taps", seq: 2, count: 143, final: true }],
  ])("accepts %j", (msg) => {
    expect(parseNightMessage(JSON.stringify(msg))).toEqual(msg);
  });

  it("drops extra fields", () => {
    expect(parseNightMessage(JSON.stringify({ type: "night-call", by: "her" }))).toEqual({ type: "night-call" });
    expect(parseNightMessage(JSON.stringify({ type: "night-practice", winner: "me" }))).toEqual({ type: "night-practice" });
  });

  it.each([
    ["not json", "{"],
    ["an array", "[]"],
    ["a room message", JSON.stringify({ type: "start", filmId: "f1" })],
    ["unknown type", JSON.stringify({ type: "night-cheat" })],
    ["practice in the wrong case", JSON.stringify({ type: "Night-Practice" })],
    ["practice as a string", JSON.stringify("night-practice")],
    ["vote without film", JSON.stringify({ type: "night-vote", vote: "yes" })],
    ["vote with a bad film id", JSON.stringify({ type: "night-vote", filmId: "../etc", vote: "yes" })],
    ["unknown vote", JSON.stringify({ type: "night-vote", filmId: "f1", vote: "maybe" })],
    ["nominate without film", JSON.stringify({ type: "night-nominate" })],
    ["draw without seq", JSON.stringify({ type: "night-draw", reactionMs: 200 })],
    ["draw with fractional seq", JSON.stringify({ type: "night-draw", seq: 1.5, reactionMs: 200 })],
    ["draw with nothing", JSON.stringify({ type: "night-draw", seq: 1 })],
    ["draw with both", JSON.stringify({ type: "night-draw", seq: 1, reactionMs: 200, falseStart: true })],
    ["draw falseStart false", JSON.stringify({ type: "night-draw", seq: 1, falseStart: false })],
    ["negative reaction", JSON.stringify({ type: "night-draw", seq: 1, reactionMs: -5 })],
    ["absurd reaction", JSON.stringify({ type: "night-draw", seq: 1, reactionMs: 1e9 })],
    ["string reaction", JSON.stringify({ type: "night-draw", seq: 1, reactionMs: "200" })],
    ["taps without final", JSON.stringify({ type: "night-taps", seq: 1, count: 3 })],
    ["negative taps", JSON.stringify({ type: "night-taps", seq: 1, count: -1, final: false })],
    ["fractional taps", JSON.stringify({ type: "night-taps", seq: 1, count: 2.5, final: false })],
    ["absurd taps", JSON.stringify({ type: "night-taps", seq: 1, count: 1e6, final: true })],
  ])("rejects %s", (_label, raw) => {
    expect(parseNightMessage(raw)).toBeNull();
  });
});
