// TURN relay credentials for the camera call (T7). Her iPhone reaches only
// the laptop (Tailscale node sharing), so the two phones can't reach each
// other: all camera media relays through coturn on the laptop, and clients
// use iceTransportPolicy "relay".
//
// Credentials follow coturn's "use-auth-secret" scheme (TURN REST API):
//   username   = "<expiry unix seconds>:<personId>"
//   credential = base64(HMAC-SHA1(static-auth-secret, username))
// coturn checks the same HMAC and refuses the username once the expiry has
// passed, so the server never has to tell coturn about people.

import { createHmac, randomBytes as nodeRandomBytes, timingSafeEqual } from "node:crypto";

export const TURN_PORT = 3478;
export const TURN_TTL_S = 60 * 60;
export const TURN_SECRET_BYTES = 32;

export interface TurnIceServer {
  urls: string[];
  username: string;
  credential: string;
}

/** Spreads straight into `new RTCPeerConnection(...)`, plus when it runs out. */
export interface TurnConfig {
  iceServers: [TurnIceServer];
  iceTransportPolicy: "relay";
  /** ms since epoch; ask for fresh credentials before this */
  expiresAt: number;
}

export interface TurnDeps {
  now: () => number;
  ttlSeconds: number;
}

/** A fresh static-auth-secret: 32 random bytes as hex (safe in turnserver.conf). */
export function newTurnSecret(random: (size: number) => Buffer = nodeRandomBytes): string {
  return random(TURN_SECRET_BYTES).toString("hex");
}

export function turnSignature(secret: string, username: string): string {
  return createHmac("sha1", secret).update(username).digest("base64");
}

export function turnUrls(tailscaleIp: string): string[] {
  return [`turn:${tailscaleIp}:${TURN_PORT}?transport=udp`, `turn:${tailscaleIp}:${TURN_PORT}?transport=tcp`];
}

export function turnCredentials(
  secret: string,
  personId: string,
  tailscaleIp: string,
  deps: Partial<TurnDeps> = {},
): TurnConfig {
  const now = deps.now ?? Date.now;
  const ttl = deps.ttlSeconds ?? TURN_TTL_S;
  if (!secret) throw new Error("TURN secret is empty");
  if (!personId || personId.includes(":")) throw new Error("personId must be non-empty and have no ':'");
  if (!Number.isInteger(ttl) || ttl <= 0) throw new Error("ttlSeconds must be a positive whole number");

  const expiry = Math.floor(now() / 1000) + ttl;
  const username = `${expiry}:${personId}`;
  return {
    iceServers: [{ urls: turnUrls(tailscaleIp), username, credential: turnSignature(secret, username) }],
    iceTransportPolicy: "relay",
    expiresAt: expiry * 1000,
  };
}

/** The same check coturn makes: signature matches and the expiry is still ahead. */
export function isTurnCredentialValid(secret: string, username: string, credential: string, nowMs: number): boolean {
  const m = /^(\d+):([^:]+)$/.exec(username);
  if (!m || !secret) return false;
  if (Number(m[1]) * 1000 <= nowMs) return false;
  const want = Buffer.from(turnSignature(secret, username));
  const got = Buffer.from(credential);
  return want.length === got.length && timingSafeEqual(want, got);
}
