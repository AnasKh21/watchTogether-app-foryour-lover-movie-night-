import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import webpush from "web-push";
import { DEFAULT_VAPID_SUBJECT, generateVapidKeys, isVapidKeys, loadOrCreateVapid } from "../../server/notify/vapid.js";

let tmp: string;
beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), "oc-vapid-"));
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

describe("VAPID keys", () => {
  it("generates a P-256 pair that web-push accepts", () => {
    const k = generateVapidKeys();
    expect(isVapidKeys(k)).toBe(true);
    expect(Buffer.from(k.publicKey, "base64url")).toHaveLength(65);
    const headers = webpush.getVapidHeaders("https://web.push.apple.com", DEFAULT_VAPID_SUBJECT, k.publicKey, k.privateKey, "aes128gcm");
    expect(headers.Authorization).toMatch(/^vapid t=.+, k=/);
  });

  it("uses a neutral subject, never a real address", () => {
    expect(DEFAULT_VAPID_SUBJECT).toBe("mailto:our-cinema@localhost.invalid");
  });

  it("creates data/vapid.json once with mode 0600, then reuses it", () => {
    const file = path.join(tmp, "vapid.json");
    let made = 0;
    const gen = () => (made++, generateVapidKeys());
    const first = loadOrCreateVapid(file, gen);
    expect(existsSync(file)).toBe(true);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(first);

    const again = loadOrCreateVapid(file, gen);
    expect(again).toEqual(first);
    expect(made).toBe(1);
  });

  it("tightens a too-open file", () => {
    const file = path.join(tmp, "vapid.json");
    writeFileSync(file, JSON.stringify(generateVapidKeys()));
    chmodSync(file, 0o644);
    loadOrCreateVapid(file);
    expect(statSync(file).mode & 0o777).toBe(0o600);
  });

  it("refuses a broken file instead of silently regenerating", () => {
    const file = path.join(tmp, "vapid.json");
    writeFileSync(file, JSON.stringify({ publicKey: "abc", privateKey: "def" }));
    expect(() => loadOrCreateVapid(file)).toThrow(/not a valid VAPID/);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ publicKey: "abc", privateKey: "def" });
  });
});
