// `npm run -s spikelog`: Wave 0 numbers from data/spike-log.jsonl.
// Per person and film: how much of the time the picture was the main rendition
// (5 s "film/quality" samples from the /sync.html bench) and how many holds
// ("sync/state" entries whose state is "hold"; the bench logs state changes only).
//
//   npm run -s spikelog                  every person × film in the log
//   npm run -s spikelog -- --since 30m   only the last 30 minutes (m or h)
//   npm run -s spikelog -- --main 1080   main rendition height (default: the tallest sample seen)
//   npm run -s spikelog -- --json        machine output (schemaVersion 1)
//   npm run -s spikelog -- --strict      exit 1 when a log line can't be read
//
// Exit codes: 0 ok (also "no samples yet"), 1 unreadable lines with --strict or
// missing DATA_DIR, 2 usage error. Never prompts. Honours DATA_DIR.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const WAVE0_TARGET_MAIN_PCT = 90;
export const WAVE0_MAX_HOLDS = 2;

export interface SpikeRow {
  by: string;
  filmId: string;
  samples: number;
  mainHeight: number;
  mainSamples: number;
  mainPct: number;
  holds: number;
  firstAt: number;
  lastAt: number;
  pass: boolean;
}

export interface SpikeSummary {
  schemaVersion: 1;
  rows: SpikeRow[];
  badLines: { line: number; reason: string }[];
}

interface Entry {
  at: number;
  check?: string;
  event?: string;
  by?: string;
  data?: Record<string, unknown>;
}

/** Pure: summarise log text. `sinceAt` drops older entries; `mainHeight` overrides the tallest-sample rule. */
export function summarize(text: string, opts: { sinceAt?: number; mainHeight?: number } = {}): SpikeSummary {
  const badLines: SpikeSummary["badLines"] = [];
  const groups = new Map<string, { by: string; filmId: string; heights: number[]; holds: number; firstAt: number; lastAt: number }>();
  // Holds are logged without a film id: they count toward the film that person last sampled.
  const lastFilmBy = new Map<string, string>();
  const lines = text.split("\n");
  lines.forEach((raw, i) => {
    if (raw.trim() === "") return;
    let e: Entry;
    try {
      e = JSON.parse(raw) as Entry;
    } catch {
      badLines.push({ line: i + 1, reason: "not JSON" });
      return;
    }
    if (typeof e.at !== "number") {
      badLines.push({ line: i + 1, reason: "no timestamp" });
      return;
    }
    if (opts.sinceAt !== undefined && e.at < opts.sinceAt) return;
    const by = typeof e.by === "string" ? e.by : "?";
    if (e.check === "film" && e.event === "quality") {
      const filmId = typeof e.data?.filmId === "string" ? e.data.filmId : null;
      const h = typeof e.data?.videoHeight === "number" ? e.data.videoHeight : null;
      if (!filmId || h === null || h <= 0) return; // nothing loaded yet: not a sample
      lastFilmBy.set(by, filmId);
      const g = group(by, filmId, e.at);
      g.heights.push(h);
      g.lastAt = e.at;
    } else if (e.check === "sync" && e.event === "state" && e.data?.state === "hold") {
      const filmId = lastFilmBy.get(by);
      if (!filmId) return;
      const g = group(by, filmId, e.at);
      g.holds += 1;
      g.lastAt = Math.max(g.lastAt, e.at);
    }
  });

  function group(by: string, filmId: string, at: number) {
    const key = `${by}\u0000${filmId}`;
    let g = groups.get(key);
    if (!g) {
      g = { by, filmId, heights: [], holds: 0, firstAt: at, lastAt: at };
      groups.set(key, g);
    }
    return g;
  }

  const rows: SpikeRow[] = [...groups.values()]
    .filter((g) => g.heights.length > 0)
    .map((g) => {
      const mainHeight = opts.mainHeight ?? Math.max(...g.heights);
      const mainSamples = g.heights.filter((h) => h >= mainHeight).length;
      const mainPct = Math.round((mainSamples / g.heights.length) * 1000) / 10;
      return {
        by: g.by,
        filmId: g.filmId,
        samples: g.heights.length,
        mainHeight,
        mainSamples,
        mainPct,
        holds: g.holds,
        firstAt: g.firstAt,
        lastAt: g.lastAt,
        pass: mainPct >= WAVE0_TARGET_MAIN_PCT && g.holds <= WAVE0_MAX_HOLDS,
      };
    });
  return { schemaVersion: 1, rows, badLines };
}

/** "30m" / "2h" → milliseconds, or null when malformed. */
export function parseSince(s: string): number | null {
  const m = /^(\d+)([mh])$/.exec(s);
  if (!m) return null;
  return Number(m[1]) * (m[2] === "h" ? 3_600_000 : 60_000);
}

const USAGE = "usage: npm run -s spikelog -- [--since <N>m|<N>h] [--main <height>] [--json] [--strict]";

export function main(argv: string[], env: NodeJS.ProcessEnv, now: number, out: (s: string) => void, err: (s: string) => void): number {
  let json = false;
  let strict = false;
  let sinceAt: number | undefined;
  let mainHeight: number | undefined;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--json") json = true;
    else if (a === "--strict") strict = true;
    else if (a === "--since") {
      const ms = parseSince(argv[++i] ?? "");
      if (ms === null) return usage(`--since needs a value like 30m or 2h`);
      sinceAt = now - ms;
    } else if (a === "--main") {
      const h = Number(argv[++i]);
      if (!Number.isInteger(h) || h <= 0) return usage(`--main needs a picture height in pixels, e.g. 1080`);
      mainHeight = h;
    } else return usage(`unknown option ${a}`);
  }
  function usage(why: string) {
    err(`${why}\n${USAGE}`);
    return 2;
  }

  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const dataDir = path.resolve(env.DATA_DIR ?? path.join(root, "data"));
  if (!existsSync(dataDir)) {
    err(`DATA_DIR not found: ${dataDir} (set DATA_DIR or run \`npm start\` once)`);
    return 1;
  }
  const file = path.join(dataDir, "spike-log.jsonl");
  const text = existsSync(file) ? readFileSync(file, "utf8") : "";
  const s = summarize(text, { sinceAt, mainHeight });
  for (const b of s.badLines) err(`${file}:${b.line}: skipped (${b.reason})`);

  if (json) out(JSON.stringify(s, null, 2));
  else if (s.rows.length === 0) out("No samples yet: play a film on /sync.html for a few minutes first.");
  else {
    out(`Wave 0 target: main rendition ≥ ${WAVE0_TARGET_MAIN_PCT}% of samples, ≤ ${WAVE0_MAX_HOLDS} holds.`);
    for (const r of s.rows) {
      const mins = Math.round((r.lastAt - r.firstAt) / 60_000);
      out(
        `${r.by} · ${r.filmId}: main (${r.mainHeight}p) ${r.mainPct}% of ${r.samples} samples (~${mins} min), ` +
          `holds ${r.holds} → ${r.pass ? "PASS" : "FAIL"}`,
      );
    }
  }
  return strict && s.badLines.length > 0 ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main(process.argv.slice(2), process.env, Date.now(), (s) => console.log(s), (s) => console.error(s)));
}
