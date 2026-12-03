import { beforeEach, describe, expect, it } from "vitest";
import type { GamesMove, GamesServerMessage, GamesState } from "../../shared/games-protocol.js";
import { AWAY_LIMIT_MS, COUNTDOWN_MS, createGames, type GameFinished, type Games, type GamesReject } from "../../server/games/session.js";
import { parseGamesMessage } from "../../server/games/messages.js";
import { seededRng } from "../../server/games/rng.js";
import { solve } from "../../server/games/twentyfour.js";

const ME = "anas";
const HER = "jinane";

let now: number;
let outbox: Record<string, GamesServerMessage[]>;
let finished: GameFinished[];
let games: Games;
let people: { id: string; name: string; role: "owner" | "partner" }[];

beforeEach(() => {
  now = 1_000_000;
  outbox = {};
  finished = [];
  people = [
    { id: ME, name: "Anas", role: "owner" },
    { id: HER, name: "Jinane", role: "partner" },
  ];
  games = createGames({
    now: () => now,
    random: seededRng(1),
    people: () => people,
    send: (conn, msg) => (outbox[conn] ??= []).push(msg),
    onFinished: (e) => finished.push(e),
  });
});

const conn = (id: string) => `c-${id}`;
const join = (id: string, c = conn(id)) => games.handle(id, c, { type: "games-join" });
const open = (id: string, game: "codebreaker" | "twentyfour" | "lastcloud") => games.handle(id, conn(id), { type: "games-open", game });
const ready = (id: string) => games.handle(id, conn(id), { type: "games-ready" });
const leave = (id: string) => games.handle(id, conn(id), { type: "games-leave" });
const rematch = (id: string) => games.handle(id, conn(id), { type: "games-rematch" });
const move = (id: string, m: GamesMove) => games.handle(id, conn(id), { type: "games-move", move: m });
const last = (id: string, c = conn(id)): GamesState => {
  const states = (outbox[c] ?? []).filter((m) => m.type === "games-state");
  const m = states.at(-1);
  if (!m || m.type !== "games-state") throw new Error(`no state for ${c}`);
  return m.games;
};
const afterCountdown = () => (now += COUNTDOWN_MS);
const expectReject = (r: GamesReject | null, code: string) => expect(r).toMatchObject({ code });

/** Both on the page, `game` opened by ME, HER ready, countdown over. */
function playing(game: "codebreaker" | "twentyfour" | "lastcloud") {
  join(ME);
  join(HER);
  expect(open(ME, game)).toBeNull();
  expect(ready(HER)).toBeNull();
  afterCountdown();
}

describe("presence and the ready step", () => {
  it("waiting while she isn't on the page; ready once she is; the opener is ready already", () => {
    join(ME);
    expect(open(ME, "lastcloud")).toBeNull();
    expect(last(ME).session).toMatchObject({ phase: "waiting", game: "lastcloud", ready: [ME] });
    expect(last(ME).people.find((p) => p.id === HER)).toMatchObject({ here: false, name: "Jinane", role: "partner" });
    join(HER);
    expect(last(HER).session).toMatchObject({ phase: "ready", ready: [ME] });
    expect(last(ME).people.find((p) => p.id === HER)!.here).toBe(true);
  });

  it("both ready → playing after a countdown; moves before it are refused", () => {
    join(ME);
    join(HER);
    open(ME, "lastcloud");
    ready(HER);
    const s = last(ME).session!;
    expect(s.phase).toBe("playing");
    expect(s.startsAt).toBe(now + COUNTDOWN_MS);
    expect(s.board).toMatchObject({ game: "lastcloud", rows: [1, 3, 5, 7], turn: HER });
    expectReject(move(HER, { kind: "take", row: 0, count: 1 }), "WRONG_PHASE");
    afterCountdown();
    expect(move(HER, { kind: "take", row: 0, count: 1 })).toBeNull();
  });

  it("each sees the other's ready state", () => {
    join(ME);
    join(HER);
    open(HER, "codebreaker");
    expect(last(ME).session!.ready).toEqual([HER]);
    expect(last(HER).session!.ready).toEqual([HER]);
  });

  it("leaving the page drops a ready mark and goes back to waiting", () => {
    join(ME);
    join(HER);
    open(ME, "twentyfour");
    games.disconnect(HER, conn(HER));
    expect(last(ME).session).toMatchObject({ phase: "waiting", ready: [ME] });
  });

  it("opening needs you on the page, a partner, and no game on", () => {
    expectReject(open(ME, "lastcloud"), "NOT_HERE");
    people = [people[0]!];
    join(ME);
    expectReject(open(ME, "lastcloud"), "NO_PARTNER");
    people = [
      { id: ME, name: "Anas", role: "owner" },
      { id: HER, name: "Jinane", role: "partner" },
    ];
    playing("lastcloud");
    expectReject(open(HER, "codebreaker"), "BUSY");
  });

  it("the opener may switch games while she hasn't said ready", () => {
    join(ME);
    join(HER);
    open(ME, "lastcloud");
    expect(open(ME, "codebreaker")).toBeNull();
    expect(last(HER).session!.game).toBe("codebreaker");
  });

  it("moves, ready and leave without a game are refused, never ignored", () => {
    join(ME);
    expectReject(move(ME, { kind: "pass" }), "NOT_IN_GAME");
    expectReject(ready(ME), "NOT_IN_GAME");
    expectReject(leave(ME), "NOT_IN_GAME");
    expectReject(rematch(ME), "NOT_IN_GAME");
    expectReject(games.handle("stranger", "x", { type: "games-join" }), "NOT_A_PLAYER");
  });

  it("a person's every games-page socket gets the state", () => {
    join(ME, "a");
    join(ME, "b");
    join(HER);
    open(HER, "lastcloud");
    expect(last(ME, "a").session!.game).toBe("lastcloud");
    expect(last(ME, "b").session!.game).toBe("lastcloud");
  });
});

