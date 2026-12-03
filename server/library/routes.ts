// HTTP routes for the catalogue and the prepared films. Mounted by
// server/index.ts for authenticated people only (server/routes.ts: "person").
//
//   GET  /api/films                       catalogue (Jellyfin + film store)
//   GET  /api/films/<id>/poster           poster, proxied (the token stays here)
//   POST /api/films/<id>/prepare          queue preparation (idempotent)
//   POST /api/films/<id>/keep {keep}      exempt from / return to retention
//   GET  /films/<id>/master.m3u8
//   GET  /films/<id>/<main|720p>/<index.m3u8|init.mp4|seg_NNNNN.m4s>
//   GET  /films/<id>/subs/<lang>.vtt
//
// Design D6: a segment or init file that does not exist yet while its film is
// preparing is held up to 20 s (held.ts), then answered 503; the phone goes
// to HOLD. ffmpeg's side playlist (ffmpeg.m3u8) and temp files are never served.

import { existsSync, promises as fs } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { readJson, safeJoin, sendFile, sendJson } from "../http-util.js";
import { waitForSegment, type SegmentWaitDeps } from "../prep/held.js";
import { FILM_ID_RE, type PrepRunner } from "../prep/runner.js";
import type { FilmStore } from "../store/films.js";
import type { Catalogue } from "./catalogue.js";

export interface LibraryRoutesDeps {
  catalogue: Pick<Catalogue, "list" | "poster">;
  runner: Pick<PrepRunner, "prepare" | "isBusy">;
  films: FilmStore;
  /** absolute */
  preparedDir: string;
  /** overrides for the segment hold (tests shorten it) */
  hold?: Partial<Pick<SegmentWaitDeps, "sleep" | "now" | "timeoutMs" | "pollMs">>;
  log?: (line: string) => void;
}

const API = /^\/api\/films\/([0-9a-f]{16})\/(poster|prepare|keep)$/;
const FILES = /^\/films\/([0-9a-f]{16})\/(master\.m3u8|(?:main|720p)\/(?:index\.m3u8|init\.mp4|seg_\d{5}\.m4s)|subs\/[a-z]{2,3}\.vtt)$/;
const HOLDABLE = /\/(?:init\.mp4|seg_\d{5}\.m4s)$/;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function createLibraryRoutes(deps: LibraryRoutesDeps) {
  const log = deps.log ?? ((l: string) => console.error(`[library] ${l}`));
  const isRead = (req: IncomingMessage) => req.method === "GET" || req.method === "HEAD";

  async function handle(req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> {
    const p = url.pathname;

    if (p === "/api/films") {
      if (!isRead(req)) return void res.writeHead(405, { Allow: "GET" }).end(), true;
      try {
        sendJson(res, 200, await deps.catalogue.list());
      } catch (err) {
        log(`catalogue unavailable: ${(err as Error).message}`);
        sendJson(res, 503, { error: "library-unavailable" }, { "Retry-After": "10" });
      }
      return true;
    }

    const api = API.exec(p);
    if (api) {
      const [, id, action] = api as unknown as [string, string, string];
      if (action === "poster") {
        if (!isRead(req)) return void res.writeHead(405, { Allow: "GET" }).end(), true;
        let img;
        try {
          img = await deps.catalogue.poster(id);
        } catch (err) {
          log(`poster ${id}: ${(err as Error).message}`);
          return void res.writeHead(502).end(), true;
        }
        if (!img) return void res.writeHead(404).end(), true;
        res.writeHead(200, { "Content-Type": img.contentType, "Content-Length": img.body.length, "Cache-Control": "private, max-age=86400" });
        return void res.end(req.method === "HEAD" ? undefined : img.body), true;
      }
      if (req.method !== "POST") return void res.writeHead(405, { Allow: "POST" }).end(), true;
      if (action === "prepare") {
        const r = await deps.runner.prepare(id);
        if (!r.ok) return sendJson(res, r.reason === "unknown-film" ? 404 : 507, { error: r.reason }), true;
        return sendJson(res, 202, { prepState: r.state }), true;
      }
      // keep
      const body = await readJson(req);
      if (typeof body?.keep !== "boolean") return sendJson(res, 400, { error: "keep must be true or false" }), true;
      const film = deps.films.setKeep(id, body.keep);
      return film ? sendJson(res, 200, { keep: film.keep }) : sendJson(res, 404, { error: "unknown-film" }), true;
    }

    if (p.startsWith("/films/")) {
      if (!isRead(req)) return void res.writeHead(405, { Allow: "GET, HEAD" }).end(), true;
      const m = FILES.exec(p);
      const file = m ? safeJoin(deps.preparedDir, p.slice("/films".length)) : null;
      if (!m || !file || !FILM_ID_RE.test(m[1]!)) return void res.writeHead(404).end(), true;
      const id = m[1]!;
      if (!existsSync(file) && HOLDABLE.test(p)) {
        const wait = await waitForSegment(file, {
          exists: (f) => fs.access(f).then(() => true, () => false),
          isPreparing: () => deps.runner.isBusy(id),
          sleep: deps.hold?.sleep ?? sleep,
          now: deps.hold?.now ?? Date.now,
          ...(deps.hold?.timeoutMs !== undefined ? { timeoutMs: deps.hold.timeoutMs } : {}),
          ...(deps.hold?.pollMs !== undefined ? { pollMs: deps.hold.pollMs } : {}),
        });
        if (wait === "timeout") return void res.writeHead(503, { "Retry-After": "2", "Cache-Control": "no-store" }).end(), true;
        if (wait === "missing") return void res.writeHead(404).end(), true;
      }
      await sendFile(req, res, file);
      return true;
    }

    if (p.startsWith("/api/films/")) return void res.writeHead(404).end(), true;
    return false;
  }

  return { handle };
}
