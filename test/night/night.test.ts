import { beforeEach, describe, expect, it } from "vitest";
import type { NightFilm, NightServerMessage, NightSnapshot, SwipeVote } from "../../shared/night-protocol.js";
import {
  ABANDON_AFTER_MS,
  CALL_RENOTIFY_MS,
  CURTAIN_MS,
  DECK_SIZE,
  DUEL_FORFEIT_MS,
  DUEL_WINS_NEEDED,
  EARLY_REPORT_SLACK_MS,
  MIN_REACTION_MS,
  PRACTICE_RESULT_MS,
  QUICKDRAW_ANSWER_MS,
  QUICKDRAW_MAX_DELAY_MS,
  QUICKDRAW_MIN_DELAY_MS,
  ROUND_LEAD_MS,
  TUG_COUNTDOWN_MS,
  TUG_DURATION_MS,
  TUG_FINAL_GRACE_MS,
  TUG_MAX_TAPS_PER_S,
  TUG_SLACK_TAPS,
  createNight,
  type MindDuelResult,
  type MindDuelStart,
  type Night,
  type Notification,
  type PrepStatus,
} from "../../server/night/night.js";

const ME = "me";
const HER = "her";

let now: number;
let outbox: Record<string, NightServerMessage[]>;
let notified: { to: string; n: Notification }[];
let prepared: string[];
let screened: string[];
let catalogue: NightFilm[] | Error;
let prep: Map<string, PrepStatus>;
let randoms: number[];
let people: { id: string; name: string }[];
let night: Night;
let mindStarts: MindDuelStart[];
let mindCancels: string[];
/** someone has the games page open */
let gamesHere: boolean;

const flush = () => new Promise((r) => setTimeout(r, 0));
const film = (n: number, prepState: NightFilm["prepState"] = "none"): NightFilm => ({
  id: `f${String(n).padStart(2, "0")}`,
  name: `Film ${n}`,
  year: 2000 + n,
  posterUrl: `/api/films/f${n}/poster`,
  prepState,
});

function snaps(id: string): NightSnapshot[] {
  return outbox[id]!.flatMap((m) => (m.type === "night" ? [m.night] : []));
}
const lastSnap = (id: string) => snaps(id).at(-1)!;
const ropes = (id: string) => outbox[id]!.filter((m) => m.type === "night-rope");
const snap = (id: string) => night.snapshot(id);
const state = () => night.state();

const join = (id: string, conn = `c-${id}`) => night.handle(id, conn, { type: "night-join" });
const leavePage = (id: string, conn = `c-${id}`) => night.disconnect(id, conn);
const call = (id: string) => night.handle(id, `c-${id}`, { type: "night-call" });
const leave = (id: string) => night.handle(id, `c-${id}`, { type: "night-leave" });
const vote = (id: string, filmId: string, v: SwipeVote) => night.handle(id, `c-${id}`, { type: "night-vote", filmId, vote: v });
const done = (id: string) => night.handle(id, `c-${id}`, { type: "night-done" });
const practice = (id: string) => night.handle(id, `c-${id}`, { type: "night-practice" });
const stopPractice = (id: string) => night.handle(id, `c-${id}`, { type: "night-practice-stop" });
const nominate = (id: string, filmId: string) => night.handle(id, `c-${id}`, { type: "night-nominate", filmId });
const react = (id: string, reactionMs: number, seq = round().seq) => night.handle(id, `c-${id}`, { type: "night-draw", seq, reactionMs });
const falseStart = (id: string, seq = round().seq) => night.handle(id, `c-${id}`, { type: "night-draw", seq, falseStart: true });
const tap = (id: string, count: number, final = false, seq = round().seq) =>
  night.handle(id, `c-${id}`, { type: "night-taps", seq, count, final });
const advance = (ms: number) => {
  now += ms;
  night.tick();
};
const deckIds = () => snap(ME).deck!.map((f) => f.id);
const round = () => snap(ME).duel!.round!;

/** Both on the page, deck dealt. */
async function toChoosing() {
  join(ME);
  join(HER);
  call(ME);
  await flush();
  expect(state()).toBe("choosing");
}

/** Everyone swipes every card with `pick(person, filmId)`. */
function swipeAll(pick: (who: string, filmId: string) => SwipeVote) {
  const ids = deckIds();
  for (const id of ids) vote(ME, id, pick(ME, id));
  for (const id of ids) vote(HER, id, pick(HER, id));
}

/** Nominating from the whole deck (0 matches). */
async function toNominating() {
  await toChoosing();
  swipeAll(() => "no");
  expect(state()).toBe("nominating");
}

/** The film night's duel: ME nominated deck[0], HER deck[1]; a mind game decides. */
async function toDuel() {
  await toNominating();
  const [a, b] = deckIds() as [string, string];
  nominate(ME, a);
  nominate(HER, b);
  expect(state()).toBe("duel");
  return { mine: a, hers: b, duelId: mindStarts.at(-1)!.id };
}

/** The games session's verdict on the current mind duel. */
const mindWin = (winner: string, extra: Partial<MindDuelResult> = {}) => {
  const d = mindStarts.at(-1)!;
  night.mindFinished({ duel: d.id, game: d.game, winner, forfeit: false, ...extra });
};

/** A practice duel (the reflex games) from idle, both here; the first game is forced. */
function toReflexDuel(game: "quickdraw" | "tug" = "quickdraw") {
  join(ME);
  join(HER);
  randoms = [game === "quickdraw" ? 0.1 : 0.9, 0.5];
  practice(ME);
  expect(state()).toBe("duel");
  expect(snap(ME).practice).toBe(true);
}

/** Play a quickdraw round to the flash and give ME (or HER) the win. */
function winQuickdraw(winner: string, nextGame: "quickdraw" | "tug" = "quickdraw") {
  const r = round();
  expect(r.game).toBe("quickdraw");
  now = r.flashAt!;
  randoms = [nextGame === "quickdraw" ? 0.1 : 0.9, 0.5];
  react(winner, 200);
  react(winner === ME ? HER : ME, 300);
}

beforeEach(() => {
  now = 1_000_000;
  outbox = { [ME]: [], [HER]: [] };
  notified = [];
  prepared = [];
  screened = [];
  catalogue = Array.from({ length: 25 }, (_, i) => film(i + 1, i < 5 ? "ready" : "none"));
  prep = new Map();
  randoms = [];
  mindStarts = [];
  mindCancels = [];
  gamesHere = false;
  people = [
    { id: ME, name: "Anas" },
    { id: HER, name: "Lina" },
  ];
  let n = 0;
  night = createNight({
    now: () => now,
    random: () => randoms.shift() ?? 0,
    people: () => people,
    send: (id, msg) => outbox[id]?.push(msg),
    films: () => (catalogue instanceof Error ? Promise.reject(catalogue) : Promise.resolve(catalogue)),
    prepare: (filmId) => {
      prepared.push(filmId);
      if (!prep.has(filmId)) prep.set(filmId, { prepState: "queued", progress: 0 });
      return Promise.resolve({ ok: true });
    },
    prepStatus: (filmId) => prep.get(filmId) ?? null,
    notify: (to, notification) => notified.push({ to, n: notification }),
    startScreening: (filmId) => screened.push(filmId),
    newId: () => `n${++n}`,
    mindDuel: {
      start: (d) => mindStarts.push(d),
      cancel: (id) => mindCancels.push(id),
      anyoneHere: () => gamesHere,
    },
  });
});

