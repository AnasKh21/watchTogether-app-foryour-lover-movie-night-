import { describe, expect, it } from "vitest";
import { isKnownPushHost, validateSubscription } from "../../server/notify/subscription.js";

// Realistic key material: a 65-byte uncompressed point and a 16-byte secret.
const P256DH = Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 7)]).toString("base64url");
const AUTH = Buffer.alloc(16, 9).toString("base64url");
const keys = { p256dh: P256DH, auth: AUTH };

const APPLE = "https://web.push.apple.com/QGuQyavXutnMH1abcdEFGH_ijklmnop-QRSTUV";
const FCM = "https://fcm.googleapis.com/fcm/send/dE3abc:APA91bHxyz";

describe("validateSubscription", () => {
  it.each([
    ["Apple", { endpoint: APPLE, keys }],
    ["Apple regional host", { endpoint: "https://api.push.apple.com/abc", keys }],
    ["FCM", { endpoint: FCM, keys }],
    ["Mozilla", { endpoint: "https://updates.push.services.mozilla.com/wpush/v2/gAAAA", keys }],
    ["Windows", { endpoint: "https://wns2-par02p.notify.windows.com/w/?token=BQYAAA", keys }],
    ["padded keys", { endpoint: APPLE, keys: { p256dh: P256DH + "=", auth: AUTH + "==" } }],
    ["with expirationTime", { endpoint: FCM, expirationTime: null, keys }],
  ])("accepts %s", (_name, sub) => {
    const r = validateSubscription(sub);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.subscription).toEqual({ endpoint: sub.endpoint, keys });
      expect(Object.keys(r.subscription)).toEqual(["endpoint", "keys"]);
    }
  });

  it.each([
    ["nothing", undefined, "not-an-object"],
    ["an array", [APPLE], "not-an-object"],
    ["no endpoint", { keys }, "bad-endpoint"],
    ["not a URL", { endpoint: "web.push.apple.com/x", keys }, "bad-endpoint"],
    ["http", { endpoint: "http://web.push.apple.com/x", keys }, "not-https"],
    ["unknown host", { endpoint: "https://evil.example.com/x", keys }, "unknown-push-service"],
    ["lookalike host", { endpoint: "https://web.push.apple.com.evil.example/x", keys }, "unknown-push-service"],
    ["bare suffix", { endpoint: "https://push.apple.com/x", keys }, "unknown-push-service"],
    ["internal address", { endpoint: "https://127.0.0.1/x", keys }, "unknown-push-service"],
    ["credentials", { endpoint: "https://a:b@web.push.apple.com/x", keys }, "bad-endpoint"],
    ["custom port", { endpoint: "https://web.push.apple.com:8443/x", keys }, "bad-endpoint"],
    ["oversized endpoint", { endpoint: APPLE + "a".repeat(1100), keys }, "too-large"],
    ["missing keys", { endpoint: APPLE }, "bad-keys"],
    ["missing auth", { endpoint: APPLE, keys: { p256dh: P256DH } }, "bad-keys"],
    ["short p256dh", { endpoint: APPLE, keys: { p256dh: P256DH.slice(0, 40), auth: AUTH } }, "bad-keys"],
    ["oversized p256dh", { endpoint: APPLE, keys: { p256dh: P256DH + "A".repeat(500), auth: AUTH } }, "bad-keys"],
    ["compressed point", { endpoint: APPLE, keys: { p256dh: Buffer.concat([Buffer.from([2]), Buffer.alloc(64, 7)]).toString("base64url"), auth: AUTH } }, "bad-keys"],
    ["oversized auth", { endpoint: APPLE, keys: { p256dh: P256DH, auth: AUTH + AUTH } }, "bad-keys"],
    ["non-base64url auth", { endpoint: APPLE, keys: { p256dh: P256DH, auth: "+/+/+/+/+/+/+/+/+/+/+/" } }, "bad-keys"],
    ["numeric keys", { endpoint: APPLE, keys: { p256dh: 1, auth: 2 } }, "bad-keys"],
  ])("rejects %s", (_name, sub, reason) => {
    expect(validateSubscription(sub)).toEqual({ ok: false, reason });
  });

  it("knows the push hosts", () => {
    expect(isKnownPushHost("WEB.PUSH.APPLE.COM")).toBe(true);
    expect(isKnownPushHost("fcm.googleapis.com")).toBe(true);
    expect(isKnownPushHost("googleapis.com")).toBe(false);
    expect(isKnownPushHost(".notify.windows.com")).toBe(false);
  });
});