describe("projection: each person sees only what they may", () => {
  it("never sends the opponent's code while the game is on; both codes once it is over", () => {
    playing("codebreaker");
    expect(move(ME, { kind: "set-code", code: [0, 1, 2, 3] })).toBeNull();
    expect(move(HER, { kind: "set-code", code: [5, 5, 4, 4] })).toBeNull();
    for (const [viewer, mine, theirs] of [[ME, [0, 1, 2, 3], [5, 5, 4, 4]], [HER, [5, 5, 4, 4], [0, 1, 2, 3]]] as const) {
      const all = (outbox[conn(viewer)] ?? []).map((m) => JSON.stringify(m));
      for (const text of all) expect(text.includes(JSON.stringify(theirs)), `${viewer} saw the other code`).toBe(false);
      const b = last(viewer).session!.board!;
      expect(b).toMatchObject({ game: "codebreaker", phase: "guessing", mySecret: mine, revealed: null, codeSet: [ME, HER] });
    }
    // ME cracks it in one: over, both codes revealed
    expect(move(ME, { kind: "guess", code: [5, 5, 4, 4] })).toBeNull();
    const b = last(HER).session!.board!;
    expect(b).toMatchObject({ phase: "over", revealed: { [ME]: [0, 1, 2, 3], [HER]: [5, 5, 4, 4] } });
  });

  it("while setting, the other only learns that the code is set", () => {
    playing("codebreaker");
    move(ME, { kind: "set-code", code: [1, 2, 3, 4] });
    const b = last(HER).session!.board!;
    expect(b).toMatchObject({ mySecret: null, codeSet: [ME], phase: "setting" });
    expect(JSON.stringify(last(HER))).not.toContain("[1,2,3,4]");
  });

  it("the test hook peeks the opponent's code only on request (the server wires it only in e2e mode)", () => {
    playing("codebreaker");
    move(ME, { kind: "set-code", code: [0, 1, 2, 3] });
    move(HER, { kind: "set-code", code: [5, 5, 4, 4] });
    expect(games.testPeek(ME)).toEqual([5, 5, 4, 4]);
    expect(parseGamesMessage(JSON.stringify({ type: "games-test", action: "peek" }))).toMatchObject({ ok: false, code: "UNKNOWN" });
    expect(parseGamesMessage(JSON.stringify({ type: "games-test", action: "peek" }), true)).toMatchObject({ ok: true });
  });
});

