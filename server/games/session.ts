// The mind games session: one game at a time for the two of you, played on
// the games page. Pure like the night: injected clock, random source and
// send(); server/index.ts routes messages, presence and a tick timer.
//
// Flow (shared/games-protocol.ts):
//   games-open{game}: the opener is ready at once; "waiting" while the other
//     isn't on the games page, "ready" once both are
//   games-ready from the other: both ready → "playing" after a 3 s countdown
//     (startsAt); moves before it are refused
//   a game decided → "over": winner, the tally of this sitting, and
//     onFinished({game, winner, loser, duel}): in duel mode the night takes
//     the winner's nominee as tonight's film
//   games-rematch from both → the same game again (Last cloud: the other
//     player starts)
//   games-leave → "left" for the other ("Jinane left the game"); the leaver is
//     back at the chooser; a second leave (or a new game) clears it
//
// Chosen here (documented and tested):
//   - presence = a socket that sent games-join; the opener must be on the page
//   - away from the page mid-game: the game waits; still away after
//     AWAY_LIMIT_MS → it counts as leaving
//   - a ready mark is dropped when that person leaves the page
//   - nobody on the page for AWAY_LIMIT_MS → the session is cleared
//   - Last cloud: the opener's partner moves first; rematches alternate
//
// Duel mode (startDuel, from the night when the nominees differ):
//   - the night picks the game and starts it; nobody is ready yet, both tap
//     "I'm ready" (a ready mark is dropped when that person leaves the page)
//   - no games-open over it, no rematch, no games-leave until it is decided
//   - away mid-game: the game waits; still away after AWAY_LIMIT_MS while the
//     other is here → "left", and the other wins by forfeit (onFinished with
//     forfeit: true); both away → it just waits
//   - nobody on the page: the duel is kept (the night decides when to drop it)
//   - once decided, each may dismiss the result (games-leave); the leaver of a
//     forfeit still sees it, so both know whose film it is
//   - onFinished carries the duel id, so a game for fun never touches the night

import type {
  CodebreakerView,
  DuelFilm,
  GameBoardView,
  GameId,
  GamesClientMessage,
  GamesMove,
  GamesPerson,
  GamesPhase,
  GamesRejectCode,
  GamesServerMessage,
  GamesSessionView,
  GamesState,
  LastCloudView,
  TwentyFourView,
} from "../../shared/games-protocol.js";
import * as cb from "./codebreaker.js";
import * as lc from "./lastcloud.js";
import * as tf from "./twentyfour.js";
import type { Rejection } from "./result.js";
import { seededRng, type Rng } from "./rng.js";

export const COUNTDOWN_MS = 3000;
export const AWAY_LIMIT_MS = 2 * 60_000;

export interface GamesPersonInfo {
  id: string;
  name: string;
  role: "owner" | "partner";
}

/** A game was decided. In duel mode the night makes the winner's nominee tonight's film. */
export interface GameFinished {
  game: GameId;
  winner: string;
  loser: string;
  /** games played in this sitting, from 1 */
  match: number;
  at: number;
  /** the night's duel id (duel mode), or null for a game for fun */
  duel: string | null;
  /** duel mode: the loser was away mid-game too long */
  forfeit: boolean;
}

/** What the night hands over to start a duel. */
export interface DuelStart {
  /** the night's id for this duel, echoed in GameFinished */
  id: string;
  game: GameId;
  /** Last cloud: the opener's partner moves first */
  opener: string;
  /** personId → their nominee */
  films: Record<string, DuelFilm>;
}

export interface GamesDeps {
  now: () => number;
  /** [0, 1) like Math.random */
  random: Rng;
  people: () => GamesPersonInfo[];
  /** send to one socket (connId) of the games page */
  send: (connId: string, msg: GamesServerMessage) => void;
  onFinished?: (e: GameFinished) => void;
}

