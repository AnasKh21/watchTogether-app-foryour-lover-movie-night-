// `npm run tickets`: print both ticket links (for testing two screens).
// The localhost link works in the Windows browser (WSL forwards localhost).
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { IdentityData } from "./identity.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = path.resolve(process.env.DATA_DIR ?? path.join(root, "data"));
const idFile = path.join(dataDir, "identity.json");
if (!existsSync(idFile)) {
  console.log("No tickets yet: run `npm start` once.");
  process.exit(0);
}
const data = JSON.parse(readFileSync(idFile, "utf8")) as IdentityData;
const cfgFile = path.join(dataDir, "config.json");
const publicUrl = existsSync(cfgFile) ? (JSON.parse(readFileSync(cfgFile, "utf8")) as { publicUrl?: string }).publicUrl : undefined;
const port = process.env.PORT ?? "8080";

for (const p of data.people) {
  const pathPart = `/join/${encodeURIComponent(p.token)}`;
  console.log(`${p.role === "owner" ? "You" : p.name} (${p.role})`);
  if (publicUrl) console.log(`  phone:   ${publicUrl}${pathPart}`);
  console.log(`  this PC: http://localhost:${port}${pathPart}`);
}
if (!data.people.some((p) => p.role === "partner")) console.log("\nNo partner yet: add her name in Settings → Invite setup.");
