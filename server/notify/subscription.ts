// Strict validation of a browser PushSubscription (its toJSON() shape).
// The server will POST to the endpoint, so only https URLs on the known push
// services are accepted: anything else would let a page make the laptop
// call arbitrary hosts.

export interface PushSubscriptionJson {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export type ValidateResult =
  | { ok: true; subscription: PushSubscriptionJson }
  | { ok: false; reason: "not-an-object" | "bad-endpoint" | "not-https" | "unknown-push-service" | "bad-keys" | "too-large" };

export const MAX_ENDPOINT_LENGTH = 1024;
/** Uncompressed P-256 point: 65 bytes starting with 0x04. */
const P256DH_BYTES = 65;
/** Auth secret: 16 bytes. */
const AUTH_BYTES = 16;

const EXACT_HOSTS = new Set(["web.push.apple.com", "fcm.googleapis.com", "updates.push.services.mozilla.com"]);
const HOST_SUFFIXES = [".push.apple.com", ".notify.windows.com"];

export function isKnownPushHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return EXACT_HOSTS.has(h) || HOST_SUFFIXES.some((s) => h.endsWith(s) && h.length > s.length);
}

/** base64url (optionally padded) that decodes to exactly `bytes` bytes. */
function isB64Url(value: unknown, bytes: number): value is string {
  if (typeof value !== "string") return false;
  const bare = value.replace(/={0,2}$/, "");
  if (!/^[A-Za-z0-9_-]+$/.test(bare) || bare.length !== Math.ceil((bytes * 4) / 3)) return false;
  return Buffer.from(bare, "base64url").length === bytes;
}

export function validateSubscription(value: unknown): ValidateResult {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return { ok: false, reason: "not-an-object" };
  const { endpoint, keys } = value as Record<string, unknown>;

  if (typeof endpoint !== "string" || endpoint.length === 0) return { ok: false, reason: "bad-endpoint" };
  if (endpoint.length > MAX_ENDPOINT_LENGTH) return { ok: false, reason: "too-large" };
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return { ok: false, reason: "bad-endpoint" };
  }
  if (url.protocol !== "https:") return { ok: false, reason: "not-https" };
  if (url.username || url.password || url.port || url.hash) return { ok: false, reason: "bad-endpoint" };
  if (!isKnownPushHost(url.hostname)) return { ok: false, reason: "unknown-push-service" };

  if (typeof keys !== "object" || keys === null) return { ok: false, reason: "bad-keys" };
  const { p256dh, auth } = keys as Record<string, unknown>;
  if (!isB64Url(p256dh, P256DH_BYTES) || Buffer.from(p256dh.replace(/=+$/, ""), "base64url")[0] !== 4) {
    return { ok: false, reason: "bad-keys" };
  }
  if (!isB64Url(auth, AUTH_BYTES)) return { ok: false, reason: "bad-keys" };

  return {
    ok: true,
    // The endpoint is kept exactly as the browser gave it (unsubscribe matches on it).
    subscription: { endpoint, keys: { p256dh: p256dh.replace(/=+$/, ""), auth: auth.replace(/=+$/, "") } },
  };
}
