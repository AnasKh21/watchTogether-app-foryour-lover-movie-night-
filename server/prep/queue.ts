// One ffmpeg at a time. The job runner is injected; nothing here spawns
// anything itself.
//
// Approved in the design doc (T6 film prep):
//   D4  the 720p rendition is encoded after the main one, never in parallel
//   D9  one ffmpeg per film, never two in parallel: a tiny queue runs prep
//       jobs strictly one after the other
//
// Chosen here: the queue is global to the server, not per film, so two films
// never encode at once either (one laptop, and a night may be running). A
// film already queued or running is not queued twice: enqueueing its key
// again returns the pending promise. A failed job does not stop the queue.

export interface PrepQueue<Job, Result> {
  /** Run job after every job queued before it; resolves or rejects with it. */
  enqueue(key: string, job: Job): Promise<Result>;
  /** keys waiting, in order (not counting the running one) */
  waiting(): string[];
  /** key of the running job, or null when idle */
  running(): string | null;
  /** resolves once nothing is queued or running */
  idle(): Promise<void>;
}

export function createPrepQueue<Job, Result = void>(
  runner: (job: Job) => Promise<Result>,
): PrepQueue<Job, Result> {
  let tail: Promise<unknown> = Promise.resolve();
  let current: string | null = null;
  const order: string[] = [];
  const pending = new Map<string, Promise<Result>>();

  return {
    enqueue(key: string, job: Job): Promise<Result> {
      const existing = pending.get(key);
      if (existing) return existing;

      order.push(key);
      const run = tail.then(async () => {
        order.splice(order.indexOf(key), 1);
        current = key;
        try {
          return await runner(job);
        } finally {
          current = null;
          pending.delete(key);
        }
      });
      pending.set(key, run);
      tail = run.catch(() => {}); // a failure must not block the next job
      return run;
    },
    waiting: () => [...order],
    running: () => current,
    idle: async () => {
      while (pending.size > 0) await Promise.allSettled([...pending.values()]);
    },
  };
}

export interface StepRun {
  name: string;
  args: string[];
}

export type RunFfmpeg = (args: string[]) => Promise<void>;

/**
 * Run a plan's steps in order, one ffmpeg at a time; stop at the first
 * failure (no 720p after a failed main). onStepDone lets the caller record
 * each finished rendition in the film store.
 */
export async function runSteps(
  steps: readonly StepRun[],
  run: RunFfmpeg,
  onStepDone: (name: string) => void = () => {},
): Promise<void> {
  for (const step of steps) {
    await run(step.args);
    onStepDone(step.name);
  }
}
