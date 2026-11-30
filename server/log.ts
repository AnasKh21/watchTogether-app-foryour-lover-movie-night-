// Client log channel (eng review O3): the phone reports spike results and
// errors to the server, because without a Mac there is no Web Inspector.

export const MAX_LOG_BYTES = 8 * 1024;
const LABEL = /^[A-Za-z0-9_.:-]{1,32}$/;

export interface ClientLogEntry {
  at: number;
  /** who sent it (the person's name), added by the server */
  by?: string;
  check: string;
  event: string;
  data?: unknown;
}

export type ParseResult =
  | { ok: true; entry: ClientLogEntry }
  | { ok: false; reason: "too-large" | "invalid-json" | "missing-fields" };

export function parseClientLog(raw: string, nowMs: number): ParseResult {
  if (Buffer.byteLength(raw, "utf8") > MAX_LOG_BYTES) return { ok: false, reason: "too-large" };

  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return { ok: false, reason: "invalid-json" };
  }

  if (typeof value !== "object" || value === null) return { ok: false, reason: "missing-fields" };
  const { check, event, data } = value as Record<string, unknown>;
  if (typeof check !== "string" || !LABEL.test(check)) return { ok: false, reason: "missing-fields" };
  if (typeof event !== "string" || !LABEL.test(event)) return { ok: false, reason: "missing-fields" };

  const entry: ClientLogEntry = { at: nowMs, check, event };
  if (data !== undefined) entry.data = data;
  return { ok: true, entry };
}