describe("constants", () => {
  it("uses the approved bounds", () => {
    expect(CALL_RENOTIFY_MS).toBe(60_000);
    expect(DECK_SIZE).toBe(20);
    expect(DUEL_WINS_NEEDED).toBe(2);
    expect(QUICKDRAW_MIN_DELAY_MS).toBe(1500);
    expect(QUICKDRAW_MAX_DELAY_MS).toBe(4500);
    expect(QUICKDRAW_ANSWER_MS).toBe(5000);
    expect(TUG_DURATION_MS).toBe(10_000);
    expect(TUG_MAX_TAPS_PER_S).toBe(20);
  });
  it("uses the chosen bounds", () => {
    expect(ROUND_LEAD_MS).toBe(3000);
    expect(MIN_REACTION_MS).toBe(100);
    expect(EARLY_REPORT_SLACK_MS).toBe(1000);
    expect(TUG_COUNTDOWN_MS).toBe(3000);
    expect(TUG_SLACK_TAPS).toBe(4);
    expect(TUG_FINAL_GRACE_MS).toBe(2000);
    expect(DUEL_FORFEIT_MS).toBe(120_000);
    expect(CURTAIN_MS).toBe(5000);
    expect(ABANDON_AFTER_MS).toBe(30 * 60_000);
    expect(PRACTICE_RESULT_MS).toBe(8000);
  });
});

describe("presence", () => {
  it("is set by night-join and sends that person a snapshot", () => {
    join(ME);
    expect(lastSnap(ME).people).toEqual([
      { id: ME, name: "Anas", present: true },
      { id: HER, name: "Lina", present: false },
    ]);
    expect(outbox[HER]).toEqual([]); // she isn't on the page: no snapshots
    join(HER);
    expect(lastSnap(ME).people.every((p) => p.present)).toBe(true);
  });

  it("lasts while any of the person's night sockets is open", () => {
    join(ME, "a");
    join(ME, "b");
    join(HER);
    leavePage(ME, "a");
    expect(snap(HER).people.find((p) => p.id === ME)!.present).toBe(true);
    leavePage(ME, "b");
    expect(snap(HER).people.find((p) => p.id === ME)!.present).toBe(false);
    expect(lastSnap(HER).people.find((p) => p.id === ME)!.present).toBe(false);
  });

  it("ignores sockets that never joined the night page", () => {
    join(HER);
    const before = outbox[HER]!.length;
    leavePage(ME, "sync-page");
    expect(outbox[HER]!.length).toBe(before);
  });

  it("ignores messages from someone who isn't one of the two", () => {
    join(ME);
    night.handle("stranger", "x", { type: "night-call" });
    expect(state()).toBe("idle");
  });
});

describe("Let's watch: idle → lobby, with a push for the other", () => {
  it("moves to the lobby and notifies the partner", () => {
    join(ME);
    call(ME);
    expect(state()).toBe("lobby");
    expect(lastSnap(ME)).toMatchObject({ state: "lobby", calledBy: ME, nightId: "n1" });
    expect(notified).toEqual([
      { to: HER, n: { title: "Anas wants to watch a film with you! 🍿", body: "Tap to join the lobby", url: "/night.html", tag: "lets-watch" } },
    ]);
  });

  it("works from either side", () => {
    join(HER);
    call(HER);
    expect(snap(HER).calledBy).toBe(HER);
    expect(notified[0]).toMatchObject({ to: ME, n: { title: "Lina wants to watch a film with you! 🍿" } });
  });

  it("doesn't notify again for a second call by the same person within 60 s", () => {
    join(ME);
    call(ME);
    now += 30_000;
    call(ME);
    leave(ME);
    now += 29_000;
    call(ME);
    expect(state()).toBe("lobby");
    expect(notified).toHaveLength(1);
    now += 1000; // 60 s after the first push
    call(ME);
    expect(notified).toHaveLength(2);
  });

  it("the other person's call is theirs to ring", () => {
    join(ME);
    call(ME);
    leavePage(ME);
    join(HER);
    leavePage(HER);
    call(HER); // she rings him back while he's away
    expect(notified.map((x) => x.to)).toEqual([HER, ME]);
  });

  it("a failing push doesn't block the night", () => {
    night = createNight({
      now: () => now,
      random: () => 0,
      people: () => people,
      send: (id, msg) => outbox[id]?.push(msg),
      films: () => [],
      prepare: () => undefined,
      prepStatus: () => null,
      notify: () => {
        throw new Error("push down");
      },
      startScreening: () => {},
    });
    join(ME);
    call(ME);
    expect(night.state()).toBe("lobby");
  });

  it("needs two people", () => {
    people = [{ id: ME, name: "Anas" }];
    join(ME);
    call(ME);
    expect(state()).toBe("idle");
    expect(notified).toEqual([]);
  });
});

describe("lobby", () => {
  it("goes to choosing once both are on the night page", async () => {
    join(ME);
    call(ME);
    expect(state()).toBe("lobby");
    join(HER);
    expect(state()).toBe("choosing");
    await flush();
    expect(lastSnap(HER).deck).toHaveLength(DECK_SIZE);
  });

  it("goes straight to choosing when both are already here", () => {
    join(ME);
    join(HER);
    call(HER);
    expect(state()).toBe("choosing");
  });

  it("either can cancel back to idle", () => {
    join(ME);
    call(ME);
    leave(HER);
    expect(state()).toBe("idle");
    expect(lastSnap(ME)).toMatchObject({ state: "idle", calledBy: null, nightId: null });
  });

  it("waits for her while he steps away", () => {
    join(ME);
    call(ME);
    leavePage(ME);
    join(HER);
    expect(state()).toBe("lobby");
    join(ME);
    expect(state()).toBe("choosing");
  });
});

