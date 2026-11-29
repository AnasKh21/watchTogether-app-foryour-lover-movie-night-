// Used by ops/setup.sh:
//   npx tsx ops/render-turn-conf.ts <tailscale-ipv4> <tailnet-dns-name> [data-dir]
// Creates <data>/turn-secret (0600) once, then writes <data>/turnserver.conf
// (0600). Prints "changed" or "unchanged" so setup.sh knows whether coturn
// needs a restart.

import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { newTurnSecret } from "../server/rtc/turn.js";
import { renderTurnserverConf } from "../server/rtc/turnserver-conf.js";

const [ip, realm, dataArg = "data"] = process.argv.slice(2);
if (!ip || !realm) {
  console.error("usage: render-turn-conf.ts <tailscale-ipv4> <tailnet-dns-name> [data-dir]");
  process.exit(2);
}

const dataDir = path.resolve(dataArg);
const secretFile = path.join(dataDir, "turn-secret");
const confFile = path.join(dataDir, "turnserver.conf");
mkdirSync(dataDir, { recursive: true });

if (!existsSync(secretFile)) writeFileSync(secretFile, newTurnSecret() + "\n", { mode: 0o600, flag: "wx" });
chmodSync(secretFile, 0o600);
const secret = readFileSync(secretFile, "utf8").trim();

let conf: string;
try {
  conf = renderTurnserverConf({ tailscaleIp: ip, realm, secret });
} catch (err) {
  console.error((err as Error).message);
  process.exit(1);
}
const before = existsSync(confFile) ? readFileSync(confFile, "utf8") : null;
if (before !== conf) writeFileSync(confFile, conf, { mode: 0o600 });
chmodSync(confFile, 0o600);
console.log(before === conf ? "unchanged" : "changed");
