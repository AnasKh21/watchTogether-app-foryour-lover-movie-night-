import { expect, test, type Page } from "@playwright/test";
import { names, openSeats, testHook } from "./seats.js";

const step = (p: Page) =>
  p.evaluate(() => document.querySelector<HTMLElement>("section[data-step].on")?.dataset.step ?? "?").catch(() => "navigating");

/** The night's state as the server has it, read on a short-lived socket of this seat (from any page). */
const nightState = (p: Page) =>
  p
    .evaluate(
      () =>
        new Promise<string>((resolve, reject) => {
          const ws = new WebSocket(`ws://${location.host}/ws`);
          const t = setTimeout(() => reject(new Error("no night snapshot")), 10_000);
          ws.onopen = () => ws.send(JSON.stringify({ type: "night-join" }));
          ws.onmessage = (e) => {
            const d = JSON.parse(String(e.data));
            if (d.type !== "night") return;
            clearTimeout(t);
            ws.close();
            resolve(d.night.state);
          };
        }),
    )
    .catch(() => "?");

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

/**
 * Swipe yes on two films, the same two on both seats: the first ready film in
 * the deck (it will be played) and the first other card. No to the rest seen.
 */
async function swipeTwo(p: Page): Promise<{ ready: string; other: string }> {
  let ready: string | null = null;
  let other: string | null = null;
  let last: string | null = null;
  const until = Date.now() + 40_000;
  while ((!ready || !other) && Date.now() < until) {
    const card = p.locator("#swipeCard:visible");
    const id = (await card.count()) ? await card.getAttribute("data-film") : null;
    if (!id || id === last) {
      await p.waitForTimeout(150);
      continue;
    }
    const title = (await p.locator("#cardTitle").textContent()) ?? "";
    let vote = "no";
    if (title.endsWith(" · ready") && !ready) [ready, vote] = [id, "yes"];
    else if (!other) [other, vote] = [id, "yes"];
    await p.click(`[data-vote="${vote}"]`);
    last = id;
  }
  if (!ready || !other) throw new Error("the deck needs a prepared film (and one more) for this test");
  return { ready, other };
}

const SHOTS = process.env.DUEL_SHOTS;
const shot = async (p: Page, name: string) => {
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
};