describe("choosing: the Film Match deck", () => {
  it("deals 20 films, every ready one included, shuffled", async () => {
    await toChoosing();
    const deck = snap(ME).deck!;
    expect(deck).toHaveLength(DECK_SIZE);
    expect(new Set(deck.map((f) => f.id)).size).toBe(DECK_SIZE);
    expect(deck.filter((f) => f.prepState === "ready")).toHaveLength(5);
    expect(deck[0]).toEqual(expect.objectContaining({ name: expect.any(String), year: expect.any(Number), posterUrl: expect.any(String) }));
    expect(snap(HER).deck).toEqual(deck);
  });

  it("prefers ready films when there are more than 20", async () => {
    catalogue = Array.from({ length: 30 }, (_, i) => film(i + 1, i >= 8 ? "ready" : "none")); // 22 ready
    await toChoosing();
    expect(snap(ME).deck!.every((f) => f.prepState === "ready")).toBe(true);
  });

  it("deals a small library whole", async () => {
    catalogue = [film(1), film(2, "ready"), film(3)];
    await toChoosing();
    expect([...deckIds()].sort()).toEqual(["f01", "f02", "f03"]);
  });

  it("order comes from the injected random", async () => {
    catalogue = Array.from({ length: 20 }, (_, i) => film(i + 1));
    await toChoosing();
    const first = deckIds();
    leave(ME);
    let x = 0;
    randoms = Array.from({ length: 200 }, () => ((x = (x * 7 + 3) % 11) / 11));
    call(ME);
    await flush();
    expect(deckIds()).not.toEqual(first);
    expect([...deckIds()].sort()).toEqual([...first].sort());
  });

  it("reports an unreachable library", async () => {
    catalogue = new Error("Jellyfin down");
    await toChoosing();
    expect(snap(ME).deck).toEqual([]);
    expect(snap(ME).deckError).toMatch(/Jellyfin down/);
  });

  it("reports an empty library, and Done does nothing then", async () => {
    catalogue = [];
    await toChoosing();
    expect(snap(ME).deckError).toBe("The library has no films yet.");
    done(ME);
    expect(state()).toBe("choosing");
  });

  it("keeps each person's swipes private until the result", async () => {
    await toChoosing();
    const [a, b] = deckIds() as [string, string];
    outbox = { [ME]: [], [HER]: [] };
    vote(ME, a, "cuddle");
    vote(ME, b, "yes");
    expect(snap(ME).myVotes).toEqual({ [a]: "cuddle", [b]: "yes" });
    expect(snap(HER).myVotes).toEqual({});
    expect(snap(HER).votedCount).toEqual({ [ME]: 2, [HER]: 0 });
    const herView = JSON.stringify(outbox[HER]);
    expect(herView).not.toContain("cuddle");
    expect(herView).not.toContain('"yes"');
    expect(snap(HER).result).toBeNull();
  });

  it("lets you change a swipe, ignores cards not in the deck", async () => {
    await toChoosing();
    const [a] = deckIds() as [string];
    vote(ME, a, "yes");
    vote(ME, a, "no");
    vote(ME, "f99", "yes");
    expect(snap(ME).myVotes).toEqual({ [a]: "no" });
  });

  it("ignores swipes outside choosing", () => {
    join(ME);
    vote(ME, "f01", "yes");
    expect(snap(ME).myVotes).toEqual({});
  });

  it("ends when both have swiped every card", async () => {
    await toChoosing();
    const ids = deckIds();
    for (const id of ids) vote(ME, id, "no");
    for (const id of ids.slice(0, -1)) vote(HER, id, "no");
    expect(state()).toBe("choosing");
    vote(HER, ids.at(-1)!, "no");
    expect(state()).toBe("nominating");
    expect(snap(ME).result!.endedBy).toBe("all-voted");
  });

  it("ends for both when either taps Done; unswiped cards are no", async () => {
    await toChoosing();
    const [a, b] = deckIds() as [string, string];
    vote(ME, a, "yes");
    vote(ME, b, "yes");
    vote(HER, a, "yes"); // she never reaches b
    done(HER);
    expect(snap(ME).result).toMatchObject({ endedBy: HER, matches: [{ filmId: a, cuddles: [] }] });
    expect(state()).toBe("ticket");
  });

  it("votes belong to this night only", async () => {
    await toChoosing();
    vote(ME, deckIds()[0]!, "yes");
    leave(ME);
    call(ME);
    await flush();
    expect(snap(ME).myVotes).toEqual({});
    expect(snap(ME).votedCount).toEqual({ [ME]: 0, [HER]: 0 });
  });
});

describe("the result", () => {
  it("exactly one match: that film, with its cuddles shown", async () => {
    await toChoosing();
    const [a, b] = deckIds() as [string, string];
    swipeAll((who, id) => (id === a ? (who === HER ? "cuddle" : "yes") : id === b && who === ME ? "yes" : "no"));
    const s = snap(ME);
    expect(s.state).toBe("ticket");
    expect(s.result!.matches).toEqual([{ filmId: a, cuddles: [HER] }]);
    expect(s.choice).toEqual({ filmId: a, how: "match", winner: null, popcorn: null });
    expect(s.nominations).toBeNull();
  });

  it("two or more matches: nominate among them", async () => {
    await toChoosing();
    const [a, b, c] = deckIds() as [string, string, string];
    swipeAll((who, id) => (id === a || id === b ? "cuddle" : id === c && who === ME ? "yes" : "no"));
    const s = snap(HER);
    expect(s.state).toBe("nominating");
    expect(s.result!.matches).toEqual([
      { filmId: a, cuddles: [ME, HER] },
      { filmId: b, cuddles: [ME, HER] },
    ]);
    expect(s.result!.pool).toEqual([a, b]);
    nominate(ME, c); // not a match
    expect(snap(ME).nominations!.mine).toBeNull();
  });

  it("2+ matches, same nominee: that film", async () => {
    await toChoosing();
    const [a, b] = deckIds() as [string, string];
    swipeAll((_w, id) => (id === a || id === b ? "yes" : "no"));
    nominate(ME, b);
    nominate(HER, b);
    expect(snap(ME).choice).toEqual({ filmId: b, how: "agreed", winner: null, popcorn: null });
    expect(state()).toBe("ticket");
  });

  it("2+ matches, different nominees: a duel", async () => {
    await toChoosing();
    const [a, b] = deckIds() as [string, string];
    swipeAll((_w, id) => (id === a || id === b ? "yes" : "no"));
    nominate(ME, a);
    nominate(HER, b);
    expect(state()).toBe("duel");
    expect(snap(ME).duel!.nominees).toEqual({ [ME]: a, [HER]: b });
  });

  it("no match: nominate any film from the deck; same nominee wins", async () => {
    await toNominating();
    const ids = deckIds();
    expect(snap(ME).result).toMatchObject({ matches: [], pool: ids });
    nominate(ME, ids[7]!);
    nominate(HER, ids[7]!);
    expect(snap(HER).choice).toMatchObject({ filmId: ids[7], how: "agreed" });
  });

  it("no match, different nominees: a duel", async () => {
    await toDuel();
    expect(snap(ME).duel!.wins).toEqual({ [ME]: 0, [HER]: 0 });
    expect(snap(ME).duel!.mind).toMatchObject({ winner: null });
  });

  it("keeps the other's nominee secret until both have nominated", async () => {
    await toNominating();
    const [a, b] = deckIds() as [string, string];
    outbox = { [ME]: [], [HER]: [] };
    nominate(ME, a);
    nominate(ME, b); // may change his mind before she answers
    expect(snap(ME).nominations).toEqual({ mine: b, done: [ME], revealed: null });
    expect(snap(HER).nominations).toEqual({ mine: null, done: [ME], revealed: null });
    expect(snaps(HER).every((s) => s.nominations!.revealed === null && s.nominations!.mine === null)).toBe(true);
    randoms = [0.1, 0.5];
    nominate(HER, a);
    expect(snap(HER).nominations!.revealed).toEqual({ [ME]: b, [HER]: a });
  });
});

