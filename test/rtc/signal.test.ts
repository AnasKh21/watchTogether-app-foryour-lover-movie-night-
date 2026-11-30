import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import {
  MAX_CANDIDATE_BYTES,
  MAX_SDP_BYTES,
  MAX_SIGNAL_MESSAGE_BYTES,
  parseSignal,
  parseSignalMessage,
  routeSignal,
} from "../../server/rtc/signal.js";

const SDP = "v=0\r\no=- 4611731400430051336 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\na=group:BUNDLE 0 1\r\n";
const CAND = "candidate:842163049 1 udp 41885439 100.101.102.103 51234 typ relay raddr 0.0.0.0 rport 0 generation 0";

describe("parseSignal: descriptions", () => {
  it.each(["offer", "answer"] as const)("accepts an %s", (type) => {
    expect(parseSignal({ description: { type, sdp: SDP } })).toEqual({ description: { type, sdp: SDP } });
  });

  it("keeps only type and sdp", () => {
    expect(parseSignal({ description: { type: "offer", sdp: SDP, extra: "x" } })).toEqual({
      description: { type: "offer", sdp: SDP },
    });
  });

  it("accepts an sdp of exactly 20 KiB and refuses one byte more", () => {
    expect(parseSignal({ description: { type: "offer", sdp: "a".repeat(MAX_SDP_BYTES) } })).not.toBeNull();
    expect(parseSignal({ description: { type: "offer", sdp: "a".repeat(MAX_SDP_BYTES + 1) } })).toBeNull();
  });

  it("measures the sdp in UTF-8 bytes, not characters", () => {
    expect(parseSignal({ description: { type: "offer", sdp: "é".repeat(MAX_SDP_BYTES / 2) } })).not.toBeNull();
    expect(parseSignal({ description: { type: "offer", sdp: "é".repeat(MAX_SDP_BYTES / 2 + 1) } })).toBeNull();
  });

  it.each([
    ["pranswer", { type: "pranswer", sdp: SDP }],
    ["rollback", { type: "rollback", sdp: "" }],
    ["missing type", { sdp: SDP }],
    ["missing sdp", { type: "offer" }],
    ["empty sdp", { type: "offer", sdp: "" }],
    ["numeric sdp", { type: "answer", sdp: 42 }],
    ["sdp array", { type: "answer", sdp: [SDP] }],
    ["a string", "offer"],
    ["null", null],
    ["an array", [{ type: "offer", sdp: SDP }]],
  ])("refuses a description with %s", (_label, description) => {
    expect(parseSignal({ description })).toBeNull();
  });
});