describe("turn order and moves", () => {
  it("Last cloud: wrong turn and bad moves come back as rejections with a reason", () => {
    playing("lastcloud"); // ME opened: HER starts
    expectReject(move(ME, { kind: "take", row: 3, count: 1 }), "WRONG_TURN");
    expectReject(move(HER, { kind: "take", row: 0, count: 2 }), "BAD_MOVE");
    expectReject(move(HER, { kind: "guess", code: [0, 0, 0, 0] }), "BAD_MOVE");
    expect(move(HER, { kind: "take", row: 3, count: 7 })).toBeNull();
    expect(last(ME).session!.board).toMatchObject({ rows: [1, 3, 5, 0], turn: ME });
  });

  it("a full Last cloud game: the one who takes the last cloud loses; onFinished fires once", () => {
    playing("lastcloud");
    move(HER, { kind: "take", row: 0, count: 1 });
    move(ME, { kind: "take", row: 1, count: 3 });
    move(HER, { kind: "take", row: 2, count: 5 });
    move(ME, { kind: "take", row: 3, count: 7 });
    const s = last(HER).session!;
    expect(s).toMatchObject({ phase: "over", winner: HER, tally: { [ME]: 0, [HER]: 1 } });
    expect(finished).toEqual([{ game: "lastcloud", winner: HER, loser: ME, match: 1, at: now, duel: null, forfeit: false }]);
    expectReject(move(HER, { kind: "take", row: 0, count: 1 }), "WRONG_PHASE");
  });

  it("Twenty-four: a seeded deal is the same for both; a right answer scores", () => {
    games.testSeed(42);
    playing("twentyfour");
    const b = last(ME).session!.board!;
    if (b.game !== "twentyfour") throw new Error("not twentyfour");
    expect(last(HER).session!.board).toMatchObject({ numbers: b.numbers });
    expectReject(move(ME, { kind: "submit", expr: "1 + 1" }), "BAD_MOVE");
    expect(move(HER, { kind: "submit", expr: solve(b.numbers)! })).toBeNull();
    expect(last(ME).session!.board).toMatchObject({ points: { [ME]: 0, [HER]: 1 }, round: 2 });
  });

  it("the same seed gives the same first deal", () => {
    games.testSeed(42);
    playing("twentyfour");
    const first = (last(ME).session!.board as { numbers: number[] }).numbers;
    leave(ME);
    leave(HER);
    games.testSeed(42);
    open(ME, "twentyfour");
    ready(HER);
    expect((last(ME).session!.board as { numbers: number[] }).numbers).toEqual(first);
  });
});

describe("leaving, rematch", () => {
  it("one leaves: the other sees who left; the leaver is back at the chooser", () => {
    playing("codebreaker");
    leave(HER);
    expect(last(ME).session).toMatchObject({ phase: "left", leftBy: HER });
    expect(last(HER).session).toBeNull();
    expectReject(move(HER, { kind: "set-code", code: [0, 0, 0, 0] }), "NOT_IN_GAME");
    leave(ME); // "back to the games"
    expect(last(ME).session).toBeNull();
  });

  it("a new game replaces a left one", () => {
    playing("codebreaker");
    leave(HER);
    expect(open(ME, "lastcloud")).toBeNull();
    expect(last(HER).session).toMatchObject({ game: "lastcloud", phase: "ready" });
  });

  it("away from the page mid-game: the game waits, then counts as leaving after the limit", () => {
    playing("lastcloud");
    games.disconnect(HER, conn(HER));
    expect(last(ME).session!.phase).toBe("playing");
    expect(last(ME).people.find((p) => p.id === HER)!.here).toBe(false);
    now += AWAY_LIMIT_MS - 1;
    games.tick();
    expect(last(ME).session!.phase).toBe("playing");
    join(HER); // back in time
    now += AWAY_LIMIT_MS;
    games.tick();
    expect(last(ME).session!.phase).toBe("playing");
    games.disconnect(HER, conn(HER));
    now += AWAY_LIMIT_MS;
    games.tick();
    expect(last(ME).session).toMatchObject({ phase: "left", leftBy: HER });
  });

  it("rematch needs both; Last cloud's first player alternates; the tally adds up", () => {
    playing("lastcloud"); // HER first
    move(HER, { kind: "take", row: 0, count: 1 });
    move(ME, { kind: "take", row: 1, count: 3 });
    move(HER, { kind: "take", row: 2, count: 5 });
    move(ME, { kind: "take", row: 3, count: 7 }); // ME loses
    expectReject(ready(ME), "WRONG_PHASE");
    expect(rematch(ME)).toBeNull();
    expect(last(HER).session).toMatchObject({ phase: "over", ready: [ME] });
    expect(rematch(HER)).toBeNull();
    const s = last(ME).session!;
    expect(s).toMatchObject({ phase: "playing", match: 2, tally: { [HER]: 1, [ME]: 0 }, board: { turn: ME, first: ME } });
    expectReject(rematch(ME), "WRONG_PHASE");
  });
});