describe("the film night's duel: a mind game picks the film", () => {
  it("different nominees start a mind game on the games page, with both films at stake", async () => {
    const { mine, hers, duelId } = await toDuel();
    const s = lastSnap(HER);
    expect(s).toMatchObject({ state: "duel", practice: false, choice: null, ticket: null });
    expect(s.duel).toMatchObject({ nominees: { [ME]: mine, [HER]: hers }, mind: { game: "codebreaker", winner: null, forfeit: false }, round: null, paused: null });
    expect(mindStarts).toEqual([
      {
        id: duelId,
        game: "codebreaker",
        opener: ME,
        films: {
          [ME]: { id: mine, name: expect.stringMatching(/^Film \d+$/), year: expect.any(Number), posterUrl: expect.any(String) },
          [HER]: { id: hers, name: expect.stringMatching(/^Film \d+$/), year: expect.any(Number), posterUrl: expect.any(String) },
        },
      },
    ]);
    expect(mindStarts[0]!.films[ME]!.name).toBe(s.deck!.find((f) => f.id === mine)!.name);
    // no reflex rounds on the night page any more
    advance(30_000);
    expect(snap(ME).duel!.round).toBeNull();
    expect(state()).toBe("duel");
  });

  it("the game rotates across nights: Codebreaker → Twenty-four → Last cloud → Codebreaker", async () => {
    const games: string[] = [];
    for (let i = 0; i < 4; i++) {
      await toDuel();
      games.push(snap(ME).duel!.mind!.game);
      leave(ME);
    }
    expect(games).toEqual(["codebreaker", "twentyfour", "lastcloud", "codebreaker"]);
    expect(mindStarts.map((d) => d.game)).toEqual(games);
    expect(new Set(mindStarts.map((d) => d.id)).size).toBe(4);
  });

  it("the test hook forces the next duel's game once; the rotation carries on", async () => {
    night.testNextMindGame("lastcloud");
    await toDuel();
    expect(mindStarts.at(-1)!.game).toBe("lastcloud");
    leave(ME);
    await toDuel();
    expect(mindStarts.at(-1)!.game).toBe("twentyfour"); // the rotation carried on
  });

  it("Last cloud's opener is picked at random", async () => {
    await toNominating();
    const [a, b] = deckIds() as [string, string];
    nominate(ME, a);
    randoms = [0.9];
    nominate(HER, b);
    expect(mindStarts.at(-1)!.opener).toBe(HER);
  });

  it("the winner's nominee is tonight's film: the same ticket, curtain and screening as before", async () => {
    const { hers } = await toDuel();
    mindWin(HER);
    const s = lastSnap(ME);
    expect(s.state).toBe("ticket");
    expect(s.choice).toEqual({ filmId: hers, how: "duel", winner: HER, popcorn: ME });
    expect(s.duel!.mind).toEqual({ game: "codebreaker", winner: HER, forfeit: false });
    expect(s.ticket).toMatchObject({ filmId: hers, film: { id: hers } });
    await flush();
    expect(prepared).toEqual([hers]);
    prep.set(hers, { prepState: "ready", progress: null });
    advance(500);
    expect(state()).toBe("curtain");
    advance(CURTAIN_MS);
    expect(state()).toBe("screening");
    expect(screened).toEqual([hers]);
  });

  it("only the server's games session decides: phones can't, and the loser's moves change nothing", async () => {
    await toDuel();
    for (const who of [ME, HER]) {
      night.handle(who, `c-${who}`, { type: "night-draw", seq: 1, reactionMs: 150 });
      night.handle(who, `c-${who}`, { type: "night-taps", seq: 1, count: 20, final: true });
      practice(who);
      stopPractice(who);
    }
    advance(DUEL_FORFEIT_MS * 2);
    expect(state()).toBe("duel");
    expect(snap(ME).duel).toMatchObject({ wins: { [ME]: 0, [HER]: 0 }, mind: { winner: null }, history: [] });
    expect(snap(ME).choice).toBeNull();
  });

  it("ignores a result for another duel, another game, a game for fun or a stranger", async () => {
    const { duelId } = await toDuel();
    night.mindFinished({ duel: "n0:duel9", game: "codebreaker", winner: ME, forfeit: false });
    night.mindFinished({ duel: null, game: "codebreaker", winner: ME, forfeit: false });
    night.mindFinished({ duel: duelId, game: "twentyfour", winner: ME, forfeit: false });
    night.mindFinished({ duel: duelId, game: "codebreaker", winner: "guest", forfeit: false });
    expect(state()).toBe("duel");
    expect(snap(ME).choice).toBeNull();
  });

  it("a decided duel can't be replayed to change the film", async () => {
    const { mine } = await toDuel();
    mindWin(ME);
    mindWin(HER); // a rematch's result, or the same report twice
    expect(snap(HER).choice).toEqual({ filmId: mine, how: "duel", winner: ME, popcorn: HER });
    expect(state()).toBe("ticket");
    expect(snap(ME).duel!.mind!.winner).toBe(ME);
  });

  it("an old night's duel can't decide a new night", async () => {
    const { duelId } = await toDuel();
    leave(HER);
    expect(mindCancels).toEqual([duelId]); // called off on the games page too
    await toDuel();
    night.mindFinished({ duel: duelId, game: "codebreaker", winner: ME, forfeit: false });
    expect(state()).toBe("duel");
  });

  it("a forfeit (away from the game too long) gives the one who stayed their film", async () => {
    const { hers } = await toDuel();
    mindWin(HER, { forfeit: true });
    expect(snap(ME)).toMatchObject({ state: "ticket", choice: { filmId: hers, winner: HER, popcorn: ME } });
    expect(snap(ME).duel!.mind).toMatchObject({ winner: HER, forfeit: true });
  });

  it("the night page's own presence doesn't forfeit a mind duel (they are on the games page)", async () => {
    await toDuel();
    leavePage(HER);
    leavePage(ME);
    gamesHere = true;
    advance(ABANDON_AFTER_MS + DUEL_FORFEIT_MS);
    expect(state()).toBe("duel");
    gamesHere = false;
    advance(ABANDON_AFTER_MS - 1);
    expect(state()).toBe("duel");
    advance(1);
    expect(state()).toBe("idle"); // abandoned: nobody on either page for 30 min
    expect(mindCancels).toHaveLength(1);
  });

  it("a decided duel isn't called off when the night is left from the ticket", async () => {
    await toDuel();
    mindWin(ME);
    leave(ME);
    expect(state()).toBe("idle");
    expect(mindCancels).toEqual([]);
  });

  it("a practice duel starts no mind game and ignores mind results", () => {
    toReflexDuel();
    night.mindFinished({ duel: null, game: "codebreaker", winner: ME, forfeit: false });
    expect(mindStarts).toEqual([]);
    expect(snap(ME)).toMatchObject({ state: "duel", practice: true, choice: null });
    expect(snap(ME).duel!.mind).toBeNull();
    expect(snap(ME).duel!.round).toMatchObject({ game: "quickdraw" });
  });
});

