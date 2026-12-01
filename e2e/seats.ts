// Helpers: open both seats (you + her) as two separate browsers.
import type { Browser, Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { STATE } from "./global-setup.js";

export interface Seats { me: Page; her: Page; logs: () => { by?: string; check: string; event: string; data?: any }[] }

export async function openSeats(browser: Browser, page: string): Promise<Seats> {
  const { dataDir } = JSON.parse(readFileSync(STATE, "utf8")) as { dataDir: string };
  const people = JSON.parse(readFileSync(path.join(dataDir, "identity.json"), "utf8")).people as { role: string; token: string }[];
  const owner = people.find((p) => p.role === "owner");
  const partner = people.find((p) => p.role === "partner");
  if (!owner || !partner) throw new Error("Both tickets are needed: add her name in Settings → Invite setup.");
  const open = async (token: string) => {
    const ctx = await browser.newContext({ permissions: ["camera", "microphone"] });
    const p = await ctx.newPage();
    await p.goto(`/join/${token}?next=${page}`);
    await p.goto(page);
    // A tap unlocks sound; click a corner so it never hits a real button (e.g. Invite).
    await p.mouse.click(2, 2);
    return p;
  };
  const me = await open(owner.token);
  const her = await open(partner.token);
  const logs = () => {
    const f = path.join(dataDir, "spike-log.jsonl");
    try { return readFileSync(f, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; }
  };
  return { me, her, logs };
}

/**
 * A film served locally by the laptop (prepared in the library), so tests
 * don't depend on internet speed. Falls back to Apple's online sample only
 * when no film is prepared yet.
 */
export async function localFilm(page: Page): Promise<string> {
  await page.waitForFunction(() => document.querySelectorAll("#source option").length > 1, null, { timeout: 15_000 }).catch(() => {});
  const ready = await page.$$eval("#source option[data-lib]", (os) =>
    os.filter((o) => o.textContent?.includes("ready")).map((o) => (o as HTMLOptionElement).value),
  );
  return ready[0] ?? "apple";
}
