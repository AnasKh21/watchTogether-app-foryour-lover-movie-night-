import { createECDH } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import webpush from "web-push";
import {
  buildPayload,
  createNotify,
  PUSH_TTL_S,
  safeAppPath,
  topicFor,
  type NotifyOptions,
  type PushSender,
  type PushSendOptions,
} from "../../server/notify/notify.js";
import type { PushSubscriptionJson } from "../../server/notify/subscription.js";

let tmp: string;
let server: Server | undefined;
let base: string;

beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), "oc-notify-"));
  writeFileSync(path.join(tmp, "sw.js"), "self.addEventListener('push', () => {});\n");
});
afterEach(async () => {
  if (server) await new Promise((r) => server!.close(r));
  server = undefined;
  rmSync(tmp, { recursive: true, force: true });
});

/** A real browser-like subscription: a P-256 key and a 16-byte secret. */
function deviceSub(endpoint: string): PushSubscriptionJson {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return { endpoint, keys: { p256dh: ecdh.getPublicKey().toString("base64url"), auth: Buffer.alloc(16, 3).toString("base64url") } };
}

const pushError = (statusCode: number) => Object.assign(new Error(`Received unexpected response code ${statusCode}`), { statusCode });

interface Sent {
  sub: PushSubscriptionJson;
  payload: unknown;
  options: PushSendOptions;
}

function setup(over: Partial<NotifyOptions> = {}, answer: (endpoint: string) => Error | null = () => null) {
  const sent: Sent[] = [];
  const logs: string[] = [];
  const send: PushSender = async (sub, payload, options) => {
    sent.push({ sub, payload: JSON.parse(payload), options });
    const err = answer(sub.endpoint);
    if (err) throw err;
    return { statusCode: 201 };
  };
  const opts: NotifyOptions = {
    vapidFile: path.join(tmp, "vapid.json"),
    pushFile: path.join(tmp, "push.json"),
    swFile: path.join(tmp, "sw.js"),
    send,
    now: () => 42,
    log: (l) => logs.push(l),
    ...over,
  };
  return { n: createNotify(opts), sent, logs, opts };
}

async function serve(n: ReturnType<typeof createNotify>, me = { id: "me" }): Promise<void> {
  server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://local");
    if (!(await n.handle(req, res, url, me))) res.writeHead(418).end("not mine");
  });
  await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

const post = (p: string, body: unknown) => fetch(`${base}${p}`, { method: "POST", body: JSON.stringify(body) });

describe("payload", () => {
  it("keeps only title, body, an in-app path and a tag", () => {
    expect(buildPayload({ title: "Let's watch", body: "Anas is in the lobby", url: "/sync.html", tag: "lets-watch" })).toEqual({
      title: "Let's watch",
      body: "Anas is in the lobby",
      url: "/sync.html",
      tag: "lets-watch",
    });
    const p = buildPayload({ title: "x".repeat(500), body: "y".repeat(500), tag: "bad tag!" } as never);
    expect(p.title).toHaveLength(80);
    expect(p.body).toHaveLength(240);
    expect(p.tag).toBe("our-cinema");
    expect(p.url).toBe("/");
  });

  it("never lets a token-bearing or foreign URL through", () => {
    expect(safeAppPath("/join/SECRET")).toBe("/");
    expect(safeAppPath("/manifest/SECRET.webmanifest")).toBe("/");
    expect(safeAppPath("https://evil.example/")).toBe("/");
    expect(safeAppPath("//evil.example/")).toBe("/");
    expect(safeAppPath("/\\evil")).toBe("/");
    expect(safeAppPath("/sync.html?film=ab")).toBe("/sync.html?film=ab");
  });

  it("derives a valid Topic header from the tag", () => {
    expect(topicFor("lets-watch")).toBe("lets-watch");
    expect(topicFor("night:2026.11.30-and-a-very-long-tail")).toMatch(/^[A-Za-z0-9_-]{32}$/);
  });
});

