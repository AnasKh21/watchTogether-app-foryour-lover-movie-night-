// Held segment requests. No timers or I/O of its own: the caller injects the
// file check, the sleep and the clock.
//
// Approved in the design doc (T6 film prep):
//   D6  when a segment file does not exist yet but the film is still
//       preparing, hold the request for up to 20 s, polling; then give up.
//       The caller answers with an error and the phone goes to HOLD.
//
// The last poll is shortened so the file is checked once more exactly at the
// deadline: a segment landing at 19.9 s is served whatever the poll interval.

export const HOLD_SEGMENT_TIMEOUT_MS = 20_000;
export const HOLD_SEGMENT_POLL_MS = 250;

export type SegmentWait =
  /** the file exists: serve it */
  | "ready"
  /** missing and the film is not preparing (anymore): a plain 404 */
  | "missing"
  /** still missing after the timeout while preparing: error, phone goes to HOLD */
  | "timeout";

export interface SegmentWaitDeps {
  exists: (path: string) => boolean | Promise<boolean>;
  /** read on every poll: a prep that fails mid-wait stops the hold early */
  isPreparing: () => boolean;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
  timeoutMs?: number;
  pollMs?: number;
}

export async function waitForSegment(path: string, deps: SegmentWaitDeps): Promise<SegmentWait> {
  const timeoutMs = deps.timeoutMs ?? HOLD_SEGMENT_TIMEOUT_MS;
  const pollMs = Math.max(1, deps.pollMs ?? HOLD_SEGMENT_POLL_MS);
  const deadline = deps.now() + timeoutMs;

  for (;;) {
    if (await deps.exists(path)) return "ready";
    if (!deps.isPreparing()) return "missing";
    const left = deadline - deps.now();
    if (left <= 0) return "timeout";
    await deps.sleep(Math.min(pollMs, left));
  }
}