describe("parseSignal: candidates", () => {
  it("accepts a relay candidate with mid and line index", () => {
    const candidate = { candidate: CAND, sdpMid: "0", sdpMLineIndex: 0 };
    expect(parseSignal({ candidate })).toEqual({ candidate });
  });

  it("accepts null mid or null index (but one must be set)", () => {
    expect(parseSignal({ candidate: { candidate: CAND, sdpMid: null, sdpMLineIndex: 1 } })).not.toBeNull();
    expect(parseSignal({ candidate: { candidate: CAND, sdpMid: "1", sdpMLineIndex: null } })).not.toBeNull();
    expect(parseSignal({ candidate: { candidate: CAND, sdpMid: null, sdpMLineIndex: null } })).toBeNull();
  });

  it("accepts the empty end-of-candidates marker", () => {
    expect(parseSignal({ candidate: { candidate: "", sdpMid: null, sdpMLineIndex: null } })).not.toBeNull();
    expect(parseSignal({ candidate: { candidate: "", sdpMid: "0", sdpMLineIndex: 0 } })).not.toBeNull();
  });

  it("drops extra fields such as usernameFragment", () => {
    expect(parseSignal({ candidate: { candidate: CAND, sdpMid: "0", sdpMLineIndex: 0, usernameFragment: "abcd" } })).toEqual({
      candidate: { candidate: CAND, sdpMid: "0", sdpMLineIndex: 0 },
    });
  });

  it("accepts a candidate of exactly 1 KiB and refuses one byte more", () => {
    const at = (n: number) => ({ candidate: { candidate: "c".repeat(n), sdpMid: "0", sdpMLineIndex: 0 } });
    expect(parseSignal(at(MAX_CANDIDATE_BYTES))).not.toBeNull();
    expect(parseSignal(at(MAX_CANDIDATE_BYTES + 1))).toBeNull();
  });

  it.each([
    ["no candidate string", { sdpMid: "0", sdpMLineIndex: 0 }],
    ["numeric candidate", { candidate: 5, sdpMid: "0", sdpMLineIndex: 0 }],
    ["missing sdpMid", { candidate: CAND, sdpMLineIndex: 0 }],
    ["missing sdpMLineIndex", { candidate: CAND, sdpMid: "0" }],
    ["numeric sdpMid", { candidate: CAND, sdpMid: 0, sdpMLineIndex: 0 }],
    ["huge sdpMid", { candidate: CAND, sdpMid: "m".repeat(65), sdpMLineIndex: 0 }],
    ["string sdpMLineIndex", { candidate: CAND, sdpMid: "0", sdpMLineIndex: "0" }],
    ["negative sdpMLineIndex", { candidate: CAND, sdpMid: "0", sdpMLineIndex: -1 }],
    ["fractional sdpMLineIndex", { candidate: CAND, sdpMid: "0", sdpMLineIndex: 0.5 }],
    ["NaN sdpMLineIndex", { candidate: CAND, sdpMid: "0", sdpMLineIndex: Number.NaN }],
    ["huge sdpMLineIndex", { candidate: CAND, sdpMid: "0", sdpMLineIndex: 1e9 }],
    ["a bare string", CAND],
    ["null", null],
  ])("refuses a candidate with %s", (_label, candidate) => {
    expect(parseSignal({ candidate })).toBeNull();
  });
});

describe("parseSignal: envelope", () => {
  it.each([
    ["undefined", undefined],
    ["null", null],
    ["a string", "offer"],
    ["a number", 7],
    ["an array", [{ description: { type: "offer", sdp: SDP } }]],
    ["an empty object", {}],
    ["an unknown key", { bye: true }],
    ["both description and candidate", { description: { type: "offer", sdp: SDP }, candidate: { candidate: CAND, sdpMid: "0", sdpMLineIndex: 0 } }],
    ["a flat RTCSessionDescription", { type: "offer", sdp: SDP }],
  ])("refuses %s", (_label, value) => {
    expect(parseSignal(value)).toBeNull();
  });
});

describe("parseSignalMessage", () => {
  const offer = { description: { type: "offer", sdp: SDP } };

  it("reads a signal frame", () => {
    expect(parseSignalMessage(JSON.stringify({ type: "signal", data: offer }))).toEqual(offer);
  });

  it("returns null for other message types so they fall through", () => {
    expect(parseSignalMessage(JSON.stringify({ type: "ping", clientSentAt: 1 }))).toBeNull();
    expect(parseSignalMessage(JSON.stringify({ type: "turn-refresh" }))).toBeNull();
  });

  it("refuses broken JSON, missing or bad data, and oversize frames", () => {
    expect(parseSignalMessage("{")).toBeNull();
    expect(parseSignalMessage(JSON.stringify({ type: "signal" }))).toBeNull();
    expect(parseSignalMessage(JSON.stringify({ type: "signal", data: { description: { type: "nope", sdp: SDP } } }))).toBeNull();
    const padded = JSON.stringify({ type: "signal", data: offer, pad: "x".repeat(MAX_SIGNAL_MESSAGE_BYTES) });
    expect(parseSignalMessage(padded)).toBeNull();
  });

  it("fits a maximum-size SDP full of escaped line breaks", () => {
    const sdp = "a=x\r\n".repeat(Math.floor(MAX_SDP_BYTES / 5));
    const raw = JSON.stringify({ type: "signal", data: { description: { type: "offer", sdp } } });
    expect(Buffer.byteLength(raw)).toBeLessThanOrEqual(MAX_SIGNAL_MESSAGE_BYTES);
    expect(parseSignalMessage(raw)).not.toBeNull();
  });
});

