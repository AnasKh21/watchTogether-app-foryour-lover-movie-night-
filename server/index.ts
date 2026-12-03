// Our Cinema server. Today: identity (two private links, pair codes, invite
// setup), the iPhone spike page, your own media with byte ranges, and the
// phone's log channel. Listens on 127.0.0.1 only; `tailscale serve --bg 8080`
// puts HTTPS in front.

import { readFileSync, writeFileSync, mkdirSync, existsSync, rmSync, promises as fs } from "node:fs";
import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer, type WebSocket } from "ws";
import type { SavedSession, ServerMessage } from "../shared/protocol.js";
import { readJson, readBody, safeJoin, sendFile, sendHtml, sendJson } from "./http-util.js";
import {
  buildInvite,
  createIdentity,
  emptyIdentityData,
  isSecureRequest,
  parseCookies,
  TOKEN_COOKIE,
  tokenCookie,
  type IdentityData,
  type Person,
} from "./identity.js";
import { MAX_LOG_BYTES, parseClientLog, type ClientLogEntry } from "./log.js";
import { createRoom } from "./room/room.js";
import { createScreens } from "./room/screens.js";
import { createNight } from "./night/night.js";
import { parseNightMessage } from "./night/messages.js";
import { createGames, type GameFinished } from "./games/session.js";
import { parseGamesMessage } from "./games/messages.js";
import { turnCredentials } from "./rtc/turn.js";
import { MAX_SIGNAL_MESSAGE_BYTES, parseSignalMessage, routeSignal } from "./rtc/signal.js";
import { createLibrary } from "./library/library.js";
import { createNotify } from "./notify/notify.js";
import { bitrateCapBps } from "./prep/bitrate.js";
import { parseClientMessage } from "./room/messages.js";
import { createMetricsWriter } from "./metrics/writer.js";
import { badTicketPage, ICON_SVG, manifest, settingsPage, setupPage, ticketPage, whoPage } from "./pages.js";
import { accessFor, findRoute, type HandlerName } from "./routes.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SPIKE_DIR = path.join(ROOT, "spike");
const WEB_DIR = path.join(ROOT, "web");
const WEB_LIB_DIR = path.join(WEB_DIR, "lib");
/** e2e only (e2e/global-setup.ts): answers "games-test" (peek the other code, seed a deal). Never set in production. */
const E2E_HOOKS = process.env.OUR_CINEMA_E2E === "1";
const DATA_DIR = path.resolve(process.env.DATA_DIR ?? path.join(ROOT, "data"));
const MEDIA_DIR = path.resolve(process.env.MEDIA_DIR ?? path.join(ROOT, "media"));
const LOG_FILE = path.join(DATA_DIR, "spike-log.jsonl");
const IDENTITY_FILE = path.join(DATA_DIR, "identity.json");
const CONFIG_FILE = path.join(DATA_DIR, "config.json");
const PORT = Number(process.env.PORT ?? 8080);
const HOST = process.env.HOST ?? "127.0.0.1";
const MEDIA_EXT = new Set([".mp4", ".m4v", ".mov", ".m3u8"]);

// ---------- state ----------
mkdirSync(DATA_DIR, { recursive: true });

function loadJson<T>(file: string, fallback: T): T {
  if (!existsSync(file)) return fallback;
  return JSON.parse(readFileSync(file, "utf8")) as T;
}

const identity = createIdentity(loadJson<IdentityData>(IDENTITY_FILE, emptyIdentityData()), {
  save: (data) => writeFileSync(IDENTITY_FILE, JSON.stringify(data, null, 2), { mode: 0o600 }),
});
const owner = identity.ensureOwner();
const config = loadJson<{ publicUrl?: string; turnIp?: string; uploadMbps?: number }>(CONFIG_FILE, {});

// Camera relay (coturn): setup.sh writes the secret and the laptop's Tailscale
// IP. Without them the app still works; only the camera call is off.
const TURN_SECRET_FILE = path.join(DATA_DIR, "turn-secret");
const turnSecret = existsSync(TURN_SECRET_FILE) ? readFileSync(TURN_SECRET_FILE, "utf8").trim() : "";
const turnIp = process.env.TURN_IP ?? config.turnIp ?? "";

