import { expect, test, type Page } from "@playwright/test";
import { solve } from "../server/games/twentyfour.js";
import { names, openSeats } from "./seats.js";

// The games session is one per server: every test starts from the chooser
// (leaving whatever an earlier test left behind) and leaves at the end.
async function toChooser(p: Page) {
  for (let i = 0; i < 4; i++) {
    if (await p.locator('[data-screen="choose"]').isVisible()) return;
    const home = p.locator("#homeBtn:visible");
    if (await home.count()) {
      await home.click();
      await p.waitForURL(/\/$/);
      await p.goto("/games");
    } else if (await p.locator("[data-leave]:visible").count()) {
      await p.locator("[data-leave]:visible").first().click();
    }
    await p.waitForTimeout(400);
  }
  await expect(p.locator('[data-screen="choose"]')).toBeVisible();
}

/** Both on /games, `game` picked by me, she says ready, the countdown runs out. */
async function start(game: "codebreaker" | "twentyfour" | "lastcloud", before?: (me: Page) => Promise<unknown>) {
  return async ({ browser }: { browser: import("@playwright/test").Browser }) => {
    const seats = await openSeats(browser, "/games");
    await expect(seats.me.locator("#presenceText")).toContainText("is here", { timeout: 15_000 });
    await toChooser(seats.me);
    await toChooser(seats.her);
    if (before) await before(seats.me);
    await seats.me.click(`[data-game="${game}"]`);
    await expect(seats.her.locator('[data-screen="ready"]')).toBeVisible({ timeout: 15_000 });
    // both see each other's ready state: I picked the game, so I'm ready
    await expect(seats.her.locator(".g-ready-seat.is-ready")).toHaveCount(1);
    await seats.her.click("#readyBtn");
    for (const p of [seats.me, seats.her]) await expect(p.locator('[data-screen="play"]')).toBeVisible({ timeout: 15_000 });
    return seats;
  };
}

