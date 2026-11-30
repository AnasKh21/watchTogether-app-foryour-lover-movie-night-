import { expect, test, type Page } from "@playwright/test";
import { openSeats } from "./seats.js";

const step = (p: Page) => p.evaluate(() => document.querySelector<HTMLElement>("section[data-step].on")?.dataset.step ?? "?");

test("the whole evening: invite → choosing → swipe yes → curtain → playing on both", async ({ browser }) => {
  const { me, her, logs } = await openSeats(browser, "/night.html");
  await expect(me.locator("#letsWatch")).toBeVisible();
  await expect(me.locator("#letsWatch")).toContainText("Invite");
  await me.click("#letsWatch");
  await expect.poll(() => step(me), { timeout: 20_000 }).toBe("choosing");
  await expect.poll(() => step(her), { timeout: 20_000 }).toBe("choosing");

  for (const p of [me, her]) {
    for (let i = 0; i < 25 && (await step(p)) === "choosing"; i++) {
      const yes = p.locator('[data-vote="yes"]:visible');
      if ((await yes.count()) === 0) break;
      await yes.first().click();
      await p.waitForTimeout(200);
    }
  }
  await expect(me).toHaveURL(/sync\.html/, { timeout: 60_000 });
  await expect(her).toHaveURL(/sync\.html/, { timeout: 60_000 });
  await expect(me.locator("#state")).toHaveText("Playing together", { timeout: 45_000 });
  await expect(her.locator("#state")).toHaveText("Playing together", { timeout: 45_000 });
  expect(logs().some((e) => e.check === "night")).toBe(true);
});
