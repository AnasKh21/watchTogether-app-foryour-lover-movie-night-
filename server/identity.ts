// Identity for exactly two people (design: "Identity (two people, no
// sign-up)", eng review A4). Each person has a secret link /join/<token>; the
// token is stored server-side and on the phone as a cookie. A phone that lost
// its storage re-binds with a 6-character pair code shown in the other
// person's settings (5 tries per 10 minutes).
//
// Storage: the whole identity document is small and always read and written
// whole, so it lives in one JSON file (data/identity.json).

import { randomBytes as nodeRandomBytes, timingSafeEqual } from "node:crypto";

export type Role = "owner" | "partner";

export interface Person {
  id: string;
  name: string;
  role: Role;
  token: string;
  recordingConsent: boolean;
}

export interface IdentityData {
  people: Person[];
  /** personId → code that re-binds that person's phone */
  pairCodes: Record<string, string>;
  shareLink?: string;
}

export interface IdentityDeps {
  now: () => number;
  randomBytes: (size: number) => Buffer;
  save: (data: IdentityData) => void;
}

export const PAIR_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const PAIR_CODE_LENGTH = 6;
export const PAIR_MAX_FAILURES = 5;
export const PAIR_WINDOW_MS = 10 * 60_000;
export const TOKEN_COOKIE = "oc_token";
export const TAILSCALE_APP_URL = "https://apps.apple.com/app/tailscale/id1470499037";

export type RedeemResult = { ok: true; person: Person } | { ok: false; reason: "wrong" | "locked" };

export function emptyIdentityData(): IdentityData {
  return { people: [], pairCodes: {} };
}

function sameToken(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function createIdentity(data: IdentityData, deps: Partial<IdentityDeps> = {}) {
  const now = deps.now ?? Date.now;
  const random = deps.randomBytes ?? nodeRandomBytes;
  const save = deps.save ?? (() => {});
  let failures: number[] = [];

  const newToken = () => random(24).toString("base64url");
  const newId = () => random(8).toString("hex");
  const newPairCode = () =>
    Array.from(random(PAIR_CODE_LENGTH), (b) => PAIR_ALPHABET[b % PAIR_ALPHABET.length]).join("");

  const find = (role: Role) => data.people.find((p) => p.role === role) ?? null;

  function add(role: Role, name: string): Person {
    const person: Person = { id: newId(), name, role, token: newToken(), recordingConsent: false };
    data.people.push(person);
    save(data);
    return person;
  }

  return {
    data: () => data,
    people: () => data.people,

    ensureOwner(name = "You"): Person {
      return find("owner") ?? add("owner", name);
    },

    /** Create her, or rename her while keeping her link working. */
    setPartner(name: string): Person {
      const her = find("partner");
      if (!her) return add("partner", name);
      her.name = name;
      save(data);
      return her;
    },

    rename(personId: string, name: string): Person | null {
      const person = data.people.find((p) => p.id === personId);
      const clean = name.trim().slice(0, 40);
      if (!person || !clean) return null;
      person.name = clean;
      save(data);
      return person;
    },

    authenticate(token: string | undefined): Person | null {
      if (!token) return null;
      return data.people.find((p) => sameToken(p.token, token)) ?? null;
    },

    partnerOf(person: Person): Person | null {
      return data.people.find((p) => p.id !== person.id) ?? null;
    },

    pairCodeFor(personId: string): string {
      const existing = data.pairCodes[personId];
      if (existing) return existing;
      const code = newPairCode();
      data.pairCodes[personId] = code;
      save(data);
      return code;
    },

    redeemPairCode(typed: string): RedeemResult {
      const t = now();
      failures = failures.filter((at) => t - at < PAIR_WINDOW_MS);
      if (failures.length >= PAIR_MAX_FAILURES) return { ok: false, reason: "locked" };

      const code = typed.replace(/\s+/g, "").toUpperCase();
      const entry = Object.entries(data.pairCodes).find(([, c]) => sameToken(c, code));
      const person = entry ? data.people.find((p) => p.id === entry[0]) : undefined;
      if (!person) {
        failures.push(t);
        return { ok: false, reason: "wrong" };
      }
      failures = [];
      data.pairCodes[person.id] = newPairCode(); // one use only
      save(data);
      return { ok: true, person };
    },

    setShareLink(link: string): boolean {
      let url: URL;
      try {
        url = new URL(link.trim());
      } catch {
        return false;
      }
      const host = url.hostname.toLowerCase();
      if (url.protocol !== "https:" || !(host === "tailscale.com" || host.endsWith(".tailscale.com"))) return false;
      data.shareLink = url.toString();
      save(data);
      return true;
    },
  };
}

export type Identity = ReturnType<typeof createIdentity>;

export function buildInvite(i: { partnerName: string; ownerName: string; shareLink: string; joinUrl: string }): string {
  return [
    `🎟️ ${i.partnerName}, you're invited to Our Cinema, a private cinema for the two of us. From ${i.ownerName}.`,
    ``,
    `Three taps, once:`,
    `1. Install Tailscale (free), the private road to my laptop: ${TAILSCALE_APP_URL}`,
    `   Open it and sign in (Apple or Google is fine).`,
    `2. Accept my invite (it only opens my laptop, nothing else): ${i.shareLink}`,
    `3. Open your ticket, then tap Share → Add to Home Screen: ${i.joinUrl}`,
    ``,
    `See you in the lobby ♥`,
  ].join("\n");
}

export type Access = "public" | "person" | "owner";

const PUBLIC_EXACT = new Set(["/who", "/api/pair", "/style.css", "/icon.svg", "/favicon.ico"]);
const OWNER_EXACT = new Set(["/setup", "/api/invite", "/api/partner", "/api/restart"]);

/** Every route needs a person's token, except the ways in (eng review A4). */
export function accessFor(pathname: string): Access {
  if (pathname.startsWith("/join/") || pathname.startsWith("/manifest/") || PUBLIC_EXACT.has(pathname)) return "public";
  if (OWNER_EXACT.has(pathname)) return "owner";
  return "person";
}

export const TOKEN_COOKIE_MAX_AGE_S = 400 * 24 * 3600;

/**
 * True over HTTPS (the Tailscale address, or an https forwarded protocol).
 * The PC test link is plain http://localhost, where browsers drop Secure
 * cookies, so the ticket wouldn't stick there.
 */
export function isSecureRequest(host: string | undefined, forwardedProto: string | undefined): boolean {
  if (forwardedProto?.split(",")[0]?.trim().toLowerCase() === "https") return true;
  const h = (host ?? "").toLowerCase().replace(/:\d+$/, "");
  return !(h === "localhost" || h === "127.0.0.1" || h === "[::1]" || h === "");
}

export function tokenCookie(token: string, secure: boolean): string {
  return `${TOKEN_COOKIE}=${encodeURIComponent(token)}; Path=/; Max-Age=${TOKEN_COOKIE_MAX_AGE_S}; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`;
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    if (k) out[k] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
