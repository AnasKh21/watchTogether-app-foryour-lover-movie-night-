// Pure sync rules for the room. No timers, no I/O: callers pass the clock in.
//
// Approved in the eng review of the design doc:
//   R1  never change playbackRate (iOS Safari freezes ~200-300 ms on a rate change)
//   R7  seek only when drift >= 500 ms in 2 consecutive reports, at most once
//       per 30 s, aiming ahead by the phone's measured seek latency
//   Q2  ignore the low-buffer HOLD rule for 3 s after a self-initiated seek
//   design: HOLD below 2 s buffered, leave HOLD when both have >= 5 s

export const DRIFT_SEEK_THRESHOLD_MS = 500;
export const DRIFT_CONSECUTIVE_REPORTS = 2;
export const SEEK_COOLDOWN_MS = 30_000;

export const HOLD_BUFFER_S = 2;
export const RESUME_BUFFER_S = 5;
export const SELF_SEEK_GRACE_MS = 3000;

export interface DriftState {
  overThresholdStreak: number;
  lastSeekAtMs: number | null;
}

export interface DriftReport {
  /** client position minus expected position, in ms (sign ignored) */
  driftMs: number;
  nowMs: number;
  /** where the client should be right now, in seconds of film time */
  expectedPositionS: number;
  /** this client's measured time from seek() to playing again */
  seekLatencyMs: number;
}

export type DriftDecision = { action: "none" } | { action: "seek"; toPositionS: number };

export function createDriftState(): DriftState {
  return { overThresholdStreak: 0, lastSeekAtMs: null };
}

export function decideDrift(state: DriftState, report: DriftReport): DriftDecision {
  if (Math.abs(report.driftMs) < DRIFT_SEEK_THRESHOLD_MS) {
    state.overThresholdStreak = 0;
    return { action: "none" };
  }

  state.overThresholdStreak += 1;
  if (state.overThresholdStreak < DRIFT_CONSECUTIVE_REPORTS) return { action: "none" };

  const coolingDown =
    state.lastSeekAtMs !== null && report.nowMs - state.lastSeekAtMs < SEEK_COOLDOWN_MS;
  if (coolingDown) return { action: "none" };

  state.overThresholdStreak = 0;
  state.lastSeekAtMs = report.nowMs;
  return {
    action: "seek",
    toPositionS: report.expectedPositionS + report.seekLatencyMs / 1000,
  };
}

export interface HoldCheck {
  bufferedAheadS: number;
  nowMs: number;
  lastSelfSeekAtMs: number | null;
}

export function shouldEnterHold(check: HoldCheck): boolean {
  const inGrace =
    check.lastSelfSeekAtMs !== null && check.nowMs - check.lastSelfSeekAtMs < SELF_SEEK_GRACE_MS;
  if (inGrace) return false;
  return check.bufferedAheadS < HOLD_BUFFER_S;
}

/** Both phones must report at least RESUME_BUFFER_S buffered. */
export function canLeaveHold(bufferedAheadByClientS: readonly number[]): boolean {
  return (
    bufferedAheadByClientS.length > 0 &&
    bufferedAheadByClientS.every((s) => s >= RESUME_BUFFER_S)
  );
}
