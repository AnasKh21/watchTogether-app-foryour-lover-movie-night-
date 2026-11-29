// Used by ops/setup.sh:
//   npx tsx ops/apply-wslconfig.ts /mnt/c/Users/<you>/.wslconfig
// Merges mirrored networking + vmIdleTimeout into the file (see wslconfig.ts),
// backing up the old file first. Prints "changed" or "unchanged".

import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { mergeWslConfig } from "./wslconfig.js";

const file = process.argv[2];
if (!file) {
  console.error("usage: apply-wslconfig.ts <path to .wslconfig>");
  process.exit(2);
}

const existed = existsSync(file);
const { text, changed } = mergeWslConfig(existed ? readFileSync(file, "utf8") : "");
if (changed) {
  if (existed) {
    const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\..*/, "");
    copyFileSync(file, `${file}.bak-${stamp}`);
  }
  writeFileSync(file, text);
}
console.log(changed ? "changed" : "unchanged");
