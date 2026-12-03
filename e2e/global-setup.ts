// Start a throwaway server on its own random port (E2E_PORT) with a COPY of this laptop's data (tickets,
// relay secret, Jellyfin access, prepared films), so the real session is never touched.
import { spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const PORT = process.env.E2E_PORT ?? "8099";
// One state file per run (per port), so parallel runs don't overwrite each other.
export const STATE = path.join(tmpdir(), `our-cinema-e2e-${PORT}.json`);

export default async function globalSetup() {
  const real = path.join(ROOT, "data");
  if (!existsSync(path.join(real, "identity.json"))) throw new Error("No data/identity.json: run `npm start` once (and ops/setup.sh) before e2e.");
  const dataDir = mkdtempSync(path.join(tmpdir(), "our-cinema-e2e-"));
  for (const f of ["identity.json", "config.json", "turn-secret", "jellyfin.json", "films.json", "vapid.json"]) {
    if (existsSync(path.join(real, f))) copyFileSync(path.join(real, f), path.join(dataDir, f));
  }
  if (existsSync(path.join(real, "prepared"))) symlinkSync(path.join(real, "prepared"), path.join(dataDir, "prepared"));

  // Through ops/run.sh, like `npm start`, so "Restart cinema" really restarts.
  const child = spawn("bash", [path.join(ROOT, "ops", "run.sh")], {
    cwd: ROOT,
    env: { ...process.env, DATA_DIR: dataDir, PORT, PUBLIC_URL: "", OUR_CINEMA_E2E: "1" },
    stdio: "ignore",
    detached: true,
  });
  child.unref();
  writeFileSync(STATE, JSON.stringify({ pid: child.pid, dataDir }));

  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`http://localhost:${PORT}/who`);
      if (r.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`The e2e server didn't start on :${PORT}`);
}
