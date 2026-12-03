// The single route table (v1 spec, "Routes"). server/index.ts takes both the
// access rule (accessFor) and the dispatch from here; ops/runbook.md carries
// the same table, and test/routes.test.ts checks the two agree.
//
// Paths: an exact path, or a pattern where `*` stands for any characters
// (slashes included), e.g. `/films/*` or `/manifest/*.webmanifest`.
// Order matters: a request goes to the first route whose path and method match.
//
// Access (eng review A4): every route needs a person's ticket cookie except
// the public ways in. "owner" routes answer 403 to the partner.

export type Access = "public" | "person" | "owner";
export type Method = "GET" | "HEAD" | "POST";

/** Every handler server/index.ts must provide. */
export type HandlerName =
  | "ticket"
  | "manifest"
  | "who"
  | "pair"
  | "icon"
  | "style"
  | "setup"
  | "invite"
  | "partner"
  | "restart"
  | "library"
  | "notify"
  | "rename"
  | "settings"
  | "log"
  | "mediaList"
  | "mediaFile"
  | "hls"
  | "webLib"
  | "websocket"
  | "home"
  | "games"
  | "web"
  | "bench";

export interface Route {
  path: string;
  /** "any": the handler answers every method itself (some answer 405 with Allow). */
  methods: readonly Method[] | "any";
  access: Access;
  handler: HandlerName;
  /** one line for the runbook */
  what: string;
}

const READ: readonly Method[] = ["GET", "HEAD"];

export const ROUTES: readonly Route[] = [
  // ---------- the ways in (no ticket needed) ----------
  { path: "/join/*", methods: "any", access: "public", handler: "ticket", what: "Ticket link: sets the ticket cookie, shows the ticket page (404 page for an unknown token)" },
  { path: "/manifest/*.webmanifest", methods: "any", access: "public", handler: "manifest", what: "Home Screen app manifest for that ticket" },
  { path: "/who", methods: "any", access: "public", handler: "who", what: "Who are you? (pair code form)" },
  { path: "/api/pair", methods: ["POST"], access: "public", handler: "pair", what: "Redeem a pair code: sets the ticket cookie" },
  { path: "/icon.svg", methods: "any", access: "public", handler: "icon", what: "App icon" },
  { path: "/style.css", methods: "any", access: "public", handler: "style", what: "Bench stylesheet (spike/style.css)" },
  { path: "/favicon.ico", methods: "any", access: "public", handler: "style", what: "Answered with spike/style.css" },

  // ---------- owner only ----------
  { path: "/setup", methods: "any", access: "owner", handler: "setup", what: "Invite setup page" },
  { path: "/api/invite", methods: ["POST"], access: "owner", handler: "invite", what: "Save the Tailscale share link, build the invite text" },
  { path: "/api/partner", methods: ["POST"], access: "owner", handler: "partner", what: "Set her name (creates her ticket)" },
  { path: "/api/restart", methods: ["POST"], access: "owner", handler: "restart", what: "Restart cinema: save the film position, exit 75, run.sh starts the latest code" },

  // ---------- either person ----------
  { path: "/ws", methods: ["GET"], access: "person", handler: "websocket", what: "WebSocket upgrade (room, evening, call signalling); plain HTTP gets the bench 404" },
  { path: "/api/films", methods: "any", access: "person", handler: "library", what: "Film catalogue (Jellyfin + film store)" },
  { path: "/api/films/*", methods: "any", access: "person", handler: "library", what: "Poster (GET), prepare and keep (POST); anything else 404" },
  { path: "/films/*", methods: "any", access: "person", handler: "library", what: "Prepared HLS files: master, renditions, segments (held while preparing), subtitles" },
  { path: "/sw.js", methods: "any", access: "person", handler: "notify", what: "Service worker (push only, no fetch handler)" },
  { path: "/api/push/*", methods: "any", access: "person", handler: "notify", what: "Web Push: key (GET), subscribe, unsubscribe, test (POST)" },
  { path: "/api/me", methods: ["POST"], access: "person", handler: "rename", what: "Change my name" },
  { path: "/settings", methods: "any", access: "person", handler: "settings", what: "Settings page (pair code for the other person)" },
  { path: "/api/log", methods: ["POST"], access: "person", handler: "log", what: "Phone log over HTTP (fallback for the socket) → data/spike-log.jsonl" },
  { path: "/api/media", methods: READ, access: "person", handler: "mediaList", what: "List of your own files in media/" },
  { path: "/media/*", methods: READ, access: "person", handler: "mediaFile", what: "A file from media/, with byte ranges" },
  { path: "/vendor/hls.min.js", methods: READ, access: "person", handler: "hls", what: "hls.js for browsers without native HLS" },
  { path: "/lib/*", methods: READ, access: "person", handler: "webLib", what: "Shared client modules from web/lib/" },
  { path: "/", methods: READ, access: "person", handler: "home", what: "Home: the sky, her presence, Let's watch, Play a mind game (web/home.html)" },
  { path: "/games", methods: READ, access: "person", handler: "games", what: "Mind games: Codebreaker, Twenty-four, Last cloud (web/games.html)" },
  { path: "/web/*", methods: READ, access: "person", handler: "web", what: "The app's pages, scripts, styles and fonts from web/" },
  { path: "/bench", methods: READ, access: "person", handler: "bench", what: "The old bench index (spike/index.html), linked from Home as Test bench" },
  { path: "/*", methods: READ, access: "person", handler: "bench", what: "Bench pages and scripts from spike/" },
];

function compile(path: string): RegExp {
  const parts = path.split("*").map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&"));
  return new RegExp(`^${parts.join(".*")}$`);
}

const COMPILED = ROUTES.map((route) => ({ route, re: compile(route.path) }));

const methodMatches = (route: Route, method: string) => route.methods === "any" || (route.methods as readonly string[]).includes(method);

/** The access rule of a path: the first route whose path matches; "person" if none does. */
export function accessFor(pathname: string): Access {
  return COMPILED.find((c) => c.re.test(pathname))?.route.access ?? "person";
}

/**
 * The route that answers this request, or null.
 * `authenticated` false: only public routes; true: only the others (a public
 * path asked with another method falls through to the person routes).
 */
export function findRoute(method: string, pathname: string, authenticated: boolean): Route | null {
  for (const { route, re } of COMPILED) {
    if ((route.access === "public") === authenticated) continue;
    if (re.test(pathname) && methodMatches(route, method)) return route;
  }
  return null;
}
