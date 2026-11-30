import { existsSync, readFileSync, rmSync } from "node:fs";
import { STATE } from "./global-setup.js";

export default async function globalTeardown() {
  if (!existsSync(STATE)) return;
  const { pid, dataDir } = JSON.parse(readFileSync(STATE, "utf8")) as { pid: number; dataDir: string };
  try { process.kill(-pid); } catch { try { process.kill(pid); } catch {} }
  rmSync(dataDir, { recursive: true, force: true });
  rmSync(STATE, { force: true });
}
