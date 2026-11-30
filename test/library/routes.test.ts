import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { CatalogueFilm } from "../../server/library/catalogue.js";
import { createLibraryRoutes, type LibraryRoutesDeps } from "../../server/library/routes.js";
import type { PrepareResult } from "../../server/prep/runner.js";
import { createFilmStore, emptyFilmStoreData } from "../../server/store/films.js";

const ID = "ab".repeat(8);
let tmp: string;
let server: Server;
let base: string;

async function serve(deps: LibraryRoutesDeps): Promise<void> {
  const routes = createLibraryRoutes(deps);
  server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://local");
    if (!(await routes.handle(req, res, url))) res.writeHead(418).end("not mine");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), "oc-routes-"));
});
afterEach(async () => {
  await new Promise((r) => server?.close(r));
  rmSync(tmp, { recursive: true, force: true });
});

function setup(over: Partial<LibraryRoutesDeps> = {}) {
  const films = createFilmStore(emptyFilmStoreData());
  films.upsertByHash({ fileHash: "ab".repeat(32), sourcePath: "/media/a.mkv" });
  const preparedDir = path.join(tmp, "prepared");
  const filmDir = path.join(preparedDir, ID);
  mkdirSync(path.join(filmDir, "main"), { recursive: true });
  mkdirSync(path.join(filmDir, "subs"), { recursive: true });
  writeFileSync(path.join(filmDir, "master.m3u8"), "#EXTM3U\nmain/index.m3u8\n");
  writeFileSync(path.join(filmDir, "main", "index.m3u8"), "#EXTM3U\n");
  writeFileSync(path.join(filmDir, "main", "ffmpeg.m3u8"), "#EXTM3U\n");
  writeFileSync(path.join(filmDir, "main", "seg_00000.m4s"), "0123456789");
  writeFileSync(path.join(filmDir, "subs", "eng.vtt"), "WEBVTT\n");
  let busy = false;
  const prepared: string[] = [];
  const deps: LibraryRoutesDeps = {
    films,
    preparedDir,
    catalogue: {
      list: async () => ({ films: [{ id: ID, name: "A" } as CatalogueFilm], stale: false }),
      poster: async (id) => (id === ID ? { body: Buffer.from("img"), contentType: "image/jpeg" } : null),
    },
    runner: {
      prepare: async (id): Promise<PrepareResult> => {
        prepared.push(id);
        if (!films.get(id)) return { ok: false, reason: "unknown-film" };
        return { ok: true, state: "queued", done: Promise.resolve() };
      },
      isBusy: () => busy,
    },
    hold: { timeoutMs: 120, pollMs: 10 },
    log: () => {},
    ...over,
  };
  return { deps, films, filmDir, prepared, setBusy: (b: boolean) => (busy = b) };
}

describe("library routes", () => {
  it("serves the catalogue, or 503 when the library is down", async () => {
    const s = setup();
    await serve(s.deps);
    const r = await fetch(`${base}/api/films`);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ films: [{ id: ID, name: "A" }], stale: false });
    await new Promise((r) => server.close(r));

    await serve({ ...s.deps, catalogue: { ...s.deps.catalogue, list: async () => Promise.reject(new Error("down")) } });
    const down = await fetch(`${base}/api/films`);
    expect(down.status).toBe(503);
    expect(await down.json()).toEqual({ error: "library-unavailable" });
  });

  it("proxies posters", async () => {
    await serve(setup().deps);
    const r = await fetch(`${base}/api/films/${ID}/poster`);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("image/jpeg");
    expect(r.headers.get("cache-control")).toContain("private");
    expect(await r.text()).toBe("img");
    expect((await fetch(`${base}/api/films/${"cd".repeat(8)}/poster`)).status).toBe(404);
  });

  it("queues preparation with POST only", async () => {
    const s = setup();
    await serve(s.deps);
    const r = await fetch(`${base}/api/films/${ID}/prepare`, { method: "POST" });
    expect(r.status).toBe(202);
    expect(await r.json()).toEqual({ prepState: "queued" });
    expect((await fetch(`${base}/api/films/${ID}/prepare`)).status).toBe(405);
    expect((await fetch(`${base}/api/films/${"cd".repeat(8)}/prepare`, { method: "POST" })).status).toBe(404);
  });

  it("answers 507 when the disk is too full to prepare", async () => {
    const s = setup();
    await serve({ ...s.deps, runner: { ...s.deps.runner, prepare: async () => ({ ok: false, reason: "disk-full" }) } });
    const r = await fetch(`${base}/api/films/${ID}/prepare`, { method: "POST" });
    expect(r.status).toBe(507);
    expect(await r.json()).toEqual({ error: "disk-full" });
  });

  it("sets keep", async () => {
    const s = setup();
    await serve(s.deps);
    const post = (body: string, id = ID) => fetch(`${base}/api/films/${id}/keep`, { method: "POST", body });
    const r = await post(JSON.stringify({ keep: true }));
    expect(await r.json()).toEqual({ keep: true });
    expect(s.films.get(ID)!.keep).toBe(true);
    expect((await post(JSON.stringify({ keep: "yes" }))).status).toBe(400);
    expect((await post(JSON.stringify({ keep: false }), "cd".repeat(8))).status).toBe(404);
  });

  it("serves prepared files with byte ranges, and nothing else under /films", async () => {
    await serve(setup().deps);
    const master = await fetch(`${base}/films/${ID}/master.m3u8`);
    expect(master.status).toBe(200);
    expect(master.headers.get("content-type")).toBe("application/vnd.apple.mpegurl");
    const seg = await fetch(`${base}/films/${ID}/main/seg_00000.m4s`, { headers: { Range: "bytes=2-4" } });
    expect(seg.status).toBe(206);
    expect(await seg.text()).toBe("234");
    expect((await fetch(`${base}/films/${ID}/subs/eng.vtt`)).headers.get("content-type")).toContain("text/vtt");

    for (const bad of [
      `/films/${ID}/main/ffmpeg.m3u8`,
      `/films/${ID}/main/seg_00000.m4s.tmp`,
      `/films/${ID}/1080p/index.m3u8`,
      `/films/${ID}/main/..%2F..%2F..%2Fetc%2Fpasswd`,
      `/films/NOTANID/master.m3u8`,
      `/films/${ID}/subs/english.vtt`,
    ]) {
      expect((await fetch(base + bad)).status, bad).toBe(404);
    }
    expect((await fetch(`${base}/films/${ID}/master.m3u8`, { method: "POST" })).status).toBe(405);
    expect((await fetch(`${base}/elsewhere`)).status).toBe(418);
  });

  it("holds a missing segment while preparing and serves it once written", async () => {
    const s = setup();
    s.setBusy(true);
    await serve(s.deps);
    setTimeout(() => writeFileSync(path.join(s.filmDir, "main", "seg_00001.m4s"), "late"), 40);
    const r = await fetch(`${base}/films/${ID}/main/seg_00001.m4s`);
    expect(r.status).toBe(200);
    expect(await r.text()).toBe("late");
  });

  it("gives 503 after the hold, 404 when not preparing", async () => {
    const s = setup();
    await serve(s.deps);
    expect((await fetch(`${base}/films/${ID}/main/seg_00009.m4s`)).status).toBe(404);
    s.setBusy(true);
    const r = await fetch(`${base}/films/${ID}/main/seg_00009.m4s`);
    expect(r.status).toBe(503);
    expect(r.headers.get("retry-after")).toBe("2");
    // playlists are never held
    expect((await fetch(`${base}/films/${ID}/720p/index.m3u8`)).status).toBe(404);
  });
});
