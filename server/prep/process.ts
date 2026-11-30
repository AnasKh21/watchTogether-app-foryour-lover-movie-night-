// Running ffmpeg/ffprobe. The spawn function is injected so tests can fake a
// process; the server passes node:child_process spawn.

import { spawn as nodeSpawn } from "node:child_process";

/** The part of a ChildProcess we use. */
export interface SpawnedProcess {
  stdout: NodeJS.ReadableStream | null;
  stderr: NodeJS.ReadableStream | null;
  on(event: "close", listener: (code: number | null, signal: NodeJS.Signals | null) => void): unknown;
  on(event: "error", listener: (err: Error) => void): unknown;
  kill(signal?: NodeJS.Signals): boolean;
}

export type SpawnFn = (command: string, args: readonly string[]) => SpawnedProcess;

export const defaultSpawn: SpawnFn = (command, args) =>
  nodeSpawn(command, [...args], { stdio: ["ignore", "pipe", "pipe"] });

/** Keep the end of stderr only: ffmpeg's last lines say why it failed. */
export const STDERR_TAIL_BYTES = 4096;

export class ProcessError extends Error {
  constructor(
    readonly command: string,
    readonly code: number | null,
    readonly stderrTail: string,
  ) {
    super(`${command} exited with ${code}: ${stderrTail.trim().split("\n").slice(-3).join(" | ")}`);
  }
}

export interface RunOptions {
  /** every complete stdout line, as it arrives */
  onStdoutLine?: (line: string) => void;
  /** collect stdout and resolve with it */
  collectStdout?: boolean;
}

/** Run to completion; resolves with stdout (when collected), rejects on a non-zero exit. */
export function runProcess(spawn: SpawnFn, command: string, args: readonly string[], opts: RunOptions = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    let child: SpawnedProcess;
    try {
      child = spawn(command, args);
    } catch (err) {
      return reject(err);
    }
    let out = "";
    let partial = "";
    let errTail = "";
    let settled = false;
    const finish = (fn: () => void) => {
      if (!settled) {
        settled = true;
        fn();
      }
    };

    child.stdout?.on("data", (chunk: Buffer | string) => {
      const text = String(chunk);
      if (opts.collectStdout) out += text;
      if (opts.onStdoutLine) {
        const lines = (partial + text).split("\n");
        partial = lines.pop() ?? "";
        for (const l of lines) opts.onStdoutLine(l.replace(/\r$/, ""));
      }
    });
    child.stderr?.on("data", (chunk: Buffer | string) => {
      errTail = (errTail + String(chunk)).slice(-STDERR_TAIL_BYTES);
    });
    child.on("error", (err) => finish(() => reject(err)));
    child.on("close", (code) =>
      finish(() => {
        if (partial && opts.onStdoutLine) opts.onStdoutLine(partial);
        if (code === 0) resolve(out);
        else reject(new ProcessError(command, code, errTail));
      }),
    );
  });
}
