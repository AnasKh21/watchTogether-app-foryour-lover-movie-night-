// A small Jellyfin HTTP client: library, metadata, posters and subtitle
// tracks (design D1: Jellyfin never streams the film itself). fetch and the
// base URL are injected; nothing here touches the disk except the
// credentials helpers at the bottom.
//
// Jellyfin runs in Docker with no published port (ops/compose.yaml); the app
// server reaches it at http://10.77.77.10:8096 and is its only client. The
// token never leaves this server: phones get posters through /api/films/...
//
// Endpoints used (Jellyfin API, checked against jellyfin/jellyfin master):
//   GET  /System/Info/Public               StartupWizardCompleted (anonymous)
//   GET  /Startup/Configuration            wizard, allowed until it is completed
//   POST /Startup/Configuration            {UICulture, MetadataCountryCode, PreferredMetadataLanguage}
//   GET  /Startup/User                     creates the first user if there is none
//   POST /Startup/User                     {Name, Password}
//   POST /Startup/Complete
//   POST /Users/AuthenticateByName         {Username, Pw} -> {AccessToken, User.Id}
//   POST /Auth/Keys?app=...                200 with the key (newer) or 204 (older)
//   GET  /Auth/Keys                        {Items:[{AccessToken, AppName}]}
//   GET  /Library/VirtualFolders           [{Name, Locations, CollectionType}]
//   POST /Library/VirtualFolders?name=&collectionType=movies&paths=&refreshLibrary=true
//   GET  /Items?Recursive&IncludeItemTypes&Fields&ids&userId
//   GET  /Items/{id}/Images/Primary?maxWidth&quality&tag
// Auth: `Authorization: MediaBrowser Client="…", Device="…", DeviceId="…",
// Version="…", Token="…"` (the legacy X-Emby-* headers are off by default
// since Jellyfin 10.11).

import { chmodSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

export type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

export const CLIENT_NAME = "Our Cinema";
export const CLIENT_VERSION = "1.0.0";
export const CONTAINER_MEDIA_ROOT = "/media";
export const FILMS_LIBRARY_NAME = "Films";
export const DEFAULT_TIMEOUT_MS = 15_000;
const TICKS_PER_SECOND = 10_000_000;

export class JellyfinError extends Error {
  constructor(
    readonly status: number,
    readonly endpoint: string,
    detail = "",
  ) {
    super(`Jellyfin ${endpoint} -> ${status}${detail ? `: ${detail}` : ""}`);
  }
}

export interface JellyfinFilm {
  itemId: string;
  name: string;
  year: number | null;
  overview: string | null;
  runtimeS: number | null;
  /** Primary image tag, null when Jellyfin has no poster */
  imageTag: string | null;
  /** path inside the Jellyfin container, e.g. /media/Heat (1995)/Heat.mkv */
  containerPath: string;
  /** the same file on this laptop, or null when it is outside /media */
  hostPath: string | null;
  tmdbId?: number;
}

export interface JellyfinSubtitle {
  /** Jellyfin's stream index */
  index: number;
  language: string | null;
  codec: string | null;
  title: string | null;
  external: boolean;
  /** external tracks only: the file in the container and on this laptop */
  containerPath: string | null;
  hostPath: string | null;
}

export interface JellyfinClientOptions {
  baseUrl: string;
  /** the host folder mounted at /media in the container */
  hostMediaDir: string;
  deviceId: string;
  fetch?: FetchFn;
  timeoutMs?: number;
}

interface RawItem {
  Id?: string;
  Name?: string;
  ProductionYear?: number;
  Overview?: string;
  RunTimeTicks?: number;
  ImageTags?: Record<string, string>;
  Path?: string;
  LocationType?: string;
  ProviderIds?: Record<string, string>;
  MediaStreams?: RawStream[];
  MediaSources?: { MediaStreams?: RawStream[] }[];
}

interface RawStream {
  Type?: string;
  Index?: number;
  Language?: string;
  Codec?: string;
  DisplayTitle?: string;
  Title?: string;
  IsExternal?: boolean;
  IsTextSubtitleStream?: boolean;
  Path?: string;
}

/** /media/a/b.mkv -> <hostMediaDir>/a/b.mkv; null for anything outside /media. */
export function hostPathFor(containerPath: string, hostMediaDir: string, containerRoot = CONTAINER_MEDIA_ROOT): string | null {
  const norm = path.posix.normalize(containerPath);
  if (!norm.startsWith(containerRoot + "/")) return null;
  const rel = norm.slice(containerRoot.length + 1);
  if (!rel || rel.split("/").includes("..")) return null;
  return path.join(hostMediaDir, ...rel.split("/"));
}

export function authorizationHeader(deviceId: string, token?: string): string {
  const q = (v: string) => `"${v.replace(/["\\]/g, "")}"`;
  const parts = [`Client=${q(CLIENT_NAME)}`, `Device=${q("Our Cinema server")}`, `DeviceId=${q(deviceId)}`, `Version=${q(CLIENT_VERSION)}`];
  if (token) parts.push(`Token=${q(token)}`);
  return `MediaBrowser ${parts.join(", ")}`;
}

export function createJellyfinClient(opts: JellyfinClientOptions) {
  const base = opts.baseUrl.replace(/\/+$/, "");
  const doFetch: FetchFn = opts.fetch ?? ((input, init) => fetch(input, init));
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  let token: string | undefined;
  let userId: string | undefined;

  async function request(method: string, endpoint: string, body?: unknown): Promise<Response> {
    const headers: Record<string, string> = { Authorization: authorizationHeader(opts.deviceId, token), Accept: "application/json" };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const res = await doFetch(base + endpoint, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      const detail = (await res.text().catch(() => "")).slice(0, 200);
      throw new JellyfinError(res.status, `${method} ${endpoint.split("?")[0]}`, detail);
    }
    return res;
  }

  async function json<T>(method: string, endpoint: string, body?: unknown): Promise<T> {
    const res = await request(method, endpoint, body);
    const text = await res.text();
    return (text ? JSON.parse(text) : null) as T;
  }

  const qs = (params: Record<string, string | undefined>) =>
    new URLSearchParams(Object.entries(params).filter((e): e is [string, string] => e[1] !== undefined)).toString();

  const hostPath = (p: string | undefined | null) => (p ? hostPathFor(p, opts.hostMediaDir) : null);

  return {
    setAuth(newToken: string | undefined, newUserId?: string): void {
      token = newToken;
      userId = newUserId;
    },
    hasAuth: () => token !== undefined,

    publicInfo: () => json<{ StartupWizardCompleted?: boolean; Version?: string }>("GET", "/System/Info/Public"),

    /** Authenticated server info; throws JellyfinError 401 for a bad token. */
    systemInfo: () => json<{ Version?: string }>("GET", "/System/Info"),

    /** First-run wizard: language, the admin user, done. */
    async runStartupWizard(user: { name: string; password: string }): Promise<void> {
      const current = await json<Record<string, unknown>>("GET", "/Startup/Configuration");
      await request("POST", "/Startup/Configuration", {
        ...current,
        UICulture: "en-US",
        MetadataCountryCode: "US",
        PreferredMetadataLanguage: "en",
      });
      await json("GET", "/Startup/User"); // makes sure the first user exists
      await request("POST", "/Startup/User", { Name: user.name, Password: user.password });
      await request("POST", "/Startup/Complete");
    },

    async authenticate(name: string, password: string): Promise<{ accessToken: string; userId: string }> {
      const r = await json<{ AccessToken?: string; User?: { Id?: string } }>("POST", "/Users/AuthenticateByName", {
        Username: name,
        Pw: password,
      });
      if (!r?.AccessToken || !r.User?.Id) throw new JellyfinError(500, "POST /Users/AuthenticateByName", "no token in reply");
      return { accessToken: r.AccessToken, userId: r.User.Id };
    },

    /** A long-lived API key named `app`; needs an admin token. */
    async createApiKey(app: string): Promise<string> {
      const created = await json<{ AccessToken?: string } | null>("POST", `/Auth/Keys?${qs({ app })}`);
      if (created?.AccessToken) return created.AccessToken;
      // older servers answer 204: find the newest key with our app name
      const keys = await json<{ Items?: { AccessToken?: string; AppName?: string; DateCreated?: string }[] }>("GET", "/Auth/Keys");
      const ours = (keys?.Items ?? [])
        .filter((k) => k.AppName === app && k.AccessToken)
        .sort((a, b) => String(b.DateCreated ?? "").localeCompare(String(a.DateCreated ?? "")));
      if (!ours[0]?.AccessToken) throw new JellyfinError(500, "POST /Auth/Keys", "key not found after creating it");
      return ours[0].AccessToken;
    },

    /** Add the Films library on /media unless a library already covers it. */
    async ensureFilmsLibrary(name = FILMS_LIBRARY_NAME, location = CONTAINER_MEDIA_ROOT): Promise<"exists" | "added"> {
      const folders = (await json<{ Name?: string; Locations?: string[] }[]>("GET", "/Library/VirtualFolders")) ?? [];
      const norm = (p: string) => p.replace(/\/+$/, "");
      if (folders.some((f) => (f.Locations ?? []).some((l) => norm(l) === norm(location)))) return "exists";
      await request(
        "POST",
        `/Library/VirtualFolders?${qs({ name, collectionType: "movies", paths: location, refreshLibrary: "true" })}`,
        { LibraryOptions: {} },
      );
      return "added";
    },

    /** Movies and videos, with the file each one is. */
    async listFilms(): Promise<JellyfinFilm[]> {
      const r = await json<{ Items?: RawItem[] }>(
        "GET",
        `/Items?${qs({
          Recursive: "true",
          IncludeItemTypes: "Movie,Video",
          Fields: "Overview,Path,ProviderIds",
          SortBy: "SortName",
          SortOrder: "Ascending",
          userId,
        })}`,
      );
      const out: JellyfinFilm[] = [];
      for (const it of r?.Items ?? []) {
        if (!it.Id || !it.Path || it.LocationType === "Virtual") continue;
        const tmdb = Number(it.ProviderIds?.Tmdb ?? it.ProviderIds?.tmdb);
        out.push({
          itemId: it.Id,
          name: it.Name ?? path.posix.basename(it.Path),
          year: typeof it.ProductionYear === "number" ? it.ProductionYear : null,
          overview: it.Overview ?? null,
          runtimeS: typeof it.RunTimeTicks === "number" ? Math.round(it.RunTimeTicks / TICKS_PER_SECOND) : null,
          imageTag: it.ImageTags?.Primary ?? null,
          containerPath: it.Path,
          hostPath: hostPath(it.Path),
          ...(Number.isSafeInteger(tmdb) && tmdb > 0 ? { tmdbId: tmdb } : {}),
        });
      }
      return out;
    },

    /** Text subtitle tracks, embedded and external (image tracks are left out). */
    async subtitleFiles(itemId: string): Promise<JellyfinSubtitle[]> {
      const r = await json<{ Items?: RawItem[] }>(
        "GET",
        `/Items?${qs({ ids: itemId, Fields: "MediaStreams,MediaSources,Path", userId })}`,
      );
      const item = r?.Items?.find((i) => i.Id === itemId) ?? r?.Items?.[0];
      const streams = item?.MediaSources?.[0]?.MediaStreams ?? item?.MediaStreams ?? [];
      return streams
        .filter((s) => s.Type === "Subtitle" && s.IsTextSubtitleStream === true)
        .map((s) => ({
          index: s.Index ?? -1,
          language: s.Language ?? null,
          codec: s.Codec ?? null,
          title: s.DisplayTitle ?? s.Title ?? null,
          external: s.IsExternal === true,
          containerPath: s.IsExternal ? (s.Path ?? null) : null,
          hostPath: s.IsExternal ? hostPath(s.Path) : null,
        }));
    },

    /** The poster bytes, or null when there is none. */
    async poster(itemId: string, o: { tag?: string | null; maxWidth?: number } = {}): Promise<{ body: Buffer; contentType: string } | null> {
      const endpoint = `/Items/${encodeURIComponent(itemId)}/Images/Primary?${qs({
        maxWidth: String(o.maxWidth ?? 480),
        quality: "85",
        tag: o.tag ?? undefined,
      })}`;
      try {
        const res = await request("GET", endpoint);
        return { body: Buffer.from(await res.arrayBuffer()), contentType: res.headers.get("content-type") ?? "image/jpeg" };
      } catch (err) {
        if (err instanceof JellyfinError && err.status === 404) return null;
        throw err;
      }
    },
  };
}

export type JellyfinClient = ReturnType<typeof createJellyfinClient>;

// ---------- credentials (data/jellyfin.json, mode 0600) ----------

export interface JellyfinCredentials {
  deviceId: string;
  userName: string;
  /** set when the app ran the wizard; lets it log in again for a new key */
  password?: string;
  userId?: string;
  apiKey?: string;
}

export function loadCredentials(file: string): JellyfinCredentials | null {
  if (!existsSync(file)) return null;
  const v = JSON.parse(readFileSync(file, "utf8")) as Partial<JellyfinCredentials>;
  if (typeof v !== "object" || v === null) return null;
  return {
    deviceId: typeof v.deviceId === "string" && v.deviceId ? v.deviceId : "",
    userName: typeof v.userName === "string" && v.userName ? v.userName : "ourcinema",
    ...(typeof v.password === "string" ? { password: v.password } : {}),
    ...(typeof v.userId === "string" ? { userId: v.userId } : {}),
    ...(typeof v.apiKey === "string" ? { apiKey: v.apiKey } : {}),
  };
}

export function saveCredentials(file: string, creds: JellyfinCredentials): void {
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify(creds, null, 2) + "\n", { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, file);
}

export interface EnsureJellyfinDeps {
  client: JellyfinClient;
  load: () => JellyfinCredentials | null;
  save: (c: JellyfinCredentials) => void;
  randomBytes: (n: number) => Buffer;
  log?: (line: string) => void;
}

/**
 * Make Jellyfin usable: run the first-run wizard if needed (saving the
 * generated admin password BEFORE using it), get an API key, add the Films
 * library on /media. Safe to call on every start; leaves the client authed.
 */
export async function ensureJellyfin(deps: EnsureJellyfinDeps): Promise<JellyfinCredentials> {
  const { client } = deps;
  const log = deps.log ?? (() => {});
  const loaded = deps.load();
  const creds: JellyfinCredentials = loaded ?? { deviceId: "", userName: "ourcinema" };
  if (!creds.deviceId) creds.deviceId = deps.randomBytes(16).toString("hex");

  const info = await client.publicInfo();
  if (!info?.StartupWizardCompleted) {
    if (!creds.password) creds.password = deps.randomBytes(24).toString("base64url");
    delete creds.apiKey;
    delete creds.userId;
    deps.save(creds);
    log("Jellyfin first run: completing the startup wizard");
    await client.runStartupWizard({ name: creds.userName, password: creds.password });
  }

  if (creds.apiKey) {
    client.setAuth(creds.apiKey, creds.userId);
    try {
      await client.systemInfo();
    } catch (err) {
      if (!(err instanceof JellyfinError && err.status === 401) || !creds.password) throw err;
      log("Jellyfin API key refused, logging in again");
      delete creds.apiKey;
      client.setAuth(undefined);
    }
  }
  if (!creds.apiKey) {
    if (!creds.password) {
      throw new Error(
        "Jellyfin was set up outside the app: create an API key in its dashboard and put it in jellyfin.json as \"apiKey\"",
      );
    }
    const session = await client.authenticate(creds.userName, creds.password);
    client.setAuth(session.accessToken, session.userId);
    creds.userId = session.userId;
    creds.apiKey = await client.createApiKey(CLIENT_NAME);
    client.setAuth(creds.apiKey, creds.userId);
    deps.save(creds);
  } else if (loaded === null || loaded.deviceId !== creds.deviceId) {
    deps.save(creds);
  }

  if ((await client.ensureFilmsLibrary()) === "added") log(`Jellyfin: added the "${FILMS_LIBRARY_NAME}" library on ${CONTAINER_MEDIA_ROOT}`);
  return creds;
}