describe("practice duel: Cinema Quickdraw", () => {
  it("schedules the flash 1.5-4.5 s after the round is shown", async () => {
    toReflexDuel("quickdraw");
    const r = round();
    expect(r).toMatchObject({ seq: 1, no: 1, game: "quickdraw", readyAt: now + ROUND_LEAD_MS, startsAt: null, endsAt: null });
    expect(r.flashAt).toBe(r.readyAt + 3000); // random 0.5 → the middle
    expect(r.deadline).toBe(r.flashAt! + QUICKDRAW_ANSWER_MS);
    expect(snap(HER).duel!.round).toEqual(r);
  });

  it("lower reaction wins, and the other's time stays hidden until both answer", async () => {
    toReflexDuel("quickdraw");
    now = round().flashAt! + 400;
    react(HER, 260);
    expect(round().answered).toEqual([HER]);
    expect(JSON.stringify(snap(ME))).not.toContain("260");
    react(ME, 310);
    const d = snap(ME).duel!;
    expect(d.history[0]).toEqual({
      seq: 1,
      no: 1,
      game: "quickdraw",
      winner: HER,
      reason: "faster",
      detail: { [ME]: { falseStart: false, reactionMs: 310 }, [HER]: { falseStart: false, reactionMs: 260 } },
    });
    expect(d.wins).toEqual({ [ME]: 0, [HER]: 1 });
    expect(d.round!.no).toBe(2);
  });

  it("a false start loses", async () => {
    toReflexDuel("quickdraw");
    now = round().flashAt! - 800;
    falseStart(ME);
    now += 1200;
    react(HER, 900);
    expect(snap(ME).duel!.history[0]).toMatchObject({ winner: HER, reason: "false-start" });
  });

  it("a double false start replays the round with the same game", async () => {
    toReflexDuel("quickdraw");
    now = round().flashAt! - 500;
    falseStart(ME);
    falseStart(HER);
    const d = snap(ME).duel!;
    expect(d.history[0]).toMatchObject({ winner: null, reason: "double-false-start" });
    expect(d.wins).toEqual({ [ME]: 0, [HER]: 0 });
    expect(d.round).toMatchObject({ seq: 2, no: 1, game: "quickdraw" });
  });

  it("an exact tie replays the round", async () => {
    toReflexDuel("quickdraw");
    now = round().flashAt!;
    react(ME, 250);
    react(HER, 250);
    expect(snap(ME).duel!.history[0]).toMatchObject({ winner: null, reason: "tie" });
    expect(round()).toMatchObject({ seq: 2, no: 1, game: "quickdraw" });
  });

  it("no answer within 5 s of the flash loses the round", async () => {
    toReflexDuel("quickdraw");
    const r = round();
    now = r.flashAt! + 200;
    react(ME, 200);
    now = r.deadline;
    night.tick();
    expect(round().seq).toBe(1); // still open at the deadline itself
    advance(1);
    expect(snap(ME).duel!.history[0]).toMatchObject({ winner: ME, reason: "timeout", detail: { [HER]: { reactionMs: null } } });
  });

  it("nobody answering replays the round", async () => {
    toReflexDuel("quickdraw");
    now = round().deadline + 1;
    night.tick();
    expect(snap(ME).duel!.history[0]).toMatchObject({ winner: null, reason: "no-winner" });
    expect(round()).toMatchObject({ seq: 2, no: 1 });
  });

  it("a false start against a no-show replays the round", async () => {
    toReflexDuel("quickdraw");
    falseStart(ME);
    advance(20_000);
    expect(snap(ME).duel!.history[0]).toMatchObject({ winner: null, reason: "no-winner" });
  });

  it("an impossibly fast reaction counts as a false start", async () => {
    toReflexDuel("quickdraw");
    now = round().flashAt! + 100;
    react(ME, MIN_REACTION_MS - 1);
    react(HER, 400);
    expect(snap(ME).duel!.history[0]).toMatchObject({ winner: HER, reason: "false-start" });
  });

  it("a reaction reported well before the flash counts as a false start", async () => {
    toReflexDuel("quickdraw");
    now = round().flashAt! - EARLY_REPORT_SLACK_MS - 1;
    react(ME, 180);
    now = round().flashAt! + 500;
    react(HER, 450);
    expect(snap(ME).duel!.history[0]).toMatchObject({ winner: HER, reason: "false-start" });
  });

  it("small clock differences before the flash are tolerated", async () => {
    toReflexDuel("quickdraw");
    now = round().flashAt! - EARLY_REPORT_SLACK_MS + 10;
    react(ME, 180);
    now = round().flashAt! + 500;
    react(HER, 450);
    expect(snap(ME).duel!.history[0]).toMatchObject({ winner: ME, reason: "faster" });
  });

  it("ignores a second answer and answers for an old round", async () => {
    toReflexDuel("quickdraw");
    now = round().flashAt!;
    react(ME, 300);
    react(ME, 120);
    react(HER, 999, 42);
    expect(round().answered).toEqual([ME]);
    react(HER, 250);
    expect(snap(ME).duel!.history[0]).toMatchObject({ winner: HER });
    react(HER, 150, 1); // the old round is closed
    expect(round().answered).toEqual([]);
  });

  it("ignores taps meant for the tug", async () => {
    toReflexDuel("quickdraw");
    tap(ME, 3);
    expect(ropes(ME)).toEqual([]);
  });
});

describe("practice duel: best of 3", () => {
  it("first to 2 wins: the loser makes the popcorn, no film", () => {
    toReflexDuel("quickdraw");
    winQuickdraw(HER);
    winQuickdraw(HER);
    const s = snap(ME);
    expect(s.state).toBe("duel");
    expect(s.choice).toBeNull();
    expect(s.practiceResult).toMatchObject({ winner: HER, popcorn: ME });
    expect(s.duel!.wins).toEqual({ [ME]: 0, [HER]: 2 });
    expect(s.duel!.round).toBeNull();
    expect(s.duel!.history.map((h) => h.no)).toEqual([1, 2]);
  });

  it("1-1 goes to a third round", () => {
    toReflexDuel("quickdraw");
    winQuickdraw(HER);
    winQuickdraw(ME);
    expect(snap(HER).practiceResult).toBeNull();
    expect(round().no).toBe(3);
    winQuickdraw(ME);
    expect(snap(HER).practiceResult).toMatchObject({ winner: ME, popcorn: HER });
  });

  it("replays don't count as rounds", async () => {
    toReflexDuel("quickdraw");
    now = round().flashAt!;
    react(ME, 250);
    react(HER, 250);
    winQuickdraw(ME);
    winQuickdraw(ME);
    expect(snap(ME).duel!.history.map((h) => [h.no, h.winner])).toEqual([
      [1, null],
      [1, ME],
      [2, ME],
    ]);
  });

  it("each round's game is picked at random", async () => {
    toReflexDuel("quickdraw");
    winQuickdraw(ME, "tug");
    expect(round().game).toBe("tug");
  });
});

