// Helpers: open both seats (you + her) as two separate browsers.
import { test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { STATE } from "./global-setup.js";

export interface Seats { me: Page; her: Page; logs: () => { at?: number; by?: string; check: string; event: string; data?: any }[] }

// Every browser window a test opens, so it is closed when the test ends.
// Left open, earlier tests' pages kept acking, reloading and pausing later tests.
const opened: BrowserContext[] = [];
test.afterEach(async () => {
  await Promise.all(opened.splice(0).map((c) => c.close().catch(() => {})));
});

export async function openSeats(browser: Browser, page: string): Promise<Seats> {
  // Also here: a helper's afterEach may only be registered for the first spec file loaded.
  await Promise.all(opened.splice(0).map((c) => c.close().catch(() => {})));
  const { dataDir } = JSON.parse(readFileSync(STATE, "utf8")) as { dataDir: string };
  const people = JSON.parse(readFileSync(path.join(dataDir, "identity.json"), "utf8")).people as { role: string; token: string }[];
  const owner = people.find((p) => p.role === "owner");
  const partner = people.find((p) => p.role === "partner");
  if (!owner || !partner) throw new Error("Both tickets are needed: add her name in Settings → Invite setup.");
  const open = async (token: string) => {
    const ctx = await browser.newContext({ permissions: ["camera", "microphone"] });
    opened.push(ctx);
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

/** The two people's names (from the e2e server's copy of identity.json). */
export function names(): { me: string; her: string } {
  const { dataDir } = JSON.parse(readFileSync(STATE, "utf8")) as { dataDir: string };
  const people = JSON.parse(readFileSync(path.join(dataDir, "identity.json"), "utf8")).people as { role: string; name: string }[];
  return { me: people.find((p) => p.role === "owner")?.name ?? "", her: people.find((p) => p.role === "partner")?.name ?? "" };
}

/** A message on a second socket of this person, for the e2e-only hooks (OUR_CINEMA_E2E=1). */
export function testHook(p: Page, msg: unknown): Promise<{ opponentCode: number[] | null }> {
  return p.evaluate(
    (m) =>
      new Promise((resolve, reject) => {
        const ws = new WebSocket(`ws://${location.host}/ws`);
        const t = setTimeout(() => reject(new Error("no test reply")), 10_000);
        ws.onopen = () => ws.send(JSON.stringify(m));
        ws.onmessage = (e) => {
          const d = JSON.parse(String(e.data));
          if (d.type === "games-test-reply") {
            clearTimeout(t);
            ws.close();
            resolve(d);
          } else if (d.type === "rejected") {
            clearTimeout(t);
            reject(new Error(d.detail));
          }
        };
      }),
    msg,
  ) as Promise<{ opponentCode: number[] | null }>;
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
