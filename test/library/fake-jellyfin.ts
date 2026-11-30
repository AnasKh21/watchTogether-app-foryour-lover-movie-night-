// A tiny in-process Jellyfin over node:http, enough for the client: the
// startup wizard, login, API keys, virtual folders, items and posters.

import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export interface FakeItem {
  Id: string;
  Name: string;
  Path: string;
  ProductionYear?: number;
  Overview?: string;
  RunTimeTicks?: number;
  ImageTags?: Record<string, string>;
  ProviderIds?: Record<string, string>;
  MediaSources?: { MediaStreams: Record<string, unknown>[] }[];
}

export interface FakeJellyfin {
  url: string;
  state: {
    wizardDone: boolean;
    users: { name: string; password: string | null; id: string }[];
    keys: { AccessToken: string; AppName: string; DateCreated: string }[];
    sessions: string[];
    folders: { Name: string; Locations: string[]; CollectionType: string }[];
    items: FakeItem[];
    /** answer POST /Auth/Keys with 204 like older servers */
    keysReturn204: boolean;
  };
  requests: { method: string; path: string; auth: string; body: unknown }[];
  close: () => Promise<void>;
}

const tokenOf = (auth: string) => /Token="([^"]+)"/.exec(auth)?.[1];

async function bodyOf(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const text = Buffer.concat(chunks).toString("utf8");
  return text ? JSON.parse(text) : undefined;
}

export async function startFakeJellyfin(): Promise<FakeJellyfin> {
  const state: FakeJellyfin["state"] = {
    wizardDone: false,
    users: [],
    keys: [],
    sessions: [],
    folders: [],
    items: [],
    keysReturn204: false,
  };
  const requests: FakeJellyfin["requests"] = [];
  let n = 0;

  const server: Server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    const auth = String(req.headers.authorization ?? "");
    const body = await bodyOf(req);
    requests.push({ method: req.method ?? "", path: url.pathname + url.search, auth, body });
    const send = (status: number, value?: unknown) => {
      res.writeHead(status, value === undefined ? {} : { "Content-Type": "application/json" });
      res.end(value === undefined ? undefined : JSON.stringify(value));
    };
    const route = `${req.method} ${url.pathname}`;
    const token = tokenOf(auth);
    const authed = token !== undefined && (state.sessions.includes(token) || state.keys.some((k) => k.AccessToken === token));
    const wizardOpen = !state.wizardDone;

    if (!auth.startsWith("MediaBrowser ") || !auth.includes('Client="Our Cinema"')) return send(400, { error: "bad auth header" });

    if (route === "GET /System/Info/Public") return send(200, { StartupWizardCompleted: state.wizardDone, Version: "10.11.0" });
    if (url.pathname.startsWith("/Startup/")) {
      if (!wizardOpen && !authed) return send(401);
      if (route === "GET /Startup/Configuration") return send(200, { UICulture: "en-US", ServerName: "x" });
      if (route === "POST /Startup/Configuration") return send(204);
      if (route === "GET /Startup/User") {
        if (state.users.length === 0) state.users.push({ name: "root", password: null, id: "user-1" });
        return send(200, { Name: state.users[0]!.name, Password: "" });
      }
      if (route === "POST /Startup/User") {
        const u = state.users[0];
        if (!u) return send(404);
        if (u.password) return send(403);
        const b = body as { Name: string; Password: string };
        u.name = b.Name;
        u.password = b.Password;
        return send(204);
      }
      if (route === "POST /Startup/Complete") {
        state.wizardDone = true;
        return send(204);
      }
    }
    if (route === "POST /Users/AuthenticateByName") {
      const b = body as { Username: string; Pw: string };
      const u = state.users.find((x) => x.name === b.Username && x.password === b.Pw);
      if (!u) return send(401);
      const t = `session-${++n}`;
      state.sessions.push(t);
      return send(200, { AccessToken: t, User: { Id: u.id } });
    }

    if (!authed && !(wizardOpen && url.pathname === "/Library/VirtualFolders")) return send(401);

    if (route === "GET /System/Info") return send(200, { Version: "10.11.0" });
    if (route === "POST /Auth/Keys") {
      const key = { AccessToken: `key-${++n}`, AppName: url.searchParams.get("app") ?? "", DateCreated: new Date(n * 1000).toISOString() };
      state.keys.push(key);
      return state.keysReturn204 ? send(204) : send(200, key);
    }
    if (route === "GET /Auth/Keys") return send(200, { Items: state.keys, TotalRecordCount: state.keys.length });
    if (route === "GET /Library/VirtualFolders") return send(200, state.folders);
    if (route === "POST /Library/VirtualFolders") {
      state.folders.push({
        Name: url.searchParams.get("name") ?? "",
        Locations: (url.searchParams.get("paths") ?? "").split(","),
        CollectionType: url.searchParams.get("collectionType") ?? "",
      });
      return send(204);
    }
    if (route === "GET /Items") {
      const ids = url.searchParams.get("ids");
      const items = ids ? state.items.filter((i) => ids.split(",").includes(i.Id)) : state.items;
      return send(200, { Items: items, TotalRecordCount: items.length });
    }
    const img = /^\/Items\/([^/]+)\/Images\/Primary$/.exec(url.pathname);
    if (req.method === "GET" && img) {
      const item = state.items.find((i) => i.Id === img[1]);
      if (!item?.ImageTags?.Primary) return send(404);
      res.writeHead(200, { "Content-Type": "image/webp" });
      return res.end(Buffer.from(`poster:${item.Id}:${url.searchParams.get("maxWidth")}`));
    }
    send(404);
  });

  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    state,
    requests,
    close: () => new Promise((r) => server.close(() => r())),
  };
}
