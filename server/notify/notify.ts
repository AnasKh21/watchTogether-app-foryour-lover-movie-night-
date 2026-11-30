// Web Push for the two phones: when one of you taps "Let's watch", the other
// gets a real notification even with the app closed (iOS 16.4+, Home Screen
// app only). server/index.ts builds this once, mounts `handle` among the
// person routes, and calls `notify(personId, ...)` from the evening flow.
//
//   GET  /sw.js                   the service worker (scope /)
//   GET  /api/push/key            { publicKey }  (VAPID, for applicationServerKey)
//   POST /api/push/subscribe      { subscription }  → 201 { count }
//   POST /api/push/unsubscribe    { endpoint }      → 200 { removed }
//   POST /api/push/test           sends "Test from Our Cinema" to your own devices
//
// Payloads carry only a title, a body, an in-app path and a tag: never a
// token or a secret (the push service and Apple see the ciphertext only, but
// the lock screen shows the text to anyone).

import { promises as fs, renameSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import webpush from "web-push";
import { readJson, sendJson } from "../http-util.js";
import { createPushStore, loadPushData, type PushData } from "./store.js";
import { validateSubscription, type PushSubscriptionJson } from "./subscription.js";
import { DEFAULT_VAPID_SUBJECT, loadOrCreateVapid } from "./vapid.js";

/** Undelivered pushes expire after 10 minutes: "Let's watch" is stale after that. */
export const PUSH_TTL_S = 600;
export const SEND_TIMEOUT_MS = 10_000;

export interface NotifyPayload {
  title: string;
  body: string;
  /** in-app path opened on tap, e.g. "/sync.html"; defaults to "/" */
  url?: string;
  /** notifications with the same tag replace each other instead of stacking */
  tag?: string;
}

export interface PushSendOptions {
  TTL: number;
  urgency: "high";
  topic: string;
  contentEncoding: "aes128gcm";
  timeout: number;
  vapidDetails: { subject: string; publicKey: string; privateKey: string };
}

/** Sends one encrypted push; rejects with an error carrying `statusCode` on a non-2xx answer (like web-push). */
export type PushSender = (subscription: PushSubscriptionJson, payload: string, options: PushSendOptions) => Promise<unknown>;

export interface NotifyResult {
  sent: number;
  /** dead subscriptions removed (push service said 404/410) */
  removed: number;
  /** other failures; those subscriptions are kept */
  failed: number;
}

export interface NotifyOptions {
  /** e.g. data/vapid.json (created 0600 on first start) */
  vapidFile: string;
  /** e.g. data/push.json */
  pushFile: string;
  /** e.g. spike/sw.js */
  swFile: string;
  /** VAPID `sub`: an https URL of the app or a neutral mailto; never a real address */
  subject?: string;
  send?: PushSender;
  now?: () => number;
  log?: (line: string) => void;
}

const DEFAULT_TAG = "our-cinema";
const TAG_RE = /^[A-Za-z0-9_.:-]{1,64}$/;

const defaultSender: PushSender = (subscription, payload, options) =>
  webpush.sendNotification(subscription, payload, options);

/** Only an in-app path; ticket and manifest paths carry a token, so they fall back to "/". */
export function safeAppPath(url: unknown): string {
  if (typeof url !== "string" || !url.startsWith("/") || url.startsWith("//") || url.includes("\\")) return "/";
  if (url.length > 200 || /[\s\u0000-\u001f]/.test(url)) return "/";
  if (url.startsWith("/join/") || url.startsWith("/manifest/")) return "/";
  return url;
}

export function buildPayload(p: NotifyPayload): { title: string; body: string; url: string; tag: string } {
  const tag = typeof p.tag === "string" && TAG_RE.test(p.tag) ? p.tag : DEFAULT_TAG;
  return {
    title: String(p.title ?? "").slice(0, 80) || "Our Cinema",
    body: String(p.body ?? "").slice(0, 240),
    url: safeAppPath(p.url),
    tag,
  };
}

/** Web Push `Topic` header: at most 32 URL-safe base64 characters. */
export function topicFor(tag: string): string {
  return tag.replace(/[^A-Za-z0-9_-]/g, "-").slice(0, 32);
}

function saveJsonAtomic(file: string, value: unknown): void {
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 2) + "\n", { mode: 0o600 });
  renameSync(tmp, file);
}