describe("notify()", () => {
  it("sends to every device of that person with TTL 600, urgency high and a topic", async () => {
    const { n, sent } = setup();
    await serve(n);
    await post("/api/push/subscribe", { subscription: deviceSub("https://web.push.apple.com/a") });
    await post("/api/push/subscribe", { subscription: deviceSub("https://fcm.googleapis.com/fcm/send/b") });
    server!.close();
    await serve(n, { id: "her" });
    await post("/api/push/subscribe", { subscription: deviceSub("https://web.push.apple.com/c") });

    const r = await n.notify("me", { title: "Let's watch", body: "She's ready", url: "/sync.html", tag: "lets-watch" });
    expect(r).toEqual({ sent: 2, removed: 0, failed: 0 });
    expect(sent.map((s) => s.sub.endpoint)).toEqual(["https://web.push.apple.com/a", "https://fcm.googleapis.com/fcm/send/b"]);
    for (const s of sent) {
      expect(s.payload).toEqual({ title: "Let's watch", body: "She's ready", url: "/sync.html", tag: "lets-watch" });
      expect(s.options).toMatchObject({ TTL: PUSH_TTL_S, urgency: "high", topic: "lets-watch", contentEncoding: "aes128gcm" });
      expect(s.options.vapidDetails.subject).toBe("mailto:our-cinema@localhost.invalid");
      expect(s.options.vapidDetails.publicKey).toBe(n.publicKey());
      expect(Object.keys(s.sub)).toEqual(["endpoint", "keys"]);
    }
  });

  it("does nothing for a person without devices", async () => {
    const { n, sent } = setup();
    expect(await n.notify("nobody", { title: "t", body: "b" })).toEqual({ sent: 0, removed: 0, failed: 0 });
    expect(sent).toEqual([]);
  });

  it("removes subscriptions the push service says are gone (404/410) and keeps other failures", async () => {
    const status: Record<string, number> = { "https://web.push.apple.com/gone": 410, "https://web.push.apple.com/404": 404, "https://web.push.apple.com/busy": 429 };
    const { n, opts, logs } = setup({}, (e) => (status[e] ? pushError(status[e]!) : e.endsWith("/down") ? new Error("socket hang up") : null));
    await serve(n);
    for (const e of ["ok", "gone", "404", "busy", "down"]) await post("/api/push/subscribe", { subscription: deviceSub(`https://web.push.apple.com/${e}`) });

    expect(await n.notify("me", { title: "t", body: "b" })).toEqual({ sent: 1, removed: 2, failed: 2 });
    expect(n.count("me")).toBe(3);
    const saved = JSON.parse(readFileSync(opts.pushFile, "utf8"));
    expect(saved.people.me.map((s: { endpoint: string }) => s.endpoint.split("/").pop())).toEqual(["ok", "busy", "down"]);
    expect(logs.join("\n")).toMatch(/gone \(410\)/);
    expect(logs.join("\n")).toMatch(/failed: 429/);
    expect(logs.join("\n")).toMatch(/socket hang up/);
    expect(logs.join("\n")).not.toMatch(/\/ok|\/gone/); // hosts only, not endpoints
  });

  it("builds request headers web-push accepts (TTL, Urgency, Topic, aes128gcm)", async () => {
    const { n, sent } = setup();
    await serve(n);
    await post("/api/push/subscribe", { subscription: deviceSub("https://web.push.apple.com/a") });
    await n.notify("me", { title: "Let's watch", body: "b", tag: "lets-watch" });
    const s = sent[0]!;
    const details = webpush.generateRequestDetails(s.sub, JSON.stringify(s.payload), s.options);
    expect(details.headers).toMatchObject({ TTL: 600, Urgency: "high", Topic: "lets-watch", "Content-Encoding": "aes128gcm" });
    expect(details.endpoint).toBe("https://web.push.apple.com/a");
  });

  it("writes push.json 0600 and reloads it on restart", async () => {
    const first = setup();
    await serve(first.n);
    await post("/api/push/subscribe", { subscription: deviceSub("https://web.push.apple.com/a") });
    expect(statSync(first.opts.pushFile).mode & 0o777).toBe(0o600);
    const again = setup();
    expect(again.n.count("me")).toBe(1);
    expect(again.n.publicKey()).toBe(first.n.publicKey());
  });
});

