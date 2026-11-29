// Merges the settings Our Cinema needs into %UserProfile%\.wslconfig without
// touching anything else in it (other keys, other sections, comments, CRLF,
// a UTF-8 BOM). Pure: ops/apply-wslconfig.ts does the file work.
//
//   [wsl2]
//   networkingMode=mirrored   (Windows 11 22H2+)
//   vmIdleTimeout=-1          (WSL never stops on its own)

export const WSL2_SETTINGS: ReadonlyArray<readonly [string, string]> = [
  ["networkingMode", "mirrored"],
  ["vmIdleTimeout", "-1"],
];

export interface MergeResult {
  text: string;
  changed: boolean;
}

const SECTION = /^\s*\[([^\]]+)\]\s*$/;
const KEY_VALUE = /^\s*([^#;=\s][^=]*?)\s*=\s*(.*?)\s*$/;

export function mergeWslConfig(original: string, settings = WSL2_SETTINGS): MergeResult {
  const bom = original.startsWith("﻿") ? "﻿" : "";
  const body = bom ? original.slice(1) : original;
  const eol = body.includes("\r\n") ? "\r\n" : "\n";
  const lines = body.length ? body.split(/\r?\n/) : [];
  if (lines[lines.length - 1] === "") lines.pop();

  const want = new Map(settings.map(([k, v]) => [k.toLowerCase(), [k, v] as const]));
  const seen = new Set<string>();
  let changed = false;
  let wsl2Sections = 0;
  let inWsl2 = false;
  let insertAt = -1; // just after the first [wsl2] section's last non-blank line

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const section = SECTION.exec(line);
    if (section) {
      inWsl2 = section[1]!.trim().toLowerCase() === "wsl2";
      if (inWsl2 && ++wsl2Sections === 1) insertAt = i + 1;
      continue;
    }
    if (!inWsl2) continue;
    if (wsl2Sections === 1 && line.trim() !== "") insertAt = i + 1;

    // Fix our keys in every [wsl2] section (WSL reads the last one it sees).
    const kv = KEY_VALUE.exec(line);
    const setting = kv ? want.get(kv[1]!.toLowerCase()) : undefined;
    if (!kv || !setting) continue;
    seen.add(kv[1]!.toLowerCase());
    if (kv[2]!.toLowerCase() !== setting[1].toLowerCase()) {
      lines[i] = `${setting[0]}=${setting[1]}`;
      changed = true;
    }
  }

  const missing = settings.filter(([k]) => !seen.has(k.toLowerCase())).map(([k, v]) => `${k}=${v}`);
  if (missing.length) {
    changed = true;
    if (insertAt < 0) {
      if (lines.length && lines[lines.length - 1]!.trim() !== "") lines.push("");
      lines.push("[wsl2]", ...missing);
    } else {
      lines.splice(insertAt, 0, ...missing);
    }
  }

  if (!changed) return { text: original, changed: false };
  return { text: bom + lines.join(eol) + eol, changed: true };
}