test("a mind duel picks the film: different nominees → Codebreaker on both → the winner's film on both tickets → playing", async ({ browser }) => {
  const { me, her, logs } = await openSeats(browser, "/night.html");
  for (const p of [me, her]) await p.setViewportSize({ width: 390, height: 844 });
  const who = names();
  // tonight's duel is Codebreaker (e2e hook), so I can crack her code with a peek
  await testHook(me, { type: "games-test", action: "duel-game", game: "codebreaker" });

  // a new evening, from idle (run alone) or from the screening the test above left
  await expect.poll(() => step(me), { timeout: 20_000 }).toMatch(/^(idle|screening)$/);
  await me.click((await step(me)) === "idle" ? "#letsWatch" : 'section[data-step="screening"] [data-new-evening]');
  for (const p of [me, her]) await expect.poll(() => step(p), { timeout: 20_000 }).toBe("choosing");

  // both like the same two films, then I stop the vote: two matches
  const mine = await swipeTwo(me);
  const hers = await swipeTwo(her);
  expect(hers).toEqual(mine);
  await me.click("#doneBtn");
  for (const p of [me, her]) await expect.poll(() => step(p), { timeout: 20_000 }).toBe("nominating");
  const films = ((await me.evaluate(() => fetch("/api/films").then((r) => r.json()))) as { films: { id: string; name: string }[] }).films;
  const title = (id: string) => films.find((f) => f.id === id)!.name;
  const myFilm = title(mine.ready);
  const herFilm = title(mine.other);

  // each nominates a different one: I take the prepared film, she the other → the duel
  await me.click(`#pool [data-film-id="${mine.ready}"]`);
  await her.click(`#pool [data-film-id="${mine.other}"]`);
  for (const p of [me, her]) {
    await expect.poll(() => step(p), { timeout: 20_000 }).toBe("duel");
    await expect(p.locator("#duelTitle")).toHaveText("Mind duel: Codebreaker decides tonight's film");
    await expect(p.locator("#quickdraw")).toBeHidden();
    await expect(p.locator("#tug")).toBeHidden();
  }
  for (const p of [me, her]) {
    await p.locator("#openDuel").click({ timeout: 2000 }).catch(() => {}); // or it goes there by itself
    await expect(p).toHaveURL(/\/games$/, { timeout: 15_000 });
  }

  // the games page in duel mode: both films at stake, each by its person
  for (const p of [me, her]) {
    const stake = p.locator("#stake");
    await expect(stake).toBeVisible({ timeout: 15_000 });
    await expect(stake).toHaveAttribute("aria-label", `Tonight's film: ${herFilm} or ${myFilm}`);
    await expect(p.locator('.g-stake-film[data-role="partner"] .g-stake-title')).toHaveText(herFilm);
    await expect(p.locator('.g-stake-film[data-role="owner"] .g-stake-title')).toHaveText(myFilm);
    await expect(p.locator(".g-stake-film .oc-avatar")).toHaveCount(2);
    await expect(p.locator('[data-screen="ready"]')).toBeVisible({ timeout: 15_000 });
    await expect(p.locator("#readyTitle")).toHaveText("Codebreaker");
  }
  await shot(her, "1-duel-header-ready");
  await me.click("#readyBtn");
  await her.click("#readyBtn");
  for (const p of [me, her]) await expect(p.locator('[data-screen="play"]')).toBeVisible({ timeout: 15_000 });
  // the way out is back to the evening (the game waits), never "Leave the game"
  await expect(me.locator('[data-screen="play"] [data-leave]')).toHaveText("Back to the evening");

  for (const [p, code] of [[me, [0, 1, 2, 3]], [her, [5, 5, 4, 1]]] as const) {
    for (const c of code) await p.click(`[data-symbol="${c}"]`);
    await p.click("#setCodeBtn");
  }
  await expect(me.locator("#guessBtn")).toBeVisible({ timeout: 10_000 });
  await shot(me, "2-duel-playing");
  const { opponentCode } = await testHook(me, { type: "games-test", action: "peek" });
  for (const c of opponentCode!) await me.click(`[data-symbol="${c}"]`);
  await me.click("#guessBtn");

  // the result: whose film it is, on both; no rematch, the way on is the ticket
  for (const p of [me, her]) {
    await expect(p.locator('[data-screen="over"]')).toBeVisible({ timeout: 15_000 });
    await expect(p.locator("#winnerLine")).toHaveText(`${who.me} picks tonight's film: ${myFilm}`);
    await expect(p.locator("#winnerLine")).toBeVisible();
    await expect(p.locator("#rematchBtn")).toBeHidden();
    await expect(p.locator("#homeBtn")).toBeHidden();
    await expect(p.locator("#ticketsBtn")).toHaveText("Get your tickets");
  }
  await expect(me.locator("#winnerTitle")).toHaveText("You win");
  await expect(her.locator("#winnerTitle")).toHaveText(`${who.me} wins`);
  await expect(me.locator('.g-stake-film[data-role="owner"]')).toHaveClass(/is-picked/);
  await shot(her, "3-duel-result");

  // she goes first: alone on the evening page, the ticket waits for me
  await her.click("#ticketsBtn");
  await expect(her).toHaveURL(/night\.html/);
  await expect.poll(() => step(her), { timeout: 20_000 }).toBe("ticket");
  await expect(her.locator("#ticketTitle")).toContainText(myFilm);
  await expect(her.locator("#choiceLine")).toContainText(`${who.me} won Codebreaker. ${who.me} picks the film!`);
  await shot(her, "4-ticket");
  // I arrive: the film is prepared, so the curtain rises at once, on my film
  await me.click("#ticketsBtn");
  await expect(me).toHaveURL(/night\.html/);
  await expect(me.locator("section[data-step].on")).toContainText(myFilm, { timeout: 20_000 });

  const curtainAt = Date.now();

  await expect(me).toHaveURL(/sync\.html/, { timeout: 60_000 });
  await expect(her).toHaveURL(/sync\.html/, { timeout: 60_000 });
  // the curtain is down and the film handed to the room (an earlier test may have left another film playing)
  await expect.poll(() => nightState(me), { timeout: 30_000 }).toBe("screening");
  for (const by of [who.me, who.her]) {
    await expect
      .poll(() => logs().some((e) => e.check === "film" && e.event === "loaded" && e.by === by && e.data?.filmId === mine.ready && (e.at ?? 0) >= curtainAt), {
        timeout: 45_000,
        message: `${by}'s screen loads the winner's film`,
      })
      .toBe(true);
  }
  await expect(me.locator("#state")).toHaveText("Playing together", { timeout: 45_000 });
  await expect(her.locator("#state")).toHaveText("Playing together", { timeout: 45_000 });
  expect(logs().some((e) => e.check === "night" && e.event === "state" && e.data?.state === "duel")).toBe(true);
});

test("the evening page and its Play a game button are reachable from the other pages", async ({ browser }) => {
  const { me } = await openSeats(browser, "/sync.html");
  // a curtain still rising from an earlier test would rightly send the evening page on to the screen
  await expect.poll(() => nightState(me), { timeout: 30_000 }).not.toBe("curtain");
  await me.click('a[href="/night.html"]');
  await expect(me).toHaveURL(/night\.html/);
  await expect(me.locator("[data-play]:visible").first()).toBeVisible();
  await me.goto("/settings");
  await expect(me.locator('a[href="/night.html"]')).toBeVisible();
  await me.goto("/");
  await expect(me.locator('a[href="/night.html"]')).toBeVisible();
});