describe("routeSignal", () => {
  const two = [{ id: "own" }, { id: "her" }];

  it("routes to the other person, both ways", () => {
    expect(routeSignal("own", two)).toBe("her");
    expect(routeSignal("her", two)).toBe("own");
  });

  it("refuses an unknown sender", () => {
    expect(routeSignal("stranger", two)).toBeNull();
    expect(routeSignal("", two)).toBeNull();
  });

  it("refuses when there is nobody else yet", () => {
    expect(routeSignal("own", [{ id: "own" }])).toBeNull();
    expect(routeSignal("own", [])).toBeNull();
  });

  it("refuses a crowd: the call is exactly two people", () => {
    expect(routeSignal("own", [...two, { id: "third" }])).toBeNull();
  });
});

// The browser half of the call (spike/call.js) is plain JS on a global. Its
// pure helpers load fine in a bare VM context (no DOM, no WebRTC needed).
describe("spike/call.js helpers", () => {
  interface CallHelpers {
    isPolite(a: string, b: string): boolean;
    recoveryFor(pc: { signalingState: string; connectionState: string; hasRemoteDescription: boolean }, polite: boolean): string;
    micWanted(state: unknown): boolean;
    turnRefreshDelay(expiresAt: number, now: number): number;
    candidateType(line: unknown): string | null;
  }
  const sandbox: { OurCall?: CallHelpers } = {};
  runInNewContext(readFileSync(new URL("../../spike/call.js", import.meta.url), "utf8"), sandbox);
  const call = sandbox.OurCall!;

  it("gives exactly one polite side, the same whichever phone asks", () => {
    for (const [a, b] of [["own", "her"], ["p1", "p2"], ["Zed", "abe"], ["x9", "x10"]] as const) {
      expect(call.isPolite(a, b)).not.toBe(call.isPolite(b, a));
    }
    expect(call.isPolite("a", "b")).toBe(false); // first by id is impolite
    expect(call.isPolite("b", "a")).toBe(true);
  });

  it("chooses a recovery: rebuild dead pcs, resend a pending offer, else restart ICE or wait", () => {
    const pc = (signalingState: string, connectionState: string, hasRemoteDescription = true) => ({
      signalingState,
      connectionState,
      hasRemoteDescription,
    });
    expect(call.recoveryFor(pc("stable", "failed"), false)).toBe("rebuild");
    expect(call.recoveryFor(pc("stable", "closed"), true)).toBe("rebuild");
    expect(call.recoveryFor(pc("closed", "closed"), true)).toBe("rebuild");
    expect(call.recoveryFor(pc("have-local-offer", "connecting"), false)).toBe("resend-offer");
    expect(call.recoveryFor(pc("stable", "disconnected"), true)).toBe("restart-ice");
    expect(call.recoveryFor(pc("stable", "connected"), false)).toBe("restart-ice");
    expect(call.recoveryFor(pc("stable", "new", false), true)).toBe("wait");
    expect(call.recoveryFor(pc("stable", "new", false), false)).toBe("restart-ice");
  });

  it("wants the mic while whispering or open (paused), never while muted", () => {
    expect(call.micWanted("whispering")).toBe(true);
    expect(call.micWanted("open")).toBe(true);
    expect(call.micWanted("muted")).toBe(false);
    expect(call.micWanted(undefined)).toBe(false);
  });

  it("asks for a fresh relay pass 10 minutes early, never sooner than 5 s", () => {
    const now = 1_000_000;
    expect(call.turnRefreshDelay(now + 3_600_000, now)).toBe(3_000_000);
    expect(call.turnRefreshDelay(now + 60_000, now)).toBe(5000);
    expect(call.turnRefreshDelay(now - 1, now)).toBe(5000);
  });

  it("reads the candidate type from an ICE candidate line", () => {
    expect(call.candidateType(CAND)).toBe("relay");
    expect(call.candidateType("candidate:1 1 udp 2122260223 192.168.1.2 5000 typ host generation 0")).toBe("host");
    expect(call.candidateType("")).toBeNull();
    expect(call.candidateType(undefined)).toBeNull();
  });
});