describe("duel mode: tonight's film at stake", () => {
  const FILMS = {
    [ME]: { id: "f1", name: "Heat", year: 1995, posterUrl: null },
    [HER]: { id: "f2", name: "Amélie", year: 2001, posterUrl: "/p/f2" },
  };
  const duel = (game: "codebreaker" | "twentyfour" | "lastcloud" = "lastcloud", opener = ME) =>
    games.startDuel({ id: "n1:duel1", game, opener, films: FILMS });

  /** Both here, the duel started, both ready, countdown over. */
  function duelPlaying(game: "codebreaker" | "twentyfour" | "lastcloud" = "lastcloud") {
    join(ME);
    join(HER);
    duel(game);
    expect(ready(ME)).toBeNull();
    expect(ready(HER)).toBeNull();
    afterCountdown();
    expect(last(ME).session!.phase).toBe("playing");
  }

  /** ME is the opener, so HER moves first; ME takes the last cloud and loses. */
  function herWinsLastCloud() {
    move(HER, { kind: "take", row: 0, count: 1 });
    move(ME, { kind: "take", row: 1, count: 3 });
    move(HER, { kind: "take", row: 2, count: 5 });
    move(ME, { kind: "take", row: 3, count: 7 });
  }

  it("the night starts it: nobody is ready yet, both films are shown to both", () => {
    join(ME);
    duel();
    const s = last(ME).session!;
    expect(s).toMatchObject({ game: "lastcloud", phase: "waiting", ready: [], openedBy: ME, duel: { films: FILMS, away: null, forfeit: false } });
    join(HER);
    expect(last(HER).session).toMatchObject({ phase: "ready", ready: [], duel: { films: FILMS } });
    ready(HER);
    expect(last(ME).session).toMatchObject({ phase: "ready", ready: [HER] });
    ready(ME);
    expect(last(ME).session).toMatchObject({ phase: "playing", startsAt: now + COUNTDOWN_MS, board: { turn: HER } });
  });

  it("replaces a game for fun that was on; a new game can't be opened over it", () => {
    playing("codebreaker");
    duel();
    expect(last(HER).session).toMatchObject({ game: "lastcloud", phase: "ready", duel: { films: FILMS } });
    expectReject(open(ME, "codebreaker"), "BUSY");
    ready(ME);
    ready(HER);
    expectReject(open(HER, "twentyfour"), "BUSY");
  });

  it("the winner is reported with the duel id; no rematch, so the result can't be replayed", () => {
    duelPlaying();
    herWinsLastCloud();
    expect(finished).toEqual([{ game: "lastcloud", winner: HER, loser: ME, match: 1, at: now, duel: "n1:duel1", forfeit: false }]);
    expect(last(ME).session).toMatchObject({ phase: "over", winner: HER, duel: { films: FILMS, forfeit: false } });
    expectReject(rematch(ME), "WRONG_PHASE");
    expectReject(rematch(HER), "WRONG_PHASE");
    expect(last(ME).session!.phase).toBe("over");
    expect(finished).toHaveLength(1);
  });

  it("the loser can't make themselves the winner: moves after the end are refused", () => {
    duelPlaying();
    herWinsLastCloud();
    expectReject(move(ME, { kind: "take", row: 0, count: 1 }), "WRONG_PHASE");
    expect(finished.map((f) => f.winner)).toEqual([HER]);
  });

  it("leaving mid-game is refused: the duel waits for you instead", () => {
    duelPlaying();
    expectReject(leave(HER), "WRONG_PHASE");
    expect(last(ME).session!.phase).toBe("playing");
    expect(finished).toEqual([]);
  });

  it("away mid-game: back within 2 minutes, the game goes on", () => {
    duelPlaying();
    games.disconnect(HER, conn(HER));
    expect(last(ME).session!.duel!.away).toEqual({ who: HER, forfeitAt: now + AWAY_LIMIT_MS });
    now += AWAY_LIMIT_MS - 1;
    games.tick();
    join(HER);
    expect(last(ME).session).toMatchObject({ phase: "playing", duel: { away: null } });
    now += AWAY_LIMIT_MS;
    games.tick();
    expect(last(ME).session!.phase).toBe("playing");
    expect(finished).toEqual([]);
  });

  it("away for 2 minutes mid-game while the other is here: the other wins by forfeit", () => {
    duelPlaying();
    games.disconnect(HER, conn(HER));
    now += AWAY_LIMIT_MS;
    games.tick();
    expect(finished).toEqual([{ game: "lastcloud", winner: ME, loser: HER, match: 1, at: now, duel: "n1:duel1", forfeit: true }]);
    expect(last(ME).session).toMatchObject({ phase: "left", leftBy: HER, winner: ME, duel: { forfeit: true } });
    join(HER); // the one who left sees how it ended, not the chooser
    expect(last(HER).session).toMatchObject({ phase: "left", leftBy: HER, winner: ME });
    games.tick();
    expect(finished).toHaveLength(1);
  });

  it("both away: nobody forfeits and the duel is kept", () => {
    duelPlaying();
    games.disconnect(HER, conn(HER));
    games.disconnect(ME, conn(ME));
    now += AWAY_LIMIT_MS * 5;
    games.tick();
    expect(finished).toEqual([]);
    join(ME);
    expect(last(ME).session).toMatchObject({ phase: "playing", duel: { away: { who: HER } } });
  });

  it("a ready mark is dropped when that person leaves the page", () => {
    join(ME);
    join(HER);
    duel();
    ready(ME);
    games.disconnect(ME, conn(ME));
    expect(last(HER).session).toMatchObject({ phase: "waiting", ready: [] });
  });

  it("after the result each dismisses it (back to the chooser); the other still sees it", () => {
    duelPlaying();
    herWinsLastCloud();
    expect(leave(ME)).toBeNull();
    expect(last(ME).session).toBeNull();
    expect(last(HER).session).toMatchObject({ phase: "over", winner: HER });
    expectReject(rematch(ME), "NOT_IN_GAME");
    expect(open(ME, "codebreaker")).toBeNull(); // a game for fun afterwards
    expect(last(HER).session).toMatchObject({ game: "codebreaker", duel: null });
  });

  it("the night calls off an undecided duel; a decided one stays to be seen", () => {
    join(ME);
    duel();
    games.endDuel("other");
    expect(last(ME).session).not.toBeNull();
    games.endDuel("n1:duel1");
    expect(last(ME).session).toBeNull();
    duelPlaying();
    herWinsLastCloud();
    games.endDuel("n1:duel1");
    expect(last(ME).session).toMatchObject({ phase: "over" });
  });

  it("a game for fun never reports a duel", () => {
    playing("lastcloud");
    herWinsLastCloud();
    expect(finished[0]).toMatchObject({ duel: null, forfeit: false });
  });

  it("the seed hook applies to the duel's deal too", () => {
    games.testSeed(42);
    duelPlaying("twentyfour");
    const a = (last(ME).session!.board as { numbers: number[] }).numbers;
    games.endDuel("n1:duel1");
    games.testSeed(42);
    playing("twentyfour");
    expect(a).toEqual((last(ME).session!.board as { numbers: number[] }).numbers);
  });

  it("the e2e hook message for the duel's game parses only in e2e mode", () => {
    const m = JSON.stringify({ type: "games-test", action: "duel-game", game: "twentyfour" });
    expect(parseGamesMessage(m)).toMatchObject({ ok: false, code: "UNKNOWN" });
    expect(parseGamesMessage(m, true)).toEqual({ ok: true, test: { type: "games-test", action: "duel-game", game: "twentyfour" } });
    expect(parseGamesMessage(JSON.stringify({ type: "games-test", action: "duel-game", game: "chess" }), true)).toMatchObject({ ok: false });
  });
});