describe("practice duel: Heart Tug-of-War", () => {
  async function toTug() {
    toReflexDuel("tug");
    const r = round();
    expect(r).toMatchObject({ game: "tug", flashAt: null });
    expect(r.startsAt).toBe(r.readyAt + TUG_COUNTDOWN_MS);
    expect(r.endsAt).toBe(r.startsAt! + TUG_DURATION_MS);
    expect(r.deadline).toBe(r.endsAt! + TUG_FINAL_GRACE_MS);
    return r;
  }

  it("streams the rope to both and the higher final count wins", async () => {
    const r = await toTug();
    now = r.startsAt! + 1000;
    tap(ME, 8);
    tap(HER, 11);
    expect(ropes(HER).at(-1)).toEqual({ type: "night-rope", seq: r.seq, counts: { [ME]: 8, [HER]: 11 }, serverTime: now });
    expect(ropes(ME).at(-1)).toEqual(ropes(HER).at(-1));
    now = r.endsAt! + 100;
    tap(ME, 90, true);
    expect(round().answered).toEqual([ME]);
    tap(HER, 85, true);
    expect(snap(ME).duel!.history[0]).toMatchObject({ winner: ME, reason: "more-taps", detail: { [ME]: { taps: 90 }, [HER]: { taps: 85 } } });
  });

  it("a tie replays the tug", async () => {
    const r = await toTug();
    now = r.endsAt!;
    tap(ME, 70, true);
    tap(HER, 70, true);
    expect(snap(ME).duel!.history[0]).toMatchObject({ winner: null, reason: "tie" });
    expect(round()).toMatchObject({ game: "tug", no: 1, seq: 2 });
  });

  it("rejects counts faster than 20 taps/s", async () => {
    const r = await toTug();
    now = r.startsAt! + 1000;
    const cap = TUG_MAX_TAPS_PER_S + TUG_SLACK_TAPS;
    tap(ME, cap + 1);
    expect(ropes(ME)).toEqual([]);
    tap(ME, cap);
    expect(ropes(ME).at(-1)!.counts[ME]).toBe(cap);
  });

  it("rejects taps before the start", async () => {
    const r = await toTug();
    now = r.startsAt! - 500;
    tap(HER, TUG_SLACK_TAPS + 1);
    expect(ropes(HER)).toEqual([]);
  });

  it("a junk final counts as final with the last good count", async () => {
    const r = await toTug();
    now = r.startsAt! + 5000;
    tap(ME, 60);
    tap(HER, 40);
    now = r.endsAt!;
    tap(ME, 5000, true);
    tap(HER, 150, true);
    expect(snap(ME).duel!.history[0]).toMatchObject({ winner: HER, detail: { [ME]: { taps: 60 }, [HER]: { taps: 150 } } });
  });

  it("counts never go backwards", async () => {
    const r = await toTug();
    now = r.startsAt! + 2000;
    tap(ME, 30);
    tap(ME, 10);
    expect(ropes(ME)).toHaveLength(1);
  });

  it("a missing final: the deadline decides on the latest counts", async () => {
    const r = await toTug();
    now = r.startsAt! + 9000;
    tap(ME, 100);
    tap(HER, 120);
    now = r.endsAt!;
    tap(ME, 101, true);
    now = r.deadline + 1;
    night.tick();
    expect(snap(ME).duel!.history[0]).toMatchObject({ winner: HER, reason: "more-taps" });
  });

  it("ignores counts after the deadline and quickdraw answers", async () => {
    const r = await toTug();
    now = r.startsAt!;
    react(ME, 300);
    expect(round().answered).toEqual([]);
    now = r.deadline + 1;
    tap(ME, 10, true);
    expect(ropes(ME)).toEqual([]);
  });
});

describe("practice duel: someone leaves mid-round", () => {
  it("a quickdraw round waiting on them pauses and is replayed when they return", async () => {
    toReflexDuel("quickdraw");
    leavePage(HER);
    const d = snap(ME).duel!;
    expect(d.round).toBeNull();
    expect(d.paused).toEqual({ since: now, waitingFor: [HER], forfeitAt: now + DUEL_FORFEIT_MS });
    advance(60_000);
    expect(snap(ME).duel!.paused).not.toBeNull();
    randoms = [0.5];
    join(HER);
    expect(round()).toMatchObject({ seq: 2, no: 1, game: "quickdraw", readyAt: now + ROUND_LEAD_MS });
    expect(lastSnap(HER).duel!.paused).toBeNull();
  });

  it("they forfeit the duel after 2 minutes away", () => {
    toReflexDuel("quickdraw");
    leavePage(HER);
    advance(DUEL_FORFEIT_MS - 1);
    expect(snap(ME).practiceResult).toBeNull();
    advance(1);
    expect(snap(ME).practiceResult).toMatchObject({ winner: ME, popcorn: HER });
    expect(snap(ME).duel!.history.at(-1)).toMatchObject({ winner: ME, reason: "forfeit" });
    expect(snap(ME).choice).toBeNull();
  });

  it("both gone: no forfeit, the duel waits", async () => {
    toReflexDuel("quickdraw");
    leavePage(HER);
    leavePage(ME);
    advance(DUEL_FORFEIT_MS * 2);
    expect(state()).toBe("duel");
  });

  it("an answer already in keeps the round going", async () => {
    toReflexDuel("quickdraw");
    now = round().flashAt! + 300;
    react(HER, 280);
    leavePage(HER);
    expect(round().seq).toBe(1);
    react(ME, 320);
    expect(snap(ME).duel!.history[0]).toMatchObject({ winner: HER });
  });

  it("leaving during the tug voids it; after the whistle it doesn't", async () => {
    toReflexDuel("tug");
    now = round().startsAt! + 2000;
    leavePage(ME);
    expect(snap(HER).duel!.paused).not.toBeNull();
    join(ME); // replayed: still a tug
    const r = round();
    expect(r).toMatchObject({ game: "tug", seq: 2 });
    now = r.endsAt! + 10;
    tap(ME, 50, true);
    leavePage(HER);
    expect(round().seq).toBe(2);
    now = r.deadline + 1;
    night.tick();
    expect(snap(ME).duel!.history.at(-1)).toMatchObject({ winner: ME, reason: "more-taps" });
  });

  it("leaving after the flash without answering voids the round", async () => {
    toReflexDuel("quickdraw");
    now = round().flashAt!;
    react(ME, 200);
    leavePage(HER);
    expect(snap(ME).duel!.paused).not.toBeNull();
    expect(snap(ME).duel!.history).toEqual([]);
  });

  it("the next round starts paused when one is away", async () => {
    toReflexDuel("quickdraw");
    now = round().flashAt! + 300;
    react(HER, 280);
    leavePage(HER);
    react(ME, 320);
    const d = snap(ME).duel!;
    expect(d.wins[HER]).toBe(1);
    expect(d.round).toBeNull();
    expect(d.paused).toMatchObject({ waitingFor: [HER] });
  });
});