// Film library: Jellyfin (catalogue, posters, subtitles) + our own prep (ffmpeg → HLS).
// Upload speed sets the quality cap: put "uploadMbps" in data/config.json after a
// speed test. Without it we assume 10 Mbps (cap 5.5 Mbps).
const uploadMbps = Number(process.env.UPLOAD_MBPS ?? config.uploadMbps ?? 10);
const library = createLibrary({
  mediaDir: path.resolve(process.env.OC_MEDIA_DIR ?? MEDIA_DIR),
  preparedDir: path.join(DATA_DIR, "prepared"),
  filmsFile: path.join(DATA_DIR, "films.json"),
  credentialsFile: path.join(DATA_DIR, "jellyfin.json"),
  jellyfinUrl: process.env.JELLYFIN_URL ?? "http://10.77.77.10:8096",
  capBps: () => bitrateCapBps(uploadMbps * 1_000_000),
});
library.connect().catch((err: Error) => console.error(`[library] Jellyfin not ready yet (retried on demand): ${err.message}`));
// iPhone notifications (Web Push). The VAPID subject is the app's own https
// address (Apple rejects some mailto: subjects); keys live in data/vapid.json.
const appUrl = process.env.PUBLIC_URL ?? config.publicUrl;
const notify = createNotify({
  vapidFile: path.join(DATA_DIR, "vapid.json"),
  pushFile: path.join(DATA_DIR, "push.json"),
  swFile: path.join(SPIKE_DIR, "sw.js"),
  subject: appUrl?.startsWith("https://") ? appUrl : undefined,
});
const sweepRetention = () => library.sweepRetention().catch((err: unknown) => console.error("[library] retention sweep failed", err));
setInterval(sweepRetention, 60 * 60_000).unref();
void sweepRetention();

/** The https address the phones use (from setup.sh, PUBLIC_URL, or the request). */
function publicUrl(req?: IncomingMessage): string {
  const fixed = process.env.PUBLIC_URL ?? config.publicUrl;
  if (fixed) return fixed.replace(/\/$/, "");
  const host = req?.headers["x-forwarded-host"] ?? req?.headers.host ?? `${HOST}:${PORT}`;
  const proto = req?.headers["x-forwarded-proto"] ?? (String(host).endsWith(".ts.net") ? "https" : "http");
  return `${proto}://${host}`;
}

const joinUrl = (p: Person, req?: IncomingMessage) => `${publicUrl(req)}/join/${encodeURIComponent(p.token)}`;

function cookieFor(p: Person, req: IncomingMessage): string {
  const proto = req.headers["x-forwarded-proto"];
  return tokenCookie(p.token, isSecureRequest(req.headers.host, Array.isArray(proto) ? proto[0] : proto));
}

function personFrom(req: IncomingMessage): Person | null {
  return identity.authenticate(parseCookies(req.headers.cookie)[TOKEN_COOKIE]);
}

async function writeLog(entry: ClientLogEntry): Promise<void> {
  console.log(`[${entry.by ?? "phone"}] ${entry.check} ${entry.event} ${entry.data === undefined ? "" : JSON.stringify(entry.data)}`);
  await fs.appendFile(LOG_FILE, JSON.stringify(entry) + "\n");
}

async function listMedia(): Promise<string[]> {
  try {
    const names = await fs.readdir(MEDIA_DIR, { recursive: true });
    return names.map(String).filter((n) => MEDIA_EXT.has(path.extname(n).toLowerCase())).sort();
  } catch {
    return [];
  }
}

// ---------- routes (the table lives in server/routes.ts) ----------
interface Ctx {
  req: IncomingMessage;
  res: ServerResponse;
  url: URL;
  /** null only on public routes */
  me: Person | null;
}
/** false: "not mine after all", the request falls through to the default answer */
type Handler = (c: Ctx) => Promise<boolean | void> | boolean | void;

/** The signed-in person on a non-public route (the dispatcher checked the cookie). */
function signedIn(c: Ctx): Person {
  if (!c.me) throw new Error(`no person on ${c.url.pathname}`);
  return c.me;
}

/** Bench pages and scripts from spike/; "/bench" is the bench index. */
const bench: Handler = ({ req, res, url }) => {
  const p = url.pathname;
  const file = safeJoin(SPIKE_DIR, p === "/bench" ? "/index.html" : p);
  return file ? sendFile(req, res, file) : void res.writeHead(400).end();
};

