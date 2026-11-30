// The assembled library against a fake Jellyfin over HTTP and real files in a
// temp media folder. ffmpeg is faked: these tests are about the wiring.

import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createLibrary, type Library } from "../../server/library/library.js";
import type { ProbeInfo } from "../../server/prep/decide.js";
import type { SpawnFn, SpawnedProcess } from "../../server/prep/process.js";
import { startFakeJellyfin, type FakeJellyfin } from "./fake-jellyfin.js";

const GiB = 1024 ** 3;
let jf: FakeJellyfin;
let tmp: string;
let server: Server | null = null;
let base: string;

beforeEach(async () => {
  jf = await startFakeJellyfin();
  tmp = mkdtempSync(path.join(tmpdir(), "oc-lib-"));
  mkdirSync(path.join(tmp, "media", "Heat (1995)"), { recursive: true });
  mkdirSync(path.join(tmp, "data"));
  writeFileSync(path.join(tmp, "media", "Heat (1995)", "Heat.mkv"), Buffer.alloc(3 * 1024 * 1024, 7));
  writeFileSync(path.join(tmp, "media", "Heat (1995)", "Heat.es.srt"), "1\n00:00:01,000 --> 00:00:02,000\nHola\n");
  jf.state.items.push(
    {
      Id: "jf-heat",
      Name: "Heat",
      Path: "/media/Heat (1995)/Heat.mkv",
      ProductionYear: 1995,
      RunTimeTicks: 102_000_000_000,
      ImageTags: { Primary: "p1" },
      MediaSources: [
        {
          MediaStreams: [
            { Type: "Subtitle", Index: 3, Language: "spa", IsTextSubtitleStream: true, IsExternal: true, Path: "/media/Heat (1995)/Heat.es.srt" },
          ],
        },
      ],
    },
    { Id: "jf-gone", Name: "Gone", Path: "/media/gone.mkv" },
  );
});
afterEach(async () => {
  if (server) await new Promise((r) => server!.close(r));
  server = null;
  await jf.close();
  rmSync(tmp, { recursive: true, force: true });
});

/** ffprobe answers with this probe; ffmpeg "succeeds" at once. */
function fakeTools(probe: ProbeInfo) {
  const ffmpegCalls: string[][] = [];
  const spawn: SpawnFn = (cmd, args) => {
    const child = new EventEmitter() as EventEmitter & SpawnedProcess;
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    Object.assign(child, { stdout, stderr, kill: () => true });
    if (cmd === "ffmpeg") ffmpegCalls.push([...args]);
    setImmediate(() => {
      if (cmd === "ffprobe") {
        stdout.end(
          JSON.stringify({
            streams: [
              { index: 0, codec_type: "video", codec_name: "mpeg4", width: 640, height: 360 },
              { index: 1, codec_type: "audio", codec_name: "mp3" },
            ],
            format: { format_name: "avi", duration: String(probe.durationS), bit_rate: "900000" },
          }),
        );
      } else {
        // the external subtitle conversion writes its output
        const out = args.at(-1)!;
        if (out.endsWith(".vtt")) writeFileSync(out, "WEBVTT\n");
        stdout.end("progress=end\n");
      }
      stderr.end();
      setImmediate(() => child.emit("close", 0, null));
    });
    return child;
  };
  return { spawn, ffmpegCalls };
}

async function start(over: Partial<Parameters<typeof createLibrary>[0]> = {}) {
  const tools = fakeTools({ durationS: 10 } as ProbeInfo);
  const lib = createLibrary({
    mediaDir: path.join(tmp, "media"),
    preparedDir: path.join(tmp, "data", "prepared"),
    filmsFile: path.join(tmp, "data", "films.json"),
    credentialsFile: path.join(tmp, "data", "jellyfin.json"),
    jellyfinUrl: jf.url,
    capBps: () => 5_500_000,
    spawn: tools.spawn,
    freeBytes: async () => 100 * GiB,
    log: () => {},
    ...over,
  });
  server = createServer(async (req, res) => {
    if (!(await lib.handle(req, res, new URL(req.url ?? "/", "http://local")))) res.writeHead(418).end();
  });
  await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
  return { lib, tools };
}

const films = async () => (await (await fetch(`${base}/api/films`)).json()) as { films: Record<string, unknown>[]; stale: boolean };

