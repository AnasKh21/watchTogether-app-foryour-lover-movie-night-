// Start a throwaway server on :8099 with a COPY of this laptop's data (tickets,
// relay secret, Jellyfin access, prepared films), so the real session is never touched.
import { spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
export const STATE = path.join(tmpdir(), "our-cinema-e2e.json");

export default async function globalSetup() {
  const real = path.join(ROOT, "data");
  if (!existsSync(path.join(real, "identity.json"))) throw new Error("No data/identity.json: run `npm start` once (and ops/setup.sh) before e2e.");
  const dataDir = mkdtempSync(path.join(tmpdir(), "our-cinema-e2e-"));
  for (const f of ["identity.json", "config.json", "turn-secret", "jellyfin.json", "films.json", "vapid.json"]) {
    if (existsSync(path.join(real, f))) copyFileSync(path.join(real, f), path.join(dataDir, f));
  }
  if (existsSync(path.join(real, "prepared"))) symlinkSync(path.join(real, "prepared"), path.join(dataDir, "prepared"));

  const child = spawn(path.join(ROOT, "node_modules", ".bin", "tsx"), ["server/index.ts"], {
    cwd: ROOT,
    env: { ...process.env, DATA_DIR: dataDir, PORT: "8099", PUBLIC_URL: "" },
    stdio: "ignore",
    detached: true,
  });
  child.unref();
  writeFileSync(STATE, JSON.stringify({ pid: child.pid, dataDir }));

  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch("http://localhost:8099/who");
      if (r.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("The e2e server didn't start on :8099");
}
