import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  isTurnCredentialValid,
  newTurnSecret,
  turnCredentials,
  TURN_PORT,
  TURN_SECRET_BYTES,
  TURN_TTL_S,
} from "../../server/rtc/turn.js";

const SECRET = "0123456789abcdef0123456789abcdef";
const IP = "100.101.102.103";
const NOW = 1_700_000_000_500; // ms, deliberately not on a whole second

describe("constants", () => {
  it("uses port 3478, one-hour credentials and 32-byte secrets", () => {
    expect(TURN_PORT).toBe(3478);
    expect(TURN_TTL_S).toBe(3600);
    expect(TURN_SECRET_BYTES).toBe(32);
  });
});

describe("turnCredentials (coturn use-auth-secret)", () => {
  it("matches an HMAC-SHA1 computed independently with node:crypto", () => {
    const c = turnCredentials(SECRET, "person1", IP, { now: () => NOW });
    const server = c.iceServers[0];
    const expectedUser = "1700003600:person1";
    expect(server.username).toBe(expectedUser);
    expect(server.credential).toBe(createHmac("sha1", SECRET).update(expectedUser).digest("base64"));
  });

  it("matches a fixed vector computed with openssl", () => {
    // printf '%s' '1700003600:person1' | openssl dgst -sha1 -hmac 0123456789abcdef0123456789abcdef -binary | base64
    const c = turnCredentials(SECRET, "person1", IP, { now: () => NOW });
    expect(c.iceServers[0].credential).toBe("s+LXa91ucdGo8j219ZoDqIbhOlY=");
  });

  it("expires one hour (whole seconds) after now by default, or after a chosen TTL", () => {
    const c = turnCredentials(SECRET, "p", IP, { now: () => NOW });
    expect(c.expiresAt).toBe(1_700_000_000_000 + 3600 * 1000);
    expect(c.iceServers[0].username.split(":")[0]).toBe(String(1_700_000_000 + 3600));
    const short = turnCredentials(SECRET, "p", IP, { now: () => NOW, ttlSeconds: 60 });
    expect(short.expiresAt).toBe(1_700_000_060_000);
  });

  it("gives each person a different username and credential", () => {
    const a = turnCredentials(SECRET, "anas", IP, { now: () => NOW }).iceServers[0];
    const b = turnCredentials(SECRET, "lina", IP, { now: () => NOW }).iceServers[0];
    expect(a.username).not.toBe(b.username);
    expect(a.credential).not.toBe(b.credential);
    expect(a.username.endsWith(":anas")).toBe(true);
  });

  it("points UDP and TCP at the laptop's Tailscale IP and forces relay", () => {
    const c = turnCredentials(SECRET, "p", IP, { now: () => NOW });
    expect(c.iceServers[0].urls).toEqual([
      "turn:100.101.102.103:3478?transport=udp",
      "turn:100.101.102.103:3478?transport=tcp",
    ]);
    expect(c.iceTransportPolicy).toBe("relay");
  });

  it("refuses an empty secret, a bad person id or a bad TTL", () => {
    expect(() => turnCredentials("", "p", IP)).toThrow();
    expect(() => turnCredentials(SECRET, "", IP)).toThrow();
    expect(() => turnCredentials(SECRET, "a:b", IP)).toThrow();
    expect(() => turnCredentials(SECRET, "p", IP, { ttlSeconds: 0 })).toThrow();
    expect(() => turnCredentials(SECRET, "p", IP, { ttlSeconds: 1.5 })).toThrow();
  });
});

describe("isTurnCredentialValid", () => {
  const { username, credential } = turnCredentials(SECRET, "p", IP, { now: () => NOW }).iceServers[0];

  it("accepts a fresh credential until the expiry second", () => {
    expect(isTurnCredentialValid(SECRET, username, credential, NOW)).toBe(true);
    expect(isTurnCredentialValid(SECRET, username, credential, 1_700_003_599_999)).toBe(true);
    expect(isTurnCredentialValid(SECRET, username, credential, 1_700_003_600_000)).toBe(false);
  });

  it("rejects a wrong secret, a tampered username or credential, and junk", () => {
    expect(isTurnCredentialValid("other", username, credential, NOW)).toBe(false);
    expect(isTurnCredentialValid(SECRET, username.replace(":p", ":q"), credential, NOW)).toBe(false);
    expect(isTurnCredentialValid(SECRET, "9999999999:p", credential, NOW)).toBe(false);
    expect(isTurnCredentialValid(SECRET, username, credential.slice(1), NOW)).toBe(false);
    expect(isTurnCredentialValid(SECRET, "p", credential, NOW)).toBe(false);
    expect(isTurnCredentialValid(SECRET, "abc:p", credential, NOW)).toBe(false);
    expect(isTurnCredentialValid("", username, credential, NOW)).toBe(false);
  });
});

describe("newTurnSecret", () => {
  it("is 64 hex characters from 32 random bytes", () => {
    let asked = 0;
    const s = newTurnSecret((n) => ((asked = n), Buffer.alloc(n, 0xab)));
    expect(asked).toBe(32);
    expect(s).toBe("ab".repeat(32));
    expect(newTurnSecret()).toMatch(/^[0-9a-f]{64}$/);
    expect(newTurnSecret()).not.toBe(newTurnSecret());
  });
});