const handlers: Record<HandlerName, Handler> = {
  ticket: ({ req, res, url }) => {
    const who = identity.authenticate(decodeURIComponent(url.pathname.slice("/join/".length)));
    if (!who) return sendHtml(res, 404, badTicketPage());
    sendHtml(res, 200, ticketPage(who, identity.partnerOf(who), url.searchParams.get("next")), { "Set-Cookie": cookieFor(who, req) });
  },
  manifest: ({ res, url }) => {
    const p = url.pathname;
    const who = identity.authenticate(decodeURIComponent(p.slice("/manifest/".length, -".webmanifest".length)));
    if (!who) return void res.writeHead(404).end();
    res.writeHead(200, { "Content-Type": "application/manifest+json", "Cache-Control": "no-store" });
    res.end(manifest(who));
  },
  who: ({ res }) => sendHtml(res, 200, whoPage()),
  pair: async ({ req, res }) => {
    const body = await readJson(req);
    const result = identity.redeemPairCode(typeof body?.code === "string" ? body.code : "");
    if (!result.ok) return sendJson(res, result.reason === "locked" ? 429 : 400, { error: result.reason });
    sendJson(res, 200, { name: result.person.name }, { "Set-Cookie": cookieFor(result.person, req) });
  },
  icon: ({ res }) => {
    res.writeHead(200, { "Content-Type": "image/svg+xml" });
    res.end(ICON_SVG);
  },
  style: ({ req, res }) => sendFile(req, res, path.join(SPIKE_DIR, "style.css")),

  setup: (c) => {
    const me = signedIn(c);
    sendHtml(c.res, 200, setupPage(me, identity.partnerOf(me), identity.data().shareLink, joinUrl(me, c.req)));
  },
  invite: async (c) => {
    const { req, res } = c;
    const me = signedIn(c);
    const body = await readJson(req);
    const her = identity.partnerOf(me);
    if (!her) return sendJson(res, 400, { error: "Save her name first (step 1)." });
    if (!identity.setShareLink(typeof body?.shareLink === "string" ? body.shareLink : "")) {
      return sendJson(res, 400, { error: "Paste the share link from Tailscale (it starts with https://login.tailscale.com/)." });
    }
    const text = buildInvite({
      partnerName: her.name,
      ownerName: me.name,
      shareLink: identity.data().shareLink!,
      joinUrl: joinUrl(her, req),
    });
    sendJson(res, 200, { text });
  },
  partner: async ({ req, res }) => {
    const body = await readJson(req);
    const name = typeof body?.name === "string" ? body.name.trim().slice(0, 40) : "";
    if (!name) return sendJson(res, 400, { error: "Give her a name first." });
    const her = identity.setPartner(name);
    sendJson(res, 200, { name: her.name });
  },
  restart: (c) => {
    const me = signedIn(c);
    if (me.role !== "owner") return void c.res.writeHead(403).end();
    restartServer(me.name);
    sendJson(c.res, 202, { restarting: true });
  },

  library: ({ req, res, url }) => library.handle(req, res, url),
  notify: (c) => notify.handle(c.req, c.res, c.url, signedIn(c)),
  rename: async (c) => {
    const body = await readJson(c.req);
    const renamed = identity.rename(signedIn(c).id, typeof body?.name === "string" ? body.name : "");
    return renamed ? sendJson(c.res, 200, { name: renamed.name }) : sendJson(c.res, 400, { error: "Type a name first." });
  },
  settings: (c) => {
    const me = signedIn(c);
    const partner = identity.partnerOf(me);
    sendHtml(c.res, 200, settingsPage(me, partner, partner ? identity.pairCodeFor(partner.id) : null));
  },
  log: async (c) => {
    const body = await readBody(c.req, MAX_LOG_BYTES);
    const parsed = body === null ? { ok: false as const, reason: "too-large" } : parseClientLog(body, Date.now());
    if (!parsed.ok) return void c.res.writeHead(400).end(parsed.reason);
    await writeLog({ ...parsed.entry, by: signedIn(c).name });
    c.res.writeHead(204).end();
  },
  mediaList: async ({ res }) => sendJson(res, 200, await listMedia()),
  mediaFile: ({ req, res, url }) => {
    const file = safeJoin(MEDIA_DIR, url.pathname.slice("/media".length));
    return file ? sendFile(req, res, file) : void res.writeHead(400).end();
  },
  // hls.js plays the prepared films in browsers without native HLS (Chrome/Edge on the PC).
  hls: ({ req, res }) => sendFile(req, res, path.join(ROOT, "node_modules", "hls.js", "dist", "hls.min.js")),
  // The shared client modules (web/lib) the bench pages import.
  webLib: ({ req, res, url }) => {
    const file = safeJoin(WEB_LIB_DIR, url.pathname.slice("/lib".length));
    return file ? sendFile(req, res, file) : void res.writeHead(400).end();
  },
  // The upgrade itself belongs to the WebSocket server (below); plain HTTP on
  // /ws gets the same answer as any missing bench file.
  websocket: bench,
  home: ({ req, res }) => sendFile(req, res, path.join(WEB_DIR, "home.html")),
  games: ({ req, res }) => sendFile(req, res, path.join(WEB_DIR, "games.html")),
  web: ({ req, res, url }) => {
    const file = safeJoin(WEB_DIR, url.pathname.slice("/web".length));
    return file ? sendFile(req, res, file) : void res.writeHead(400).end();
  },
  bench,
};