/** A message on a second socket of this person, for the e2e-only hooks (OUR_CINEMA_E2E=1). */
function testHook(p: Page, msg: unknown): Promise<{ opponentCode: number[] | null }> {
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

test("Last cloud: a whole game between the two seats, to a winner on both", async ({ browser }) => {
  const { me, her } = await (await start("lastcloud"))({ browser });
  const who = names();
  // whoever's turn it is takes the whole first row with clouds left: 4 moves, the 4th takes the last cloud
  for (let moves = 0; moves < 4; moves++) {
    let mover: Page | null = null;
    await expect
      .poll(async () => {
        for (const p of [me, her]) if ((await p.locator("#turn").textContent()) === "Your turn") mover = p;
        return mover !== null;
      }, { timeout: 15_000 })
      .toBe(true);
    const p = mover as unknown as Page;
    await p.locator(".lc-row:has([data-cloud])").first().locator('[data-cloud="0"]').click();
    await expect(p.locator("#takeBtn")).toContainText("Take");
    await p.click("#takeBtn");
    await expect(p.locator("#turn")).not.toHaveText("Your turn", { timeout: 10_000 });
  }
  // I opened, so she moved first; she took rows 1 and 3, I took 2 and the last one
  await expect(me.locator("#winnerTitle")).toHaveText(`${who.her} wins`, { timeout: 15_000 });
  await expect(her.locator("#winnerTitle")).toHaveText("You win", { timeout: 15_000 });
  await expect(me.locator("#resultDetail")).toHaveText("You took the last cloud.");
  await expect(her.locator("#winnerSeat .oc-avatar")).toBeVisible();
  // rematch needs both: she asks, I see it
  await her.click("#rematchBtn");
  await expect(me.locator("#rematchNote")).toHaveText(`${who.her} wants to play again.`);
  await me.click("#homeBtn");
  await expect(her.locator('[data-screen="left"]')).toBeVisible();
  await expect(her.locator("#leftTitle")).toHaveText(`${who.me} left the game`);
  await her.click('[data-screen="left"] [data-leave]');
  await expect(her.locator('[data-screen="choose"]')).toBeVisible();
});

test("Codebreaker: both set codes, I crack hers with a known guess and win", async ({ browser }) => {
  const { me, her } = await (await start("codebreaker"))({ browser });
  const who = names();
  for (const [p, code] of [[me, [0, 1, 2, 3]], [her, [5, 5, 4, 1]]] as const) {
    for (const c of code) await p.click(`[data-symbol="${c}"]`);
    await p.click("#setCodeBtn");
  }
  await expect(me.locator("#guessBtn")).toBeVisible({ timeout: 10_000 });
  // her code reaches me only through the e2e hook, never in my games-state
  const { opponentCode } = await testHook(me, { type: "games-test", action: "peek" });
  expect(opponentCode).toEqual([5, 5, 4, 1]);
  await expect(me.locator("#theirCode")).toHaveAttribute("aria-label", `${who.her}'s code, hidden`);
  for (const c of opponentCode!) await me.click(`[data-symbol="${c}"]`);
  await me.click("#guessBtn");
  await expect(me.locator("#winnerTitle")).toHaveText("You win", { timeout: 15_000 });
  await expect(her.locator("#winnerTitle")).toHaveText(`${who.me} wins`, { timeout: 15_000 });
  await expect(me.locator("#resultDetail")).toHaveText("Cracked the code in 1 guess.");
  await me.click("#homeBtn");
  await her.click('[data-screen="left"] [data-leave]');
});

test("Twenty-four: a right answer for a seeded deal takes the round", async ({ browser }) => {
  const seed = async (me: Page) => testHook(me, { type: "games-test", action: "seed", seed: 42 });
  const { me, her } = await (await start("twentyfour", seed))({ browser });
  const numbers = await me.$$eval("[data-tile]", (ts) => ts.map((t) => Number((t as HTMLElement).dataset.value)));
  expect(numbers).toHaveLength(4);
  expect(await her.$$eval("[data-tile]", (ts) => ts.map((t) => Number((t as HTMLElement).dataset.value)))).toEqual(numbers);
  const answer = solve(numbers);
  expect(answer, `a solution for ${numbers}`).toBeTruthy();

  // a wrong answer first: refused with a quiet message, no point
  await me.click('[data-tile="0"]');
  for (const i of [1, 2, 3]) {
    await me.click('[data-op="+"]');
    await me.click(`[data-tile="${i}"]`);
  }
  if (numbers.reduce((a, b) => a + b, 0) !== 24) {
    await me.click("#submitBtn");
    await expect(me.locator("#note")).toContainText("not 24");
  }
  await me.click('[data-op="clear"]');

  // tap the solution in: tiles by value, keys by operation
  const used = new Set<number>();
  const OPS: Record<string, string> = { "+": "+", "−": "-", "×": "*", "÷": "/", "(": "(", ")": ")" };
  for (const tok of answer!.match(/\d+|[+−×÷()]/g)!) {
    if (/\d/.test(tok)) {
      const i = numbers.findIndex((n, k) => n === Number(tok) && !used.has(k));
      used.add(i);
      await me.click(`[data-tile="${i}"]`);
    } else {
      await me.click(`[data-op="${OPS[tok]}"]`);
    }
  }
  await expect(me.locator("#expr")).toHaveText(answer!);
  await me.click("#submitBtn");
  await expect(me.locator('[data-score="' + (await myId(me)) + '"]')).toHaveText("1 point", { timeout: 10_000 });
  await expect(her.locator("#lastRound")).toContainText("took round 1");
  await expect(me.locator("#lastRound")).toContainText(answer!);
  await me.click('[data-screen="play"] [data-leave]');
  await her.click('[data-screen="left"] [data-leave]');
});

/** My person id: the first player in the strip is always me. */
async function myId(p: Page) {
  return (await p.locator(".g-player").first().getAttribute("data-person")) ?? "";
}