type Board =
  | { game: "codebreaker"; s: cb.CodebreakerState }
  | { game: "twentyfour"; s: tf.TwentyFourState }
  | { game: "lastcloud"; s: lc.LastCloudState };

interface Session {
  game: GameId;
  phase: GamesPhase;
  openedBy: string;
  ready: Set<string>;
  startsAt: number | null;
  leftBy: string | null;
  match: number;
  tally: Record<string, number>;
  winner: string | null;
  board: Board | null;
  rng: Rng;
  /** Last cloud: who moved first in the last game */
  lastFirst: string | null;
  /** duel mode: the night's duel, and who has dismissed its result */
  duel: { id: string; films: Record<string, DuelFilm>; forfeit: boolean; dismissed: Set<string> } | null;
}

export type GamesReject = { code: GamesRejectCode; detail: string };

export function createGames(deps: GamesDeps) {
  const { now } = deps;
  /** personId → connIds on the games page */
  const presence = new Map<string, Set<string>>();
  const awaySince = new Map<string, number>();
  let nobodySince: number | null = null;
  let session: Session | null = null;
  /** test hook: the next game's random source */
  let nextSeed: number | null = null;

  const people = () => deps.people();
  const ids = () => people().map((p) => p.id);
  const isHere = (id: string) => (presence.get(id)?.size ?? 0) > 0;
  const bothHere = () => ids().length === 2 && ids().every(isHere);
  const partnerOf = (id: string) => ids().find((x) => x !== id) ?? null;
  const pair = () => ids() as unknown as readonly [string, string];

  // ---------- projection (per person) ----------
  function boardView(b: Board, viewer: string): GameBoardView {
    switch (b.game) {
      case "codebreaker": {
        const s = b.s;
        const v: CodebreakerView = {
          game: "codebreaker",
          phase: s.phase,
          mySecret: s.secrets[viewer] ? [...s.secrets[viewer]!] : null,
          codeSet: s.players.filter((p) => s.secrets[p]),
          guesses: Object.fromEntries(s.players.map((p) => [p, s.guesses[p]!.map((g) => ({ ...g, code: [...g.code] }))])),
          finished: Object.fromEntries(s.players.map((p) => [p, s.finishedAt[p] !== null])),
          cracked: { ...s.cracked },
          maxGuesses: cb.MAX_GUESSES,
          revealed: s.phase === "over" ? Object.fromEntries(s.players.map((p) => [p, [...(s.secrets[p] ?? [])]])) : null,
        };
        return v;
      }
      case "twentyfour": {
        const s = b.s;
        const v: TwentyFourView = {
          game: "twentyfour",
          round: s.round,
          numbers: [...s.numbers],
          passed: [...s.passed],
          points: { ...s.points },
          pointsToWin: tf.POINTS_TO_WIN,
          history: s.history.map((h) => ({ ...h, numbers: [...h.numbers] })),
        };
        return v;
      }
      case "lastcloud": {
        const s = b.s;
        const start = s.rows.map((r, i) => r + s.moves.filter((m) => m.row === i).reduce((a, m) => a + m.count, 0));
        const v: LastCloudView = {
          game: "lastcloud",
          rows: [...s.rows],
          startRows: start,
          turn: s.turn,
          first: s.first,
          moves: s.moves.map((m) => ({ ...m })),
          loser: s.loser,
        };
        return v;
      }
    }
  }

  function sessionView(viewer: string): GamesSessionView | null {
    const s = session;
    if (!s) return null;
    if (s.duel?.dismissed.has(viewer)) return null; // seen the duel's result: back at the chooser
    if (s.phase === "left" && s.leftBy === viewer && !s.duel) return null; // you left: back at the chooser
    return {
      game: s.game,
      phase: s.phase,
      openedBy: s.openedBy,
      ready: [...s.ready],
      startsAt: s.startsAt,
      leftBy: s.leftBy,
      match: s.match,
      tally: { ...s.tally },
      winner: s.winner,
      board: s.board ? boardView(s.board, viewer) : null,
      duel: s.duel && {
        films: Object.fromEntries(Object.entries(s.duel.films).map(([id, f]) => [id, { ...f }])),
        away: s.phase === "playing" ? awayView() : null,
        forfeit: s.duel.forfeit,
      },
    };
  }

  /** Mid-duel: who is away from the page and when they forfeit (the first to go). */
  function awayView(): { who: string; forfeitAt: number } | null {
    let found: { who: string; forfeitAt: number } | null = null;
    for (const id of ids()) {
      const since = awaySince.get(id);
      if (isHere(id) || since === undefined) continue;
      if (!found || since + AWAY_LIMIT_MS < found.forfeitAt) found = { who: id, forfeitAt: since + AWAY_LIMIT_MS };
    }
    return found;
  }

  function state(viewer: string): GamesState {
    const who = people().map((p): GamesPerson => ({ id: p.id, name: p.name, role: p.role, here: isHere(p.id) }));
    return { you: viewer, people: who, session: sessionView(viewer) };
  }

  function publish() {
    for (const [id, conns] of presence) {
      if (conns.size === 0) continue;
      const msg: GamesServerMessage = { type: "games-state", games: state(id), serverTime: now() };
      for (const c of conns) deps.send(c, msg);
    }
  }

  // ---------- the game ----------
  function newBoard(s: Session): Board {
    const players = pair();
    switch (s.game) {
      case "codebreaker":
        return { game: "codebreaker", s: cb.newCodebreaker(players) };
      case "twentyfour":
        return { game: "twentyfour", s: tf.newTwentyFour(players, s.rng) };
      case "lastcloud": {
        const first = s.lastFirst ? partnerOf(s.lastFirst)! : partnerOf(s.openedBy)!;
        s.lastFirst = first;
        return { game: "lastcloud", s: lc.newLastCloud(players, first) };
      }
    }
  }

  function start(s: Session) {
    s.phase = "playing";
    s.ready.clear();
    s.winner = null;
    s.startsAt = now() + COUNTDOWN_MS;
    s.board = newBoard(s);
  }

  function maybeStart() {
    const s = session;
    if (!s || !bothHere()) return;
    if (s.phase === "waiting") s.phase = "ready";
    if ((s.phase === "ready" || s.phase === "over") && ids().every((id) => s.ready.has(id))) {
      if (s.phase === "over") s.match++;
      start(s);
    }
  }

  function boardWinner(b: Board): string | null {
    return b.s.phase === "over" ? b.s.winner : null;
  }

  function applyMove(s: Session, by: string, move: GamesMove): Rejection | null {
    const b = s.board!;
    const wrongGame = { ok: false as const, code: "BAD_MOVE" as const, detail: "That move isn't part of this game." };
    let r;
    switch (b.game) {
      case "codebreaker":
        if (move.kind === "set-code") r = cb.setSecret(b.s, by, move.code);
        else if (move.kind === "guess") r = cb.guess(b.s, by, move.code);
        else return wrongGame;
        if (r.ok) b.s = r.state;
        break;
      case "twentyfour":
        if (move.kind === "submit") r = tf.submit(b.s, by, move.expr, s.rng);
        else if (move.kind === "pass") r = tf.pass(b.s, by, s.rng);
        else return wrongGame;
        if (r.ok) b.s = r.state;
        break;
      case "lastcloud":
        if (move.kind === "take") r = lc.take(b.s, by, move.row, move.count);
        else return wrongGame;
        if (r.ok) b.s = r.state;
        break;
    }
    return r.ok ? null : r;
  }

  function finish(s: Session, winner: string) {
    s.phase = "over";
    s.winner = winner;
    s.startsAt = null;
    s.tally[winner] = (s.tally[winner] ?? 0) + 1;
    s.ready.clear();
    emitFinished(s, winner, false);
  }

  function emitFinished(s: Session, winner: string, forfeit: boolean) {
    const e: GameFinished = { game: s.game, winner, loser: partnerOf(winner)!, match: s.match, at: now(), duel: s.duel?.id ?? null, forfeit };
    try {
      deps.onFinished?.(e);
    } catch {
      // a listener never breaks the game
    }
  }

  // ---------- messages ----------
  const no = (code: GamesRejectCode, detail: string): GamesReject => ({ code, detail });

  function open(by: string, game: GameId): GamesReject | null {
    if (ids().length !== 2) return no("NO_PARTNER", "Invite her first: the games are for two.");
    if (!isHere(by)) return no("NOT_HERE", "Open the games page first.");
    const s = session;
    if (s?.duel && s.phase !== "over" && s.phase !== "left") return no("BUSY", "Tonight's duel is on: the film is at stake.");
    if (s && !s.duel && (s.phase === "ready" || s.phase === "playing") && !(s.phase === "ready" && s.openedBy === by && s.ready.size < 2)) {
      return no("BUSY", "A game is already on.");
    }
    session = newSession(game, by, new Set([by]), null);
    maybeStart();
    return null;
  }

  function newSession(game: GameId, openedBy: string, ready: Set<string>, duel: Session["duel"]): Session {
    const rng = nextSeed !== null ? seededRng(nextSeed) : deps.random;
    nextSeed = null;
    return {
      game,
      phase: "waiting",
      openedBy,
      ready,
      startsAt: null,
      leftBy: null,
      match: 1,
      tally: Object.fromEntries(ids().map((id) => [id, 0])),
      winner: null,
      board: null,
      rng,
      lastFirst: null,
      duel,
    };
  }

  // ---------- duel mode (the night) ----------
  /** The night's duel: replaces whatever was on; nobody is ready yet. */
  function startDuel(d: DuelStart) {
    if (ids().length !== 2) return;
    const films = Object.fromEntries(Object.entries(d.films).map(([id, f]) => [id, { ...f }]));
    session = newSession(d.game, d.opener, new Set(), { id: d.id, films, forfeit: false, dismissed: new Set() });
    maybeStart();
    publish();
  }

  /** The night dropped this duel (left, abandoned): clear it unless it is already decided. */
  function endDuel(id: string) {
    const s = session;
    if (!s?.duel || s.duel.id !== id || s.phase === "over" || s.phase === "left") return;
    session = null;
    publish();
  }

  /** Duel mode: games-leave. Before the result it is refused; after, it dismisses the result for you. */
  function leaveDuel(s: Session & { duel: NonNullable<Session["duel"]> }, personId: string): GamesReject | null {
    if (s.phase !== "over" && s.phase !== "left") return no("WRONG_PHASE", "Tonight's film is at stake: the duel waits for you.");
    s.duel.dismissed.add(personId);
    if (ids().every((id) => s.duel.dismissed.has(id))) session = null;
    publish();
    return null;
  }

  function handle(personId: string, connId: string, msg: GamesClientMessage): GamesReject | null {
    if (!ids().includes(personId)) return no("NOT_A_PLAYER", "You're not one of the two.");
    if (msg.type === "games-join") {
      join(personId, connId);
      return null;
    }
    if (msg.type === "games-open") {
      const r = open(personId, msg.game);
      if (!r) publish();
      return r;
    }
    const s = session;
    const gone = s?.duel ? s.duel.dismissed.has(personId) : s?.phase === "left" && s.leftBy === personId;
    if (!s || gone) return no("NOT_IN_GAME", "There's no game on: choose one.");

    switch (msg.type) {
      case "games-ready":
        if (s.phase !== "ready" && s.phase !== "waiting") return no("WRONG_PHASE", "The game has already started.");
        s.ready.add(personId);
        maybeStart();
        publish();
        return null;
      case "games-rematch":
        if (s.duel) return no("WRONG_PHASE", "This duel decided tonight's film: no rematch.");
        if (s.phase !== "over") return no("WRONG_PHASE", "Finish this game first.");
        s.ready.add(personId);
        maybeStart();
        publish();
        return null;
      case "games-leave":
        if (s.duel) return leaveDuel(s as Session & { duel: NonNullable<Session["duel"]> }, personId);
        if (s.phase === "left" || s.phase === "waiting") session = null;
        else {
          s.phase = "left";
          s.leftBy = personId;
          s.ready.clear();
          s.startsAt = null;
        }
        publish();
        return null;
      case "games-move": {
        if (s.phase !== "playing" || !s.board) return no("WRONG_PHASE", s.phase === "over" ? "The game is over." : "The game hasn't started.");
        if (s.startsAt !== null && now() < s.startsAt) return no("WRONG_PHASE", "Wait for the countdown.");
        const r = applyMove(s, personId, msg.move);
        if (r) return { code: r.code, detail: r.detail };
        const w = boardWinner(s.board);
        if (w) finish(s, w);
        publish();
        return null;
      }
    }
  }

  // ---------- presence ----------
  function join(personId: string, connId: string) {
    let conns = presence.get(personId);
    if (!conns) presence.set(personId, (conns = new Set()));
    conns.add(connId);
    awaySince.delete(personId);
    nobodySince = null;
    maybeStart();
    publish();
  }

  function disconnect(personId: string, connId: string) {
    const conns = presence.get(personId);
    if (!conns?.delete(connId) || conns.size > 0) return;
    awaySince.set(personId, now());
    if (!ids().some(isHere)) nobodySince = now();
    const s = session;
    if (s && (s.phase === "ready" || s.phase === "waiting")) {
      if (personId !== s.openedBy || s.duel) s.ready.delete(personId);
      if (s.phase === "ready") s.phase = "waiting";
    }
    if (s && s.phase === "over") s.ready.delete(personId);
    publish();
  }

  function tick() {
    const t = now();
    const s = session;
    if (!s) return;
    const undecidedDuel = !!s.duel && s.phase !== "over" && s.phase !== "left";
    if (nobodySince !== null && t - nobodySince >= AWAY_LIMIT_MS && !undecidedDuel) {
      session = null;
      return;
    }
    if (s.phase === "playing") {
      for (const [id, since] of awaySince) {
        if (isHere(id) || t - since < AWAY_LIMIT_MS) continue;
        // a duel is forfeited only to someone who is here; both away, it waits
        const other = partnerOf(id);
        if (s.duel && (!other || !isHere(other))) continue;
        s.phase = "left";
        s.leftBy = id;
        s.startsAt = null;
        awaySince.delete(id);
        if (s.duel && other) {
          s.winner = other;
          s.duel.forfeit = true;
          s.tally[other] = (s.tally[other] ?? 0) + 1;
          emitFinished(s, other, true);
        }
        publish();
        return;
      }
    }
  }

  /** Someone has the games page open (the night keeps a duel alive while they play). */
  const anyoneHere = () => ids().some(isHere);

  // ---------- test hooks (wired only with OUR_CINEMA_E2E=1) ----------
  /** The opponent's Codebreaker code, for the e2e test that cracks it. */
  function testPeek(viewer: string): number[] | null {
    const b = session?.board;
    if (!b || b.game !== "codebreaker") return null;
    const theirs = b.s.secrets[cb.opponentOf(b.s, viewer)];
    return theirs ? [...theirs] : null;
  }
  /** The next game opened uses this seed for its deals. */
  function testSeed(seed: number) {
    nextSeed = seed;
  }

  return { handle, disconnect, tick, state, startDuel, endDuel, anyoneHere, testPeek, testSeed, phase: () => session?.phase ?? null };
}

export type Games = ReturnType<typeof createGames>;
