import { expect, test, type Page } from "@playwright/test";
import { openSeats } from "./seats.js";

const step = (p: Page) =>
  p.evaluate(() => document.querySelector<HTMLElement>("section[data-step].on")?.dataset.step ?? "?").catch(() => "navigating");

// First: the evening test below ends in a screening, which sends the night page to /sync.html.
test("practice duel: Play a game → a round on both → Stop goes back to idle", async ({ browser }) => {
  const { me, her, logs } = await openSeats(browser, "/night.html");
  const play = me.locator('section[data-step="idle"] [data-play]');
  await expect(play).toBeVisible();
  await expect(play).toBeEnabled({ timeout: 20_000 }); // she is on the page too
  await play.click();
  for (const p of [me, her]) {
    await expect.poll(() => step(p), { timeout: 20_000 }).toBe("duel");
    await expect(p.locator("#duelTitle")).toContainText("Practice round");
    await expect(p.locator("#quickdraw:visible, #tug:visible")).toBeVisible();
  }
  await her.click("#leave"); // "Stop"
  await expect.poll(() => step(me), { timeout: 20_000 }).toBe("idle");
  await expect.poll(() => step(her), { timeout: 20_000 }).toBe("idle");
  expect(logs().some((e) => e.check === "night" && e.data?.practice === true)).toBe(true);
  await me.context().close();
  await her.context().close();
});

test("the whole evening: invite → choosing → swipe yes → curtain → playing on both", async ({ browser }) => {
  const { me, her, logs } = await openSeats(browser, "/night.html");
  await expect(me.locator("#letsWatch")).toBeVisible();
  await expect(me.locator("#letsWatch")).toContainText("Invite");
  await me.click("#letsWatch");
  await expect.poll(() => step(me), { timeout: 20_000 }).toBe("choosing");
  await expect.poll(() => step(her), { timeout: 20_000 }).toBe("choosing");

  // Vote yes on every card. Cards can render late on a busy machine: wait for
  // them (up to 20 s) instead of giving up, which left the night stuck in
  // "choosing" and broke the next test too.
  for (const p of [me, her]) {
    const until = Date.now() + 20_000;
    for (let votes = 0; votes < 25 && Date.now() < until && (await step(p)) === "choosing"; ) {
      const yes = p.locator('[data-vote="yes"]:visible');
      if ((await yes.count()) === 0) { await p.waitForTimeout(250); continue; }
      await yes.first().click().catch(() => {});
      votes++;
      await p.waitForTimeout(200);
    }
  }
  // Say where it is stuck if it never leaves the vote.
  await expect.poll(() => step(me), { timeout: 30_000, message: "the night should move past choosing" }).not.toBe("choosing");
  // With several films in the library, "yes" on every card gives several matches:
  // both seats nominate the same film, a prepared one when there is one, so the
  // test does not depend on how many films the owner's library holds.
  if ((await step(me)) === "nominating") {
    const pool = await me.$$eval("#pool [data-film-id]", (bs) => bs.map((b) => (b as HTMLElement).dataset.filmId ?? ""));
    const films = (await me.evaluate(() => fetch("/api/films").then((r) => r.json()))) as unknown;
    const list = (Array.isArray(films) ? films : ((films as { films?: unknown[] }).films ?? [])) as { id: string; prepState?: string }[];
    const pick = pool.find((id) => list.some((f) => f.id === id && f.prepState === "ready")) ?? pool[0];
    expect(pick, "a film to nominate").toBeTruthy();
    for (const p of [me, her]) {
      await expect.poll(() => step(p), { timeout: 20_000 }).toBe("nominating");
      await p.click(`#pool [data-film-id="${pick}"]`);
    }
  }
  await expect(me).toHaveURL(/sync\.html/, { timeout: 60_000 });
  await expect(her).toHaveURL(/sync\.html/, { timeout: 60_000 });
  await expect(me.locator("#state")).toHaveText("Playing together", { timeout: 45_000 });
  await expect(her.locator("#state")).toHaveText("Playing together", { timeout: 45_000 });
  expect(logs().some((e) => e.check === "night")).toBe(true);
});

test("the evening page and its Play a game button are reachable from the other pages", async ({ browser }) => {
  const { me } = await openSeats(browser, "/sync.html");
  await me.click('a[href="/night.html"]');
  await expect(me).toHaveURL(/night\.html/);
  await expect(me.locator("[data-play]:visible").first()).toBeVisible();
  await me.goto("/settings");
  await expect(me.locator('a[href="/night.html"]')).toBeVisible();
  await me.goto("/");
  await expect(me.locator('a[href="/night.html"]')).toBeVisible();
});