describe("ticket: prepare, then the curtain", () => {
  /** One match on the first card. */
  async function toTicket() {
    await toChoosing();
    const a = deckIds()[0]!;
    swipeAll((_w, id) => (id === a ? "yes" : "no"));
    expect(state()).toBe("ticket");
    await flush();
    return a;
  }

  it("asks the library to prepare the film and shows progress", async () => {
    const a = await toTicket();
    expect(prepared).toEqual([a]);
    expect(snap(ME).ticket).toMatchObject({ filmId: a, prepState: "queued", progress: 0, error: null, film: { id: a } });
    prep.set(a, { prepState: "preparing", progress: 42.5 });
    outbox = { [ME]: [], [HER]: [] };
    advance(500);
    expect(lastSnap(HER).ticket).toMatchObject({ prepState: "preparing", progress: 42.5 });
    advance(500);
    expect(snaps(HER)).toHaveLength(1); // no change, no snapshot
  });

  it("ready + both here → curtain → screening, starting the film once", async () => {
    const a = await toTicket();
    prep.set(a, { prepState: "ready", progress: null });
    advance(500);
    expect(state()).toBe("curtain");
    expect(lastSnap(ME).curtainUntil).toBe(now + CURTAIN_MS);
    leavePage(ME); // the phones move to the sync page: the curtain is committed
    advance(CURTAIN_MS - 1);
    expect(screened).toEqual([]);
    advance(1);
    expect(state()).toBe("screening");
    expect(screened).toEqual([a]);
    advance(5000);
    expect(screened).toEqual([a]);
  });

  it("a practice game is allowed while a film night is on, and returns to the plain evening", async () => {
    const a = await toTicket();
    prep.set(a, { prepState: "ready", progress: null });
    advance(500);
    leavePage(ME);
    advance(CURTAIN_MS);
    expect(state()).toBe("screening");
    // both come back to the evening page later and want a game
    join(ME);
    join(HER);
    practice(ME);
    expect(state()).toBe("duel");
    expect(snap(ME).practice).toBe(true);
    stopPractice(ME);
    expect(state()).toBe("idle"); // the film itself lives in the room, untouched
    expect(screened).toEqual([a]);
  });

  it("an already-ready film goes straight to the curtain", async () => {
    catalogue = [film(1, "ready")];
    prep.set("f01", { prepState: "ready", progress: null });
    await toChoosing();
    vote(ME, "f01", "yes");
    vote(HER, "f01", "cuddle");
    expect(state()).toBe("curtain");
  });

  it("waits for both to be on the page", async () => {
    const a = await toTicket();
    leavePage(HER);
    prep.set(a, { prepState: "ready", progress: null });
    advance(500);
    expect(state()).toBe("ticket");
    join(HER);
    expect(state()).toBe("curtain");
  });

  it("reports a refused preparation", async () => {
    night = createNight({
      now: () => now,
      random: () => 0,
      people: () => people,
      send: (id, msg) => outbox[id]?.push(msg),
      films: () => [film(1)],
      prepare: () => Promise.resolve({ ok: false, reason: "disk-full" }),
      prepStatus: () => null,
      notify: () => {},
      startScreening: () => {},
    });
    await toChoosing();
    vote(ME, "f01", "yes");
    vote(HER, "f01", "yes");
    await flush();
    expect(snap(ME).ticket).toMatchObject({ prepState: "unknown", error: "disk-full" });
  });
});

describe("leave", () => {
  it.each([
    ["choosing", async () => toChoosing()],
    ["nominating", async () => toNominating()],
    ["duel", async () => void (await toDuel())],
  ])("from %s goes back to idle and forgets the night", async (_label, go) => {
    await go();
    leave(HER);
    const s = lastSnap(ME);
    expect(s).toMatchObject({ state: "idle", deck: null, result: null, nominations: null, duel: null, choice: null, ticket: null });
  });

  it("from the ticket and the curtain too, so the film never starts", async () => {
    catalogue = [film(1, "ready")];
    prep.set("f01", { prepState: "ready", progress: null });
    await toChoosing();
    vote(ME, "f01", "yes");
    vote(HER, "f01", "yes");
    expect(state()).toBe("curtain");
    leave(ME);
    advance(CURTAIN_MS);
    expect(state()).toBe("idle");
    expect(screened).toEqual([]);
  });

  it("does nothing during the screening (the room owns it)", async () => {
    catalogue = [film(1, "ready")];
    prep.set("f01", { prepState: "ready", progress: null });
    await toChoosing();
    vote(ME, "f01", "yes");
    vote(HER, "f01", "yes");
    advance(CURTAIN_MS);
    leave(ME);
    expect(state()).toBe("screening");
    night.reset();
    expect(state()).toBe("idle");
  });

  it("Let's watch after a screening starts a new night", async () => {
    catalogue = [film(1, "ready")];
    prep.set("f01", { prepState: "ready", progress: null });
    await toChoosing();
    vote(ME, "f01", "yes");
    vote(HER, "f01", "yes");
    advance(CURTAIN_MS);
    leavePage(ME);
    leavePage(HER);
    call(HER);
    expect(snap(HER)).toMatchObject({ state: "lobby", calledBy: HER, nightId: "n2", choice: null });
  });
});

describe("an abandoned night", () => {
  it("ends after 30 min with nobody on the night page", async () => {
    await toNominating();
    leavePage(ME);
    advance(ABANDON_AFTER_MS);
    expect(state()).toBe("nominating"); // she's still here
    leavePage(HER);
    advance(ABANDON_AFTER_MS - 1);
    expect(state()).toBe("nominating");
    advance(1);
    expect(state()).toBe("idle");
  });

  it("a lobby nobody came to ends too", () => {
    join(ME);
    call(ME);
    leavePage(ME);
    advance(ABANDON_AFTER_MS);
    expect(state()).toBe("idle");
  });
});

