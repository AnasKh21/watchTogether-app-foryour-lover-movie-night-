import { expect, test } from "@playwright/test";
import { localFilm, openSeats } from "./seats.js";

const state = (p: import("@playwright/test").Page) => p.locator("#state");

async function bothPlaying(browser: import("@playwright/test").Browser) {
  const seats = await openSeats(browser, "/sync.html");
  await seats.me.selectOption("#source", await localFilm(seats.me));
  await seats.me.click("#start");
  await expect(state(seats.me)).toHaveText("Playing together", { timeout: 30_000 });
  await expect(state(seats.her)).toHaveText("Playing together", { timeout: 30_000 });
  return seats;
}

test("Resync puts both screens back together while playing", async ({ browser }) => {
  const { me, her } = await bothPlaying(browser);
  await her.click("#resyncBtn");
  await expect(state(me)).toHaveText("Playing together", { timeout: 30_000 });
  await expect(state(her)).toHaveText("Playing together", { timeout: 30_000 });
});

test("Leave pauses for both; coming back and both ready resumes at the same spot", async ({ browser }) => {
  const { me, her } = await bothPlaying(browser);
  await me.waitForTimeout(3000);
  await her.click("#leaveBtn");
  await expect(state(me)).toContainText("left");
  const pausedAt = await me.evaluate(() => (document.getElementById("film") as HTMLVideoElement).currentTime);
  expect(pausedAt).toBeGreaterThan(1);

  await me.click("#readyBtn"); // alone: must not resume
  await me.waitForTimeout(1500);
  await expect(state(me)).toContainText("left");

  await her.click("#leaveBtn"); // come back
  await her.click("#readyBtn"); // my earlier "ready" still counts: this resumes
  await expect(state(me)).toHaveText("Playing together", { timeout: 30_000 });
  await expect(state(her)).toHaveText("Playing together", { timeout: 30_000 });
  const resumedAt = await me.evaluate(() => (document.getElementById("film") as HTMLVideoElement).currentTime);
  expect(resumedAt).toBeGreaterThanOrEqual(pausedAt - 1);
});

test("Restart cinema: both screens reload by themselves and resume where the film was", async ({ browser }) => {
  const { me, her } = await bothPlaying(browser);
  await me.waitForTimeout(4000);
  await expect(me.locator("#restartBtn")).toBeVisible(); // owner only
  await expect(her.locator("#restartBtn")).toBeHidden();
  await me.click("#restartBtn");
  await expect(state(me)).toContainText("restarted", { timeout: 45_000 });
  await expect(state(her)).toContainText("restarted", { timeout: 45_000 });
  await me.click("#readyBtn");
  await her.click("#readyBtn");
  await expect(state(me)).toHaveText("Playing together", { timeout: 30_000 });
  const at = await me.evaluate(() => (document.getElementById("film") as HTMLVideoElement).currentTime);
  expect(at).toBeGreaterThan(2); // not from the beginning
});
