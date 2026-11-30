// VAPID keys: the server's own identity towards the push services (Apple,
// Google, Mozilla). Generated once on first start and kept in
// data/vapid.json (mode 0600). Changing them would silently orphan every
// phone's subscription, so a broken file is an error, never a regeneration.

import { generateKeyPairSync } from "node:crypto";
import { chmodSync, existsSync, readFileSync, statSync, writeFileSync } from "node:fs";

export interface VapidKeys {
  /** uncompressed P-256 point (65 bytes), base64url: what the browser's applicationServerKey takes */
  publicKey: string;
  /** private scalar (32 bytes), base64url */
  privateKey: string;
}

/**
 * The `sub` claim the push services may use to reach us about abuse. Never
 * the user's real address: a neutral one, or (better, see report) the app's
 * own https address.
 */
export const DEFAULT_VAPID_SUBJECT = "mailto:our-cinema@localhost.invalid";

const B64URL = /^[A-Za-z0-9_-]+$/;

export function generateVapidKeys(): VapidKeys {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const pub = publicKey.export({ format: "jwk" });
  const priv = privateKey.export({ format: "jwk" });
  const point = Buffer.concat([Buffer.from([4]), Buffer.from(pub.x!, "base64url"), Buffer.from(pub.y!, "base64url")]);
  return { publicKey: point.toString("base64url"), privateKey: priv.d! };
}

export function isVapidKeys(v: unknown): v is VapidKeys {
  if (typeof v !== "object" || v === null) return false;
  const { publicKey, privateKey } = v as Record<string, unknown>;
  if (typeof publicKey !== "string" || typeof privateKey !== "string") return false;
  if (!B64URL.test(publicKey) || !B64URL.test(privateKey)) return false;
  const pub = Buffer.from(publicKey, "base64url");
  return pub.length === 65 && pub[0] === 4 && Buffer.from(privateKey, "base64url").length === 32;
}

/** Read data/vapid.json, or create it (0600) on first start. Tightens a too-open mode. */
export function loadOrCreateVapid(file: string, generate: () => VapidKeys = generateVapidKeys): VapidKeys {
  if (existsSync(file)) {
    const v: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (!isVapidKeys(v)) throw new Error(`${file} is not a valid VAPID key file; fix or delete it (phones must then re-enable notifications)`);
    if ((statSync(file).mode & 0o077) !== 0) chmodSync(file, 0o600);
    return { publicKey: v.publicKey, privateKey: v.privateKey };
  }
  const keys = generate();
  writeFileSync(file, JSON.stringify(keys, null, 2) + "\n", { mode: 0o600, flag: "wx" });
  chmodSync(file, 0o600); // the umask can't widen it, but be explicit
  return keys;
}