describe("message parsing", () => {
  const p = (v: unknown) => parseGamesMessage(JSON.stringify(v));
  it("takes the games messages and leaves the rest to the room", () => {
    expect(p({ type: "games-open", game: "codebreaker" })).toEqual({ ok: true, msg: { type: "games-open", game: "codebreaker" } });
    expect(p({ type: "games-move", move: { kind: "take", row: 1, count: 2 } })).toMatchObject({ ok: true });
    expect(p({ type: "games-move", move: { kind: "submit", expr: "1+2" } })).toMatchObject({ ok: true });
    expect(p({ type: "beat" })).toBeNull();
    expect(parseGamesMessage("not json")).toBeNull();
  });
  it("rejects malformed and unknown games messages with a code", () => {
    expect(p({ type: "games-open", game: "chess" })).toMatchObject({ ok: false, code: "BAD_MESSAGE", for: "games-open" });
    expect(p({ type: "games-move", move: { kind: "guess", code: [0, 1, 2] } })).toMatchObject({ ok: false, code: "BAD_MESSAGE" });
    expect(p({ type: "games-move", move: { kind: "take", row: 1, count: 0 } })).toMatchObject({ ok: false, code: "BAD_MESSAGE" });
    expect(p({ type: "games-dance" })).toMatchObject({ ok: false, code: "UNKNOWN", for: "games-dance" });
    expect(p({ type: "games-move", move: { kind: "submit", expr: "1".repeat(500) } })).toMatchObject({ ok: false });
  });
});
