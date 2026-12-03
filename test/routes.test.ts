import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { accessFor, findRoute, ROUTES } from "../server/routes.js";

// ops/runbook.md carries a copy of the route table for the owner. It must say
// exactly what server/routes.ts does: same rows, same order, same access.
function runbookRoutes(): { path: string; methods: string; access: string; handler: string }[] {
  const md = readFileSync(new URL("../ops/runbook.md", import.meta.url), "utf8");
  const section = md.split(/^## Routes$/m)[1]?.split(/^## /m)[0];
  if (!section) throw new Error("ops/runbook.md has no '## Routes' section");
  return section
    .split("\n")
    .filter((l) => l.startsWith("| `"))
    .map((l) => {
      const [path, methods, access, handler] = l.split("|").slice(1).map((c) => c.trim());
      return { path: (path ?? "").replace(/^`|`$/g, ""), methods: methods ?? "", access: access ?? "", handler: handler ?? "" };
    });
}

describe("route table", () => {
  it("ops/runbook.md lists the same routes as server/routes.ts (path, methods, access, handler, order)", () => {
    const code = ROUTES.map((r) => ({
      path: r.path,
      methods: r.methods === "any" ? "any" : r.methods.join(", "),
      access: r.access,
      handler: r.handler,
    }));
    expect(runbookRoutes()).toEqual(code);
  });

  it("has no duplicate path + method", () => {
    const seen = new Set<string>();
    for (const r of ROUTES) {
      for (const m of r.methods === "any" ? ["any"] : r.methods) {
        const key = `${r.path} ${m}`;
        expect(seen.has(key), key).toBe(false);
        seen.add(key);
      }
    }
  });

  it("keeps the catch-all bench route last", () => {
    expect(ROUTES[ROUTES.length - 1]?.path).toBe("/*");
  });
});

describe("findRoute (dispatch)", () => {
  const handler = (method: string, path: string, authenticated: boolean) => findRoute(method, path, authenticated)?.handler ?? null;

  it("sends the ways in to their public handlers, before any cookie check", () => {
    expect(handler("GET", "/join/abc", false)).toBe("ticket");
    expect(handler("GET", "/join/", false)).toBe("ticket");
    expect(handler("GET", "/manifest/abc.webmanifest", false)).toBe("manifest");
    expect(handler("POST", "/api/pair", false)).toBe("pair");
    expect(handler("GET", "/favicon.ico", false)).toBe("style");
  });

  it("lets a public path asked another way fall through to the person routes", () => {
    expect(handler("GET", "/api/pair", false)).toBeNull();
    expect(handler("GET", "/api/pair", true)).toBe("bench");
    expect(handler("GET", "/manifest/abc", false)).toBeNull();
    expect(accessFor("/manifest/abc")).toBe("person");
  });

  it("never answers a person route without a cookie", () => {
    for (const p of ["/", "/games", "/web/home.js", "/bench", "/settings", "/api/me", "/lib/socket.js", "/media/a.mp4", "/setup"]) {
      expect(handler("GET", p, false), p).toBeNull();
    }
  });

  it("matches methods: POST-only routes leave reads to the bench, other writes to nobody (405)", () => {
    expect(handler("POST", "/api/me", true)).toBe("rename");
    expect(handler("GET", "/api/me", true)).toBe("bench");
    expect(handler("PUT", "/api/me", true)).toBeNull();
    expect(handler("POST", "/api/media", true)).toBeNull();
    expect(handler("HEAD", "/media/film.mp4", true)).toBe("mediaFile");
  });

  it("hands whole prefixes to the library and notifications, whatever the method", () => {
    expect(handler("GET", "/api/films", true)).toBe("library");
    expect(handler("POST", "/api/films/0123456789abcdef/prepare", true)).toBe("library");
    expect(handler("DELETE", "/films/0123456789abcdef/master.m3u8", true)).toBe("library");
    expect(handler("PUT", "/sw.js", true)).toBe("notify");
    expect(handler("POST", "/api/push/subscribe", true)).toBe("notify");
  });

  it("serves Home at /, the games, web/ and the bench files (the bench index moved to /bench)", () => {
    expect(handler("GET", "/lib/clock.js", true)).toBe("webLib");
    expect(handler("GET", "/", true)).toBe("home");
    expect(handler("HEAD", "/", true)).toBe("home");
    expect(handler("POST", "/", true)).toBeNull();
    expect(handler("GET", "/games", true)).toBe("games");
    expect(handler("GET", "/web/tokens.css", true)).toBe("web");
    expect(handler("GET", "/web/fonts/unbounded-latin.woff2", true)).toBe("web");
    expect(handler("GET", "/bench", true)).toBe("bench");
    expect(handler("GET", "/night.html", true)).toBe("bench");
    expect(handler("GET", "/sync.html", true)).toBe("bench");
    expect(handler("GET", "/ws", true)).toBe("websocket");
    expect(handler("HEAD", "/ws", true)).toBe("bench");
  });

  it("gives the owner-only routes the owner access", () => {
    for (const p of ["/setup", "/api/invite", "/api/partner", "/api/restart"]) expect(accessFor(p), p).toBe("owner");
    expect(handler("POST", "/api/restart", true)).toBe("restart");
  });
});
