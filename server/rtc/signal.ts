// Camera-call signalling (T8). The two phones negotiate WebRTC over the room's
// WebSocket: each sends {type:"signal", data} and the server forwards it to
// the OTHER person's sockets as {type:"signal", from, data}. The server never
// reads the SDP; it only checks the shape and size, so a phone can't push
// junk (or huge blobs) at the other phone.
//
// data is exactly one of
//   { description: { type: "offer" | "answer", sdp } }          sdp ≤ 20 KiB
//   { candidate: { candidate, sdpMid, sdpMLineIndex } }          candidate ≤ 1 KiB
// (the MDN "perfect negotiation" message shape).

export const MAX_SDP_BYTES = 20 * 1024;
export const MAX_CANDIDATE_BYTES = 1024;
/** A whole {type:"signal"} WebSocket message: the SDP plus JSON escaping (\r\n → 4 bytes). */
export const MAX_SIGNAL_MESSAGE_BYTES = 32 * 1024;
const MAX_MID_LENGTH = 64;
const MAX_MLINE_INDEX = 1024;

export interface SignalDescription {
  type: "offer" | "answer";
  sdp: string;
}

export interface SignalCandidate {
  candidate: string;
  sdpMid: string | null;
  sdpMLineIndex: number | null;
}

export type SignalData = { description: SignalDescription } | { candidate: SignalCandidate };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const bytes = (s: string) => Buffer.byteLength(s, "utf8");

function parseDescription(v: unknown): SignalDescription | null {
  if (!isObj(v)) return null;
  if (v.type !== "offer" && v.type !== "answer") return null;
  if (typeof v.sdp !== "string" || v.sdp.length === 0 || bytes(v.sdp) > MAX_SDP_BYTES) return null;
  return { type: v.type, sdp: v.sdp };
}

function parseCandidate(v: unknown): SignalCandidate | null {
  if (!isObj(v)) return null;
  // "" is legal: it is the end-of-candidates marker.
  if (typeof v.candidate !== "string" || bytes(v.candidate) > MAX_CANDIDATE_BYTES) return null;
  const mid = v.sdpMid;
  if (mid !== null && (typeof mid !== "string" || mid.length > MAX_MID_LENGTH)) return null;
  const index = v.sdpMLineIndex;
  if (index !== null && (typeof index !== "number" || !Number.isInteger(index) || index < 0 || index > MAX_MLINE_INDEX)) {
    return null;
  }
  // Both fields must be present (null is fine); a real candidate needs one of
  // them to land (addIceCandidate throws otherwise), end-of-candidates doesn't.
  if (mid === undefined || index === undefined) return null;
  if (mid === null && index === null && v.candidate !== "") return null;
  return { candidate: v.candidate, sdpMid: mid, sdpMLineIndex: index };
}

/** Strict check of a signal's `data`. Anything that isn't exactly one description or one candidate → null. */
export function parseSignal(value: unknown): SignalData | null {
  if (!isObj(value)) return null;
  const hasDescription = value.description !== undefined;
  const hasCandidate = value.candidate !== undefined;
  if (hasDescription === hasCandidate) return null;
  if (hasDescription) {
    const description = parseDescription(value.description);
    return description ? { description } : null;
  }
  const candidate = parseCandidate(value.candidate);
  return candidate ? { candidate } : null;
}

/**
 * A raw WebSocket text frame → the signal's data, or null when it isn't a
 * valid {type:"signal"} message (other message types also give null, so the
 * caller can fall through to parseClientMessage).
 */
export function parseSignalMessage(raw: string): SignalData | null {
  if (bytes(raw) > MAX_SIGNAL_MESSAGE_BYTES) return null;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isObj(v) || v.type !== "signal") return null;
  return parseSignal(v.data);
}

/** Who gets a signal from `fromId`: the one other person. Unknown sender, nobody else, or a crowd → null. */
export function routeSignal(fromId: string, people: readonly { id: string }[]): string | null {
  if (!people.some((p) => p.id === fromId)) return null;
  const others = people.filter((p) => p.id !== fromId);
  const [only, ...rest] = others;
  return only && rest.length === 0 ? only.id : null;
}