/** No route took it: 405 for anything but a read, else a bench file. */
const fallback: Handler = (c) => {
  if (c.req.method !== "GET" && c.req.method !== "HEAD") return void c.res.writeHead(405).end();
  return bench(c);
};

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://local");
  const method = req.method ?? "GET";
  try {
    const access = accessFor(url.pathname);
    if (access === "public") {
      const open = findRoute(method, url.pathname, false);
      if (open) return void (await handlers[open.handler]({ req, res, url, me: null }));
    }

    const me = personFrom(req);
    if (!me) {
      const wantsPage = req.method === "GET" && (req.headers.accept ?? "").includes("text/html");
      if (wantsPage) return void res.writeHead(302, { Location: "/who" }).end();
      return void res.writeHead(401).end();
    }
    if (access === "owner" && me.role !== "owner") return void res.writeHead(403).end();
    const ctx: Ctx = { req, res, url, me };
    const route = findRoute(method, url.pathname, true);
    if (route && (await handlers[route.handler](ctx)) !== false) return;
    await fallback(ctx);
  } catch (err) {
    console.error(err);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }
});

// The WebSocket needs a valid person cookie too (eng review A4).
const wss = new WebSocketServer({
  server,
  path: "/ws",
  maxPayload: Math.max(MAX_LOG_BYTES, MAX_SIGNAL_MESSAGE_BYTES),
  verifyClient: ({ req }: { req: IncomingMessage }) => personFrom(req) !== null,
});
// One room for the two of you. A person may have several sockets (Safari tab
// + Home Screen app); they all get the room's messages.
const sockets = new Map<string, Set<WebSocket>>();
const sendTo = (personId: string, msg: ServerMessage) => {
  const data = JSON.stringify(msg);
  for (const ws of sockets.get(personId) ?? []) if (ws.readyState === ws.OPEN) ws.send(data);
};
const twoPeople = () => identity.people().map((p) => ({ id: p.id, name: p.name }));

// Presence for Home ("Jinane is here"): who has any page of the app open.
// Only sockets that sent presence-watch get these messages.
const presenceWatchers = new Set<WebSocket>();
const presenceMessage = (): ServerMessage => ({
  type: "presence",
  people: identity.people().map((p) => ({ id: p.id, name: p.name, role: p.role, here: (sockets.get(p.id)?.size ?? 0) > 0 })),
});
function publishPresence() {
  const data = JSON.stringify(presenceMessage());
  for (const ws of presenceWatchers) if (ws.readyState === ws.OPEN) ws.send(data);
}