describe("routes", () => {
  it("serves the service worker with the right headers", async () => {
    const { n } = setup();
    await serve(n);
    const r = await fetch(`${base}/sw.js`);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    expect(r.headers.get("service-worker-allowed")).toBe("/");
    expect(await r.text()).toContain("push");
    expect((await fetch(`${base}/sw.js`, { method: "POST" })).status).toBe(405);
  });

  it("gives the public key", async () => {
    const { n } = setup();
    await serve(n);
    const r = await fetch(`${base}/api/push/key`);
    expect(await r.json()).toEqual({ publicKey: n.publicKey() });
    expect((await post("/api/push/key", {})).status).toBe(405);
  });

  it("subscribes, rejecting bad subscriptions", async () => {
    const { n } = setup();
    await serve(n);
    const ok = await post("/api/push/subscribe", { subscription: deviceSub("https://web.push.apple.com/a") });
    expect(ok.status).toBe(201);
    expect(await ok.json()).toEqual({ count: 1 });

    const bad = await post("/api/push/subscribe", { subscription: deviceSub("https://evil.example/a") });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: "unknown-push-service" });
    expect((await post("/api/push/subscribe", {})).status).toBe(400);
    // Oversized bodies: readBody() drops the connection, or we answer 400.
    const big = await fetch(`${base}/api/push/subscribe`, { method: "POST", body: "x".repeat(10_000) }).then((r) => r.status, () => "closed");
    expect([400, "closed"]).toContain(big);
    expect((await fetch(`${base}/api/push/subscribe`)).status).toBe(405);
    expect(n.count("me")).toBe(1);
  });

  it("unsubscribes only the caller's own endpoint", async () => {
    const { n } = setup();
    await serve(n, { id: "her" });
    await post("/api/push/subscribe", { subscription: deviceSub("https://web.push.apple.com/hers") });
    server!.close();
    await serve(n, { id: "me" });
    expect(await (await post("/api/push/unsubscribe", { endpoint: "https://web.push.apple.com/hers" })).json()).toEqual({ removed: false });
    expect(n.count("her")).toBe(1);
    expect((await post("/api/push/unsubscribe", {})).status).toBe(400);

    server!.close();
    await serve(n, { id: "her" });
    expect(await (await post("/api/push/unsubscribe", { endpoint: "https://web.push.apple.com/hers" })).json()).toEqual({ removed: true });
    expect(n.count("her")).toBe(0);
  });

  it("sends a test to the caller's own devices only", async () => {
    const { n, sent } = setup();
    await serve(n, { id: "her" });
    await post("/api/push/subscribe", { subscription: deviceSub("https://web.push.apple.com/hers") });
    server!.close();
    await serve(n, { id: "me" });
    const none = await post("/api/push/test", {});
    expect(none.status).toBe(409);
    expect(await none.json()).toEqual({ error: "not-subscribed" });

    await post("/api/push/subscribe", { subscription: deviceSub("https://web.push.apple.com/mine") });
    const r = await post("/api/push/test", {});
    expect(await r.json()).toEqual({ sent: 1, removed: 0, failed: 0 });
    expect(sent.map((s) => s.sub.endpoint)).toEqual(["https://web.push.apple.com/mine"]);
    expect(sent[0]!.payload).toMatchObject({ title: "Test from Our Cinema", url: "/", tag: "test" });
  });

  it("answers 404 for unknown push routes and leaves other paths alone", async () => {
    const { n } = setup();
    await serve(n);
    expect((await post("/api/push/nope", {})).status).toBe(404);
    expect((await fetch(`${base}/api/films`)).status).toBe(418);
    expect((await fetch(`${base}/sw.json`)).status).toBe(418);
  });
});
