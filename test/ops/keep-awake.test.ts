import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const SCRIPT = new URL("../../ops/keep-awake.sh", import.meta.url).pathname;

describe("ops/keep-awake.sh", () => {
  it("is valid bash", () => {
    expect(spawnSync("bash", ["-n", SCRIPT]).status).toBe(0);
  });

  it("rejects an unknown command with the usage line (exit 2)", () => {
    const r = spawnSync("bash", [SCRIPT, "forever"], { encoding: "utf8" });
    expect(r.status).toBe(2);
    expect(r.stdout).toContain("usage:");
  });

  it("always lets Windows sleep again: loop ends on the flag or the time limit, then clears the request", () => {
    const src = readFileSync(SCRIPT, "utf8");
    expect(src).toContain("Test-Path '$FLAG_WIN'"); // stop = remove the flag
    expect(src).toMatch(/AddHours\(\$hours\)/); // never past the limit
    expect(src).toContain("SetThreadExecutionState([uint32]2147483648)"); // ES_CONTINUOUS alone = release
    expect(src).toContain('hours="${2:-8}"');
  });
});
