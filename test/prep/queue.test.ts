import { describe, expect, it } from "vitest";
import { createPrepQueue, runSteps } from "../../server/prep/queue.js";

/** A promise the test settles by hand, standing in for one ffmpeg run. */
function deferred() {
  let resolve!: () => void;
  let reject!: (e: Error) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

/** A fake injected runner: each job is a name, finished or failed by hand. */
function fakeRunner() {
  const runs = new Map<string, ReturnType<typeof deferred>>();
  const started: string[] = [];
  let active = 0;
  let maxActive = 0;
  const runner = async (job: string) => {
    const d = deferred();
    runs.set(job, d);
    started.push(job);
    active++;
    maxActive = Math.max(maxActive, active);
    try {
      await d.promise;
      return job;
    } finally {
      active--;
    }
  };
  return {
    started,
    maxActive: () => maxActive,
    finish: (job: string) => runs.get(job)!.resolve(),
    fail: (job: string) => runs.get(job)!.reject(new Error(`${job} failed`)),
    queue: () => createPrepQueue(runner),
  };
}

// Design doc D9: one ffmpeg per film, never two in parallel.
describe("createPrepQueue", () => {
  it("runs jobs one at a time, in order", async () => {
    const r = fakeRunner();
    const q = r.queue();
    const a = q.enqueue("a", "a");
    const b = q.enqueue("b", "b");
    const c = q.enqueue("c", "c");
    await flush();
    expect(r.started).toEqual(["a"]);
    expect(q.running()).toBe("a");
    expect(q.waiting()).toEqual(["b", "c"]);

    r.finish("a");
    expect(await a).toBe("a");
    await flush();
    expect(r.started).toEqual(["a", "b"]);
    r.finish("b");
    await flush();
    r.finish("c");
    expect(await Promise.all([b, c])).toEqual(["b", "c"]);
    expect(r.maxActive()).toBe(1);
    expect(q.running()).toBeNull();
    expect(q.waiting()).toEqual([]);
  });

  it("keeps going after a failed job, and reports the failure to its caller", async () => {
    const r = fakeRunner();
    const q = r.queue();
    const a = q.enqueue("a", "a");
    const b = q.enqueue("b", "b");
    await flush();
    r.fail("a");
    await expect(a).rejects.toThrow("a failed");
    await flush();
    expect(r.started).toEqual(["a", "b"]);
    r.finish("b");
    expect(await b).toBe("b");
  });

  it("treats a runner that throws synchronously like a failed run", async () => {
    const q = createPrepQueue((job: string) => {
      if (job === "bad") throw new Error("boom");
      return Promise.resolve(job.length);
    });
    const bad = q.enqueue("bad", "bad");
    const ok = q.enqueue("ok", "ok");
    await expect(bad).rejects.toThrow("boom");
    expect(await ok).toBe(2);
  });

  it("does not queue the same film twice while it is waiting or running", async () => {
    const r = fakeRunner();
    const q = r.queue();
    const first = q.enqueue("film-1", "film-1");
    const again = q.enqueue("film-1", "film-1");
    expect(again).toBe(first);
    await flush();
    r.finish("film-1");
    await first;
    expect(r.started).toEqual(["film-1"]);
  });

  it("accepts the same film again once its job is done", async () => {
    const q = createPrepQueue(async (n: number) => n * 10);
    expect(await q.enqueue("f", 1)).toBe(10);
    expect(await q.enqueue("f", 2)).toBe(20);
  });

  it("reports idle once everything has settled", async () => {
    const r = fakeRunner();
    const q = r.queue();
    void q.enqueue("a", "a");
    const b = q.enqueue("b", "b");
    b.catch(() => {});
    let idle = false;
    const done = q.idle().then(() => (idle = true));
    await flush();
    r.finish("a");
    await flush();
    expect(idle).toBe(false);
    r.fail("b");
    await done;
    expect(idle).toBe(true);
  });
});

// D4: the 720p rendition is encoded after the main one, never in parallel;
// a failed main stops the plan.
describe("runSteps", () => {
  const steps = [
    { name: "subtitles", args: ["s"] },
    { name: "main", args: ["m"] },
    { name: "720p", args: ["l"] },
  ];

  it("runs each step after the previous one finished", async () => {
    const log: string[] = [];
    let active = 0;
    await runSteps(
      steps,
      async (args) => {
        active++;
        expect(active).toBe(1);
        log.push(`start ${args[0]}`);
        await flush();
        log.push(`end ${args[0]}`);
        active--;
      },
      (name) => log.push(`done ${name}`),
    );
    expect(log).toEqual(["start s", "end s", "done subtitles", "start m", "end m", "done main", "start l", "end l", "done 720p"]);
  });

  it("stops at the first failure: no 720p after a failed main", async () => {
    const ran: string[] = [];
    const done: string[] = [];
    const run = async (args: string[]) => {
      ran.push(args[0]!);
      if (args[0] === "m") throw new Error("ffmpeg exited 1");
    };
    await expect(runSteps(steps, run, (n) => done.push(n))).rejects.toThrow("ffmpeg exited 1");
    expect(ran).toEqual(["s", "m"]);
    expect(done).toEqual(["subtitles"]);
  });

  it("serialises two films' plans through the queue", async () => {
    let active = 0;
    let maxActive = 0;
    const ran: string[] = [];
    const run = async (args: string[]) => {
      active++;
      maxActive = Math.max(maxActive, active);
      ran.push(args[0]!);
      await flush();
      active--;
    };
    const q = createPrepQueue((plan: { film: string }) =>
      runSteps(steps.map((s) => ({ ...s, args: [`${plan.film}:${s.args[0]}`] })), run),
    );
    await Promise.all([q.enqueue("f1", { film: "f1" }), q.enqueue("f2", { film: "f2" })]);
    expect(maxActive).toBe(1);
    expect(ran).toEqual(["f1:s", "f1:m", "f1:l", "f2:s", "f2:m", "f2:l"]);
  });
});
