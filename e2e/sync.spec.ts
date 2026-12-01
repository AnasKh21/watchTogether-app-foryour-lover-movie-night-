import { expect, test } from "@playwright/test";
import { localFilm, openSeats } from "./seats.js";

const state = (p: import("@playwright/test").Page) => p.locator("#state");

test("start, pause with a reason, both ready, resume: always together", async ({ browser }) => {
  const { me, her } = await openSeats(browser, "/sync.html");
  await me.selectOption("#source", await localFilm(me));
  await me.click("#start");
  await expect(state(me)).toHaveText("Playing together", { timeout: 30_000 });
  await expect(state(her)).toHaveText("Playing together", { timeout: 30_000 });

  await her.fill("#reason", "snack");
  await her.click("#pauseBtn");
  await expect(state(me)).toContainText("Paused by");
  await expect(state(me)).toContainText("snack");
  await expect(state(her)).toContainText("Paused by you");

  await me.click("#readyBtn");
  await her.click("#readyBtn");
  await expect(state(me)).toHaveText("Playing together", { timeout: 30_000 });
  await expect(state(her)).toHaveText("Playing together", { timeout: 30_000 });
});

test("switching to another film keeps both screens together", async ({ browser }) => {
  const { me, her } = await openSeats(browser, "/sync.html");
  await me.selectOption("#source", "apple");
  await me.click("#start");
  await expect(state(her)).toHaveText("Playing together", { timeout: 30_000 });

  const ready = await me.$$eval("#source option[data-lib]", (os) => os.filter((o) => o.textContent?.includes("ready")).map((o) => (o as HTMLOptionElement).value));
  test.skip(ready.length === 0, "no prepared film in the library yet");
  await me.selectOption("#source", ready[0]!);
  await me.click("#start");
  await expect(state(me)).toHaveText("Playing together", { timeout: 30_000 });
  await expect(state(her)).toHaveText("Playing together", { timeout: 30_000 });
  for (const p of [me, her]) expect(await p.evaluate(() => (document.getElementById("film") as HTMLVideoElement).error?.code ?? 0)).toBe(0);
});

test("the mute button keeps my mic off during a pause and shows it to her", async ({ browser }) => {
  const { me, her } = await openSeats(browser, "/sync.html");
  await me.selectOption("#source", await localFilm(me));
  await me.click("#start");
  await expect(state(me)).toHaveText("Playing together", { timeout: 30_000 });
  await me.click("#muteBtn");
  await expect(me.locator("#muteBtn")).toHaveText(/Muted/);
  await her.click("#pauseBtn");
  await expect(her.locator("#people")).toContainText(/mic muted \(muted\)/);
  await expect(me.locator("#people")).toContainText(/You: .*mic muted \(muted\)/);
});