// The mind games (server/games/session.ts): one game at a time, sent per socket
// of the games page, each person seeing only their own side.
const gameConns = new Map<string, WebSocket>();
/** "Game finished with winner X": in a film night's duel, the winner's nominee becomes tonight's film. */
const onGameFinished = (e: GameFinished) => {
  const name = (id: string) => identity.people().find((p) => p.id === id)?.name ?? id;
  console.log(`[games] ${e.game} #${e.match}: ${name(e.winner)} won${e.forfeit ? " by forfeit" : ""}${e.duel ? " (tonight's duel)" : ""}`);
  if (e.duel) night.mindFinished({ duel: e.duel, game: e.game, winner: e.winner, forfeit: e.forfeit });
};
const games = createGames({
  now: Date.now,
  random: Math.random,
  people: () => identity.people().map((p) => ({ id: p.id, name: p.name, role: p.role })),
  send: (connId, msg) => {
    const ws = gameConns.get(connId);
    if (ws && ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
  },
  onFinished: onGameFinished,
});
setInterval(() => games.tick(), 1000).unref();

// A restart from the app (owner) saves the film and its position; the new
// server picks it up once, paused at the same spot.
const SESSION_FILE = path.join(DATA_DIR, "session.json");
const savedSession = loadJson<SavedSession | null>(SESSION_FILE, null);
if (savedSession) rmSync(SESSION_FILE, { force: true });
const BOOT_ID = randomBytes(6).toString("hex");
/** Exit code that ops/serve-in-tab.sh reads as "start me again with the latest code". */
const RESTART_EXIT_CODE = 75;

// Metrics log: data/metrics/<nightId>.jsonl (unattached.jsonl for the bench). Best-effort, never blocks.
const metrics = createMetricsWriter({ dir: path.join(DATA_DIR, "metrics") });

const room = createRoom({
  now: Date.now,
  restore: savedSession,
  onEvent: metrics.write,
  people: twoPeople,
  send: (personId, msg) => {
    // When the film's night is over, the evening flow goes back to idle. Only
    // from the screening: an ended room is re-sent to every new socket, and a
    // new night (a duel on the games page) must not be thrown away by it.
    if (msg.type === "snapshot" && msg.room.state === "ended" && night.state() === "screening") night.reset();
    sendTo(personId, msg);
  },
});

// The evening: Let's watch → lobby → Film Match → duel (a mind game) → ticket → curtain → room.
const night = createNight({
  mindDuel: {
    start: (d) => games.startDuel(d),
    cancel: (id) => games.endDuel(id),
    anyoneHere: () => games.anyoneHere(),
  },
  now: Date.now,
  random: Math.random,
  people: twoPeople,
  send: sendTo,
  films: async () => (await library.catalogue.list()).films,
  prepare: (filmId) => library.runner.prepare(filmId),
  prepStatus: (filmId) => {
    const f = library.films.get(filmId);
    return f ? { prepState: f.prepState, progress: library.runner.progress(filmId)?.percent ?? null } : null;
  },
  notify: (personId, n) => notify.notify(personId, n),
  startScreening: (filmId, nightId) => room.startScreening(filmId, nightId),
  onEvent: metrics.write,
});
setInterval(() => night.tick(), 250).unref();
let nextConnId = 0;
setInterval(() => room.tick(), 500).unref();
const screens = createScreens();
/** How often the server pings each screen (WebSocket ping); well under AWAY_AFTER_MS. */
const LIVENESS_PING_MS = 2000;

wss.on("connection", (ws, req) => {
  const me = personFrom(req);
  if (!me) return ws.close();
  const connId = String(++nextConnId);
  const mine = sockets.get(me.id) ?? new Set<WebSocket>();
  sockets.set(me.id, mine);
  mine.add(ws);
  gameConns.set(connId, ws);
  if (mine.size === 1) publishPresence();
  screens.open(me.id, connId);

  const reply = (m: ServerMessage) => ws.send(JSON.stringify(m));
  reply({ type: "hello", serverTime: Date.now(), you: me.id, owner: me.role === "owner", bootId: BOOT_ID });
  const sendTurn = () => {
    // The PC test seat (plain http://localhost, no Tailscale) reaches coturn on loopback.
    const proto = req.headers["x-forwarded-proto"];
    const localSeat = !isSecureRequest(req.headers.host, Array.isArray(proto) ? proto[0] : proto);
    if (turnSecret && turnIp) reply({ type: "turn", ...turnCredentials(turnSecret, me.id, localSeat ? "127.0.0.1" : turnIp) });
  };
  sendTurn();
  room.connect(me.id);

  ws.on("message", async (raw) => {
    const text = String(raw);
    // Camera-call signalling goes straight to the other person's sockets.
    const signal = parseSignalMessage(text);
    if (signal) {
      const to = routeSignal(me.id, identity.people());
      if (!to) return;
      const out = JSON.stringify({ type: "signal", from: me.id, data: signal } satisfies ServerMessage);
      for (const peer of sockets.get(to) ?? []) if (peer.readyState === peer.OPEN) peer.send(out);
      return;
    }
    const nightMsg = parseNightMessage(text);
    if (nightMsg) return night.handle(me.id, connId, nightMsg);
    const gamesMsg = parseGamesMessage(text, E2E_HOOKS);
    if (gamesMsg) {
      if (!gamesMsg.ok) return reply({ type: "rejected", for: gamesMsg.for, code: gamesMsg.code, detail: gamesMsg.detail });
      if ("test" in gamesMsg) {
        const t = gamesMsg.test;
        if (t.action === "seed") games.testSeed(t.seed);
        if (t.action === "duel-game") night.testNextMindGame(t.game);
        return reply({ type: "games-test-reply", action: t.action, opponentCode: t.action === "peek" ? games.testPeek(me.id) : null });
      }
      const rejected = games.handle(me.id, connId, gamesMsg.msg);
      if (rejected) reply({ type: "rejected", for: gamesMsg.msg.type, code: rejected.code, detail: rejected.detail });
      return;
    }

    const msg = parseClientMessage(text);
    if (!msg) return;
    if (msg.type === "ping") return reply({ type: "pong", clientSentAt: msg.clientSentAt, serverTime: Date.now() });
    if (msg.type === "turn-refresh") return sendTurn();
    if (msg.type === "presence-watch") {
      presenceWatchers.add(ws);
      return reply(presenceMessage());
    }
    if (msg.type === "log") {
      const parsed = parseClientLog(JSON.stringify(msg), Date.now());
      if (parsed.ok) await writeLog({ ...parsed.entry, by: me.name });
      return;
    }
    if (msg.type === "hidden") {
      // Away only when ALL of this person's screens are hidden (a background tab doesn't count).
      if (screens.hide(me.id, connId)) room.handle(me.id, msg);
      return;
    }
    if (msg.type === "beat") screens.show(me.id, connId);
    room.handle(me.id, msg);
  });
  // Liveness at the WebSocket level: the browser's network layer answers pings
  // even while the page's JavaScript is busy for a moment (loading a film), so a
  // busy page is never taken for an absent one. A hidden screen doesn't count.
  ws.on("pong", () => {
    if (screens.visible(me.id, connId)) room.handle(me.id, { type: "beat" });
  });
  const pinger = setInterval(() => {
    try {
      ws.ping();
    } catch {}
  }, LIVENESS_PING_MS);
  ws.on("close", () => {
    clearInterval(pinger);
    mine.delete(ws);
    if (screens.close(me.id, connId)) room.handle(me.id, { type: "hidden" });
    night.disconnect(me.id, connId);
    games.disconnect(me.id, connId);
    gameConns.delete(connId);
    presenceWatchers.delete(ws);
    if (mine.size === 0) room.disconnect(me.id);
    if (mine.size === 0) publishPresence();
  });
});

/**
 * "Restart cinema": save where the film is, tell every screen, then exit with
 * RESTART_EXIT_CODE. ops/serve-in-tab.sh starts the server again with the
 * latest code; the pages see a new bootId and reload themselves.
 */
function restartServer(by: string): void {
  const session = room.exportSession();
  if (session) writeFileSync(SESSION_FILE, JSON.stringify(session), { mode: 0o600 });
  console.log(`[${by}] restart requested${session ? ` (film saved at ${session.positionS.toFixed(1)} s)` : ""}`);
  for (const id of sockets.keys()) sendTo(id, { type: "server-restarting" });
  setTimeout(() => process.exit(RESTART_EXIT_CODE), 300).unref();
}

// A second `npm start` while one is already running: say so plainly.
const onListenError = (err: NodeJS.ErrnoException) => {
  if (err.code !== "EADDRINUSE") throw err;
  console.error(`\nOur Cinema is already running on port ${PORT} (probably in the "Our Cinema server" tab).`);
  console.error("  Restart it with the latest code:  npm run restart");
  console.error("  Stop it:                          npm run stop\n");
  process.exit(1);
};
server.on("error", onListenError);
wss.on("error", onListenError);

server.listen(PORT, HOST, () => {
  console.log(`Our Cinema on http://${HOST}:${PORT}  (media from ${MEDIA_DIR})`);
  console.log(`Phone logs → ${LOG_FILE}`);
  console.log(turnSecret && turnIp ? `Camera relay: turn:${turnIp}:3478` : "Camera relay: off (run ops/setup.sh to set it up)");
  const base = process.env.PUBLIC_URL ?? config.publicUrl;
  const yours = `/join/${encodeURIComponent(owner.token)}`;
  console.log(
    base
      ? `\nYour ticket (open on YOUR iPhone): ${base.replace(/\/$/, "")}${yours}\nThen open Settings → Invite setup to invite her.`
      : `\nYour ticket path: ${yours}  (put your https://…ts.net address in front; run ops/setup.sh to print it)`,
  );
});