export function createNotify(o: NotifyOptions) {
  const log = o.log ?? ((l: string) => console.log(`[notify] ${l}`));
  const send = o.send ?? defaultSender;
  const subject = o.subject ?? DEFAULT_VAPID_SUBJECT;
  const vapid = loadOrCreateVapid(o.vapidFile);
  const store = createPushStore(loadPushData(o.pushFile), {
    save: (d: PushData) => saveJsonAtomic(o.pushFile, d),
    ...(o.now ? { now: o.now } : {}),
  });

  async function notify(personId: string, payload: NotifyPayload): Promise<NotifyResult> {
    const subs = store.list(personId);
    const result: NotifyResult = { sent: 0, removed: 0, failed: 0 };
    if (!subs.length) return result;

    const body = buildPayload(payload);
    const options: PushSendOptions = {
      TTL: PUSH_TTL_S,
      urgency: "high",
      topic: topicFor(body.tag),
      contentEncoding: "aes128gcm",
      timeout: SEND_TIMEOUT_MS,
      vapidDetails: { subject, publicKey: vapid.publicKey, privateKey: vapid.privateKey },
    };
    const text = JSON.stringify(body);
    const dead: string[] = [];

    const outcomes = await Promise.allSettled(subs.map((s) => send({ endpoint: s.endpoint, keys: s.keys }, text, options)));
    outcomes.forEach((r, i) => {
      const sub = subs[i]!;
      if (r.status === "fulfilled") return void result.sent++;
      const status = (r.reason as { statusCode?: unknown })?.statusCode;
      const host = new URL(sub.endpoint).hostname;
      if (status === 404 || status === 410) {
        dead.push(sub.endpoint);
        log(`subscription gone (${status}) on ${host}; removed`);
      } else {
        result.failed++;
        log(`push to ${host} failed: ${typeof status === "number" ? status : (r.reason as Error)?.message ?? r.reason}`);
      }
    });
    result.removed = store.removeMany(dead);
    return result;
  }

  async function handle(req: IncomingMessage, res: ServerResponse, url: URL, me: { id: string }): Promise<boolean> {
    const p = url.pathname;
    const isRead = req.method === "GET" || req.method === "HEAD";

    if (p === "/sw.js") {
      if (!isRead) return void res.writeHead(405, { Allow: "GET, HEAD" }).end(), true;
      let js: Buffer;
      try {
        js = await fs.readFile(o.swFile);
      } catch {
        return void res.writeHead(404).end(), true;
      }
      res.writeHead(200, {
        "Content-Type": "text/javascript; charset=utf-8",
        "Service-Worker-Allowed": "/",
        "Cache-Control": "no-cache",
        "Content-Length": js.length,
      });
      return void res.end(req.method === "HEAD" ? undefined : js), true;
    }

    if (!p.startsWith("/api/push/")) return false;

    if (p === "/api/push/key") {
      if (!isRead) return void res.writeHead(405, { Allow: "GET" }).end(), true;
      return sendJson(res, 200, { publicKey: vapid.publicKey }), true;
    }

    const action = p.slice("/api/push/".length);
    if (!["subscribe", "unsubscribe", "test"].includes(action)) return void res.writeHead(404).end(), true;
    if (req.method !== "POST") return void res.writeHead(405, { Allow: "POST" }).end(), true;

    if (action === "subscribe") {
      const body = await readJson(req);
      const v = validateSubscription(body?.subscription);
      if (!v.ok) return sendJson(res, 400, { error: v.reason }), true;
      const count = store.add(me.id, v.subscription);
      log(`subscribed a device on ${new URL(v.subscription.endpoint).hostname} (${count} for this person)`);
      return sendJson(res, 201, { count }), true;
    }
    if (action === "unsubscribe") {
      const body = await readJson(req);
      if (typeof body?.endpoint !== "string") return sendJson(res, 400, { error: "endpoint missing" }), true;
      return sendJson(res, 200, { removed: store.remove(body.endpoint, me.id) }), true;
    }
    // test
    if (!store.list(me.id).length) return sendJson(res, 409, { error: "not-subscribed" }), true;
    const r = await notify(me.id, { title: "Test from Our Cinema", body: "Notifications work. See you at the movies.", url: "/", tag: "test" });
    return sendJson(res, 200, r), true;
  }

  return {
    handle,
    notify,
    publicKey: () => vapid.publicKey,
    /** how many devices a person has subscribed (for a settings line) */
    count: (personId: string) => store.list(personId).length,
  };
}

export type Notify = ReturnType<typeof createNotify>;