describe("createLibrary", () => {
  it("sets Jellyfin up on first use and lists the films on this laptop", async () => {
    await start();
    const body = await films();
    expect(body.stale).toBe(false);
    expect(body.films).toHaveLength(1); // "Gone" is not on this laptop
    const heat = body.films[0]!;
    expect(heat).toMatchObject({
      name: "Heat",
      year: 1995,
      runtimeS: 10_200,
      prepState: "none",
      progress: null,
      keep: false,
      masterUrl: null,
      subtitles: [],
    });
    expect(heat.id).toMatch(/^[0-9a-f]{16}$/);
    expect(heat.posterUrl).toBe(`/api/films/${heat.id}/poster`);

    const credFile = path.join(tmp, "data", "jellyfin.json");
    expect(statSync(credFile).mode & 0o777).toBe(0o600);
    expect(JSON.parse(readFileSync(credFile, "utf8"))).toMatchObject({ userName: "ourcinema", apiKey: expect.any(String) });
    const stored = JSON.parse(readFileSync(path.join(tmp, "data", "films.json"), "utf8"));
    expect(stored.films[0]).toMatchObject({ id: heat.id, jellyfinItemId: "jf-heat", sourcePath: path.join(tmp, "media", "Heat (1995)", "Heat.mkv") });
    expect(jf.state.folders).toHaveLength(1);

    const poster = await fetch(`${base}${heat.posterUrl}`);
    expect(await poster.text()).toBe("poster:jf-heat:480");
  });

  it("prepares a film end to end and reports it ready with subtitles", async () => {
    const { lib, tools } = await start();
    const [heat] = (await films()).films;
    const id = heat!.id as string;
    const r = await fetch(`${base}/api/films/${id}/prepare`, { method: "POST" });
    expect(r.status).toBe(202);
    await lib.runner.queue.idle();

    // main, 720p, then the external Spanish subtitle (no embedded text tracks)
    expect(tools.ffmpegCalls.map((a) => a.at(-1))).toEqual([
      path.join(tmp, "data", "prepared", id, "subs", "spa.vtt"),
      path.join(tmp, "data", "prepared", id, "main", "ffmpeg.m3u8"),
      path.join(tmp, "data", "prepared", id, "720p", "ffmpeg.m3u8"),
    ]);
    const after = (await films()).films[0]!;
    expect(after).toMatchObject({ prepState: "ready", masterUrl: `/films/${id}/master.m3u8`, subtitles: ["spa"], progress: null });
    const master = await fetch(`${base}/films/${id}/master.m3u8`);
    expect(await master.text()).toContain("720p/index.m3u8");

    // again: nothing to do
    await fetch(`${base}/api/films/${id}/prepare`, { method: "POST" });
    await lib.runner.queue.idle();
    expect(tools.ffmpegCalls).toHaveLength(3);
  });

  it("keeps the film id when the file is renamed", async () => {
    await start();
    const before = (await films()).films[0]!.id as string;
    const dir = path.join(tmp, "media", "Heat (1995)");
    renameSync(path.join(dir, "Heat.mkv"), path.join(dir, "Heat.1995.mkv"));
    jf.state.items[0]!.Path = "/media/Heat (1995)/Heat.1995.mkv";
    await new Promise((r) => server!.close(r));
    server = null;
    const { lib } = await start();
    expect((await films()).films[0]!.id).toBe(before);
    expect(lib.films.get(before)!.sourcePath).toBe(path.join(dir, "Heat.1995.mkv"));
  });

  it("answers 503 while Jellyfin is unreachable, then recovers", async () => {
    const realUrl = jf.url;
    let up = false;
    await start({
      fetch: (input, init) => (up ? fetch(input, init) : Promise.reject(new TypeError("fetch failed"))),
      jellyfinUrl: realUrl,
    });
    expect((await fetch(`${base}/api/films`)).status).toBe(503);
    up = true;
    expect((await fetch(`${base}/api/films`)).status).toBe(200);
  });

  it("sweeps prepared copies past retention, never the original", async () => {
    const { lib } = await start();
    const id = (await films()).films[0]!.id as string;
    const dir = path.join(tmp, "data", "prepared", id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "master.m3u8"), "#EXTM3U\n");
    lib.films.setPrepState(id, "ready", ["main", "720p"]);
    lib.films.markNight(id, 0);
    expect(await lib.sweepRetention(15 * 24 * 3600 * 1000)).toEqual([id]);
    expect(existsSync(dir)).toBe(false);
    expect(existsSync(path.join(tmp, "media", "Heat (1995)", "Heat.mkv"))).toBe(true);
  });
});
