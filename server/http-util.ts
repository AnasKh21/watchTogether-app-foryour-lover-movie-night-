import { createReadStream, promises as fs } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import { parseRange } from "./range.js";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".webmanifest": "application/manifest+json",
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".mov": "video/quicktime",
  ".m3u8": "application/vnd.apple.mpegurl",
  ".ts": "video/mp2t",
  ".m4s": "video/iso.segment",
  ".vtt": "text/vtt; charset=utf-8",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};

/** Resolve a URL path inside `base`, refusing anything that escapes it. */
export function safeJoin(base: string, urlPath: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  const full = path.resolve(base, "." + path.posix.normalize("/" + decoded));
  return full === base || full.startsWith(base + path.sep) ? full : null;
}

export async function sendFile(req: IncomingMessage, res: ServerResponse, file: string): Promise<void> {
  let stat;
  try {
    stat = await fs.stat(file);
  } catch {
    return void res.writeHead(404).end("Not found");
  }
  if (!stat.isFile()) return void res.writeHead(404).end("Not found");

  const type = TYPES[path.extname(file).toLowerCase()] ?? "application/octet-stream";
  const range = parseRange(req.headers.range, stat.size);
  const common = { "Content-Type": type, "Accept-Ranges": "bytes", "Cache-Control": "no-store" };

  if (range.kind === "unsatisfiable") {
    return void res.writeHead(416, { ...common, "Content-Range": `bytes */${stat.size}` }).end();
  }
  if (range.kind === "full") {
    res.writeHead(200, { ...common, "Content-Length": stat.size });
    if (req.method === "HEAD") return void res.end();
    createReadStream(file).pipe(res);
    return;
  }
  res.writeHead(206, {
    ...common,
    "Content-Length": range.end - range.start + 1,
    "Content-Range": `bytes ${range.start}-${range.end}/${stat.size}`,
  });
  if (req.method === "HEAD") return void res.end();
  createReadStream(file, { start: range.start, end: range.end }).pipe(res);
}

export function readBody(req: IncomingMessage, limit: number): Promise<string | null> {
  return new Promise((resolve) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > limit) {
        resolve(null);
        req.destroy();
      } else chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", () => resolve(null));
  });
}

export async function readJson(req: IncomingMessage, limit = 4096): Promise<Record<string, unknown> | null> {
  const body = await readBody(req, limit);
  if (body === null) return null;
  try {
    const v: unknown = JSON.parse(body);
    return typeof v === "object" && v !== null ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export function sendJson(res: ServerResponse, status: number, value: unknown, headers: Record<string, string> = {}): void {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers });
  res.end(JSON.stringify(value));
}

export function sendHtml(res: ServerResponse, status: number, html: string, headers: Record<string, string> = {}): void {
  res.writeHead(status, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", ...headers });
  res.end(html);
}