describe("practice duel", () => {
  /** Both on the page, idle, a practice duel started by ME; the first game is forced. */
  function toPractice(game: "quickdraw" | "tug" = "quickdraw") {
    join(ME);
    join(HER);
    randoms = [game === "quickdraw" ? 0.1 : 0.9, 0.5];
    practice(ME);
    expect(state()).toBe("duel");
    expect(snap(ME).practice).toBe(true);
  }

  /**
   * A lobby with both on the page. The lobby deals the deck as soon as both
   * are here, so this one is reached while people() briefly lists a third
   * ticket, then the pair is back to two.
   */
  function toLobbyWithBoth() {
    join(ME);
    call(ME);
    people = [...people, { id: "guest", name: "Guest" }];
    join(HER);
    people = people.slice(0, 2);
    expect(state()).toBe("lobby");
    expect(snap(ME).people.every((p) => p.present)).toBe(true);
  }

  const noFilmSideEffects = () => {
    expect(prepared).toEqual([]);
    expect(screened).toEqual([]);
    expect(notified).toEqual([]);
  };

  it("starts from idle once both are on the night page", () => {
    join(ME);
    practice(ME);
    expect(state()).toBe("idle");
    expect(snap(ME).practice).toBe(false);
    join(HER);
    randoms = [0.9, 0.5];
    practice(HER);
    const s = lastSnap(ME);
    expect(s).toMatchObject({ state: "duel", practice: true, practiceResult: null, deck: null, choice: null, ticket: null });
    expect(s.duel).toMatchObject({ nominees: {}, wins: { [ME]: 0, [HER]: 0 }, paused: null, history: [] });
    expect(s.duel!.round).toMatchObject({ no: 1, game: "tug" });
    expect(lastSnap(HER).practice).toBe(true);
  });

  it("is ignored from a lobby she hasn't opened yet", () => {
    join(ME);
    call(ME);
    practice(ME);
    expect(state()).toBe("lobby");
    expect(snap(ME).practice).toBe(false);
  });

  it("starts from a lobby with both here", () => {
    toLobbyWithBoth();
    practice(HER);
    expect(state()).toBe("duel");
    expect(snap(ME)).toMatchObject({ practice: true, calledBy: ME });
  });

  it.each([
    ["choosing", async () => toChoosing()],
    ["nominating", async () => toNominating()],
    ["a real duel", async () => void (await toDuel())],
  ])("is ignored during %s", async (_label, go) => {
    await go();
    const before = night.snapshot(ME);
    practice(ME);
    expect(night.snapshot(ME)).toEqual(before);
    expect(snap(ME).practice).toBe(false);
  });

  it("is ignored on the ticket", async () => {
    await toChoosing();
    const a = deckIds()[0]!;
    swipeAll((_w, id) => (id === a ? "yes" : "no"));
    practice(ME);
    expect(state()).toBe("ticket");
    expect(snap(ME).practice).toBe(false);
  });

  it("a second request mid-practice doesn't restart it", () => {
    toPractice();
    const seq = round().seq;
    practice(HER);
    expect(round().seq).toBe(seq);
  });

  it("best of 3: the result shows, then the night goes back to idle, no film touched", () => {
    toPractice();
    winQuickdraw(HER);
    winQuickdraw(ME);
    winQuickdraw(ME);
    const s = lastSnap(HER);
    expect(s).toMatchObject({ state: "duel", practice: true, choice: null, ticket: null });
    expect(s.practiceResult).toEqual({ winner: ME, popcorn: HER, backAt: now + PRACTICE_RESULT_MS });
    expect(s.duel).toMatchObject({ wins: { [ME]: 2, [HER]: 1 }, round: null, paused: null });
    expect(s.duel!.history.map((h) => h.winner)).toEqual([HER, ME, ME]);
    advance(PRACTICE_RESULT_MS - 1);
    expect(state()).toBe("duel");
    advance(1);
    expect(lastSnap(ME)).toMatchObject({ state: "idle", practice: false, practiceResult: null, duel: null, nightId: null });
    advance(60_000);
    expect(state()).toBe("idle");
    noFilmSideEffects();
  });

  it("plays by the same rules: ties replay, tug counts, false starts lose", () => {
    toPractice("tug");
    let r = round();
    now = r.startsAt! + 5000;
    tap(ME, 40, true);
    tap(HER, 40, true);
    expect(snap(ME).duel!.history.at(-1)).toMatchObject({ winner: null, reason: "tie" });
    r = round();
    expect(r).toMatchObject({ no: 1, game: "tug" });
    now = r.startsAt! + 5000;
    randoms = [0.1, 0.5];
    tap(ME, 50, true);
    tap(HER, 30, true);
    expect(snap(ME).duel!.wins[ME]).toBe(1);
    expect(round()).toMatchObject({ no: 2, game: "quickdraw" });
    now = round().flashAt!;
    randoms = [0.1, 0.5];
    falseStart(ME);
    react(HER, 250);
    expect(snap(ME).duel!.history.at(-1)).toMatchObject({ winner: HER, reason: "false-start" });
    winQuickdraw(ME);
    expect(snap(ME).practiceResult).toMatchObject({ winner: ME, popcorn: HER });
    noFilmSideEffects();
  });

  it("a timeout decides a round", () => {
    toPractice();
    now = round().flashAt!;
    react(ME, 200);
    advance(QUICKDRAW_ANSWER_MS + 1);
    expect(snap(ME).duel!.history.at(-1)).toMatchObject({ winner: ME, reason: "timeout" });
  });

  it("someone leaving pauses it; 2 min away is a forfeit, then back to idle", () => {
    toPractice();
    leavePage(HER);
    expect(snap(ME).duel!.paused).not.toBeNull();
    advance(DUEL_FORFEIT_MS);
    expect(snap(ME).practiceResult).toMatchObject({ winner: ME, popcorn: HER });
    expect(snap(ME).duel!.history.at(-1)).toMatchObject({ reason: "forfeit" });
    advance(PRACTICE_RESULT_MS);
    expect(state()).toBe("idle");
    noFilmSideEffects();
  });

  it("a returning player resumes the paused round", () => {
    toPractice();
    leavePage(HER);
    expect(snap(ME).duel!.round).toBeNull();
    join(HER);
    expect(snap(ME).duel!.round).not.toBeNull();
    expect(snap(ME).practice).toBe(true);
  });

  it("either can stop it mid-round: leave or stop goes back to idle", () => {
    toPractice();
    leave(HER);
    expect(lastSnap(ME)).toMatchObject({ state: "idle", practice: false, duel: null });
    toPractice("tug");
    stopPractice(ME);
    expect(lastSnap(HER)).toMatchObject({ state: "idle", practice: false, duel: null });
    advance(DUEL_FORFEIT_MS + PRACTICE_RESULT_MS);
    expect(state()).toBe("idle");
    noFilmSideEffects();
  });

  it("stop does nothing outside a practice duel", async () => {
    join(ME);
    stopPractice(ME);
    expect(state()).toBe("idle");
    await toDuel();
    stopPractice(ME);
    expect(state()).toBe("duel");
  });

  it("from the lobby, leaving goes back to the lobby, which deals once both are here", async () => {
    toLobbyWithBoth();
    practice(ME);
    leave(HER);
    expect(state()).toBe("choosing");
    expect(snap(ME)).toMatchObject({ practice: false, calledBy: ME, nightId: "n1" });
    await flush();
    expect(snap(ME).deck).toHaveLength(DECK_SIZE);
  });

  it("from the lobby, the end goes back to the lobby (waiting again if she left)", () => {
    toLobbyWithBoth();
    practice(ME);
    winQuickdraw(ME);
    winQuickdraw(ME);
    leavePage(HER);
    advance(PRACTICE_RESULT_MS);
    expect(lastSnap(ME)).toMatchObject({ state: "lobby", practice: false, calledBy: ME, nightId: "n1", duel: null });
    expect(prepared).toEqual([]);
    expect(screened).toEqual([]);
  });

  it("rematch: a fresh duel from the result, still going back to where it came from", () => {
    toPractice();
    winQuickdraw(ME);
    winQuickdraw(ME);
    expect(snap(ME).practiceResult).not.toBeNull();
    randoms = [0.9, 0.5];
    practice(HER);
    const s = lastSnap(ME);
    expect(s).toMatchObject({ state: "duel", practice: true, practiceResult: null });
    expect(s.duel).toMatchObject({ wins: { [ME]: 0, [HER]: 0 }, history: [] });
    expect(s.duel!.round).toMatchObject({ no: 1, game: "tug" });
    now = round().startsAt! + 5000;
    randoms = [0.1, 0.5];
    tap(ME, 10, true);
    tap(HER, 30, true);
    winQuickdraw(HER);
    expect(snap(ME).practiceResult).toMatchObject({ winner: HER, popcorn: ME });
    stopPractice(ME); // Back
    expect(state()).toBe("idle");
    noFilmSideEffects();
  });

  it("a rematch never reuses a round seq, so a late answer from the last duel is ignored", () => {
    toPractice();
    const first = round().seq;
    winQuickdraw(ME);
    winQuickdraw(ME);
    const last = snap(ME).duel!.history.at(-1)!.seq;
    randoms = [0.9, 0.5];
    practice(ME);
    expect(round().seq).toBeGreaterThan(last);
    expect(round().seq).not.toBe(first);
    now = round().startsAt! + 1000;
    tap(HER, 5, false, first);
    expect(ropes(ME)).toHaveLength(0);
  });

  it("rematch needs both here", () => {
    toPractice();
    winQuickdraw(ME);
    winQuickdraw(ME);
    leavePage(HER);
    practice(ME);
    expect(snap(ME).practiceResult).not.toBeNull();
    advance(PRACTICE_RESULT_MS);
    expect(state()).toBe("idle");
  });

  it("Let's watch is ignored during it", () => {
    toPractice();
    call(ME);
    expect(state()).toBe("duel");
    expect(snap(ME).practice).toBe(true);
    noFilmSideEffects();
  });

  it("a practice nobody stays for is abandoned like any night", () => {
    toPractice();
    leavePage(ME);
    leavePage(HER);
    advance(ABANDON_AFTER_MS);
    expect(state()).toBe("idle");
    expect(snap(ME).practice).toBe(false);
  });
});
