import { expect, test } from "@playwright/test";
import { names, openSeats } from "./seats.js";

test("Home: the sky, her presence, and every button goes where it says", async ({ browser }) => {
  const { me, her } = await openSeats(browser, "/");
  const who = names();
  await expect(me.locator("h1")).toContainText("Cinema");
  // she has Home open too: present, with her colour
  await expect(me.locator("#presenceText")).toHaveText(`${who.her} is here`, { timeout: 15_000 });
  await expect(me.locator("#presenceDot")).toHaveAttribute("data-role", "partner");
  await expect(me.locator("#partnerSeat .oc-avatar")).toBeVisible();
  await expect(me.locator(".oc-sky .oc-cloud").first()).toBeAttached();

  // she leaves: "isn't here yet"
  await her.context().close();
  await expect(me.locator("#presenceText")).toHaveText(`${who.her} isn't here yet`, { timeout: 15_000 });

  await expect(me.locator("#letsWatch")).toHaveAttribute("href", "/night.html");
  await me.click("#playGame");
  await expect(me).toHaveURL(/\/games$/);
  await expect(me.locator('[data-game="lastcloud"]')).toBeVisible();
  await me.click("#homeLink");
  await expect(me).toHaveURL(/\/$/);
  await me.click("#bench");
  await expect(me).toHaveURL(/\/bench$/);
  await expect(me.locator('a[href="/night.html"]')).toBeVisible();
  await me.goto("/");
  await me.click("#letsWatch");
  await expect(me).toHaveURL(/night\.html/);
});
