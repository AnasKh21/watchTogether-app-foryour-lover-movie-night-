// The night: from "Let's watch" to the film starting. Pure state machine like
// the room: injected clock, random, send() and library hooks; server/index.ts
// only routes messages, presence and a tick timer.
//
// Approved flow:
//   idle → "Let's watch" → lobby {calledBy}; the partner gets a push
//     (not again for a second call by the same person within 60 s)
//   lobby: both on the night page → choosing; either may leave → idle
//   choosing: Film Match deck, ≤ 20 films (ready ones preferred, shuffled);
//     private no/yes/cuddle swipes; ends when both swiped every card or
//     either taps Done (unswiped = no)
//   result: 1 match → that film; 2+ → nominate among the matches; 0 → nominate
//     from the deck; same nominee → that film, different → duel
//   duel ("the winner of the games chooses the film"): a mind game picked by
//     the night (Codebreaker → Twenty-four → Last cloud, in turn across
//     nights) is started on the games page in duel mode (deps.mindDuel); its
//     winner, reported by the server's games session (never by a phone),
//     makes their nominee tonight's film → ticket. One result per duel: a
//     second report, a stale duel or a game for fun is ignored
//   ticket: prepare the film, report progress; ready + both here → curtain
//   curtain (5 s, committed: the phones move to the sync page) → startScreening
//   leave by either at any point before screening → idle (an undecided mind
//     duel is called off on the games page too)
//   practice duel: from idle or the lobby with both on the night page, either
//     may play the reflex duel with no films at stake: first to 2 round wins;
//     each round is quickdraw or tug at random; a tie / double false start
//     replays the round (same game); no ticket. The result shows for a few
//     seconds (rematch possible), then the night goes back to where it came
//     from; leave/stop does that at any time
//
// Chosen here (documented and tested):
//   - presence = at least one socket that sent night-join; the sync page's
//     sockets don't count. During a mind duel the games page counts too (for
//     the 30 min abandon rule only)
//   - mind duel, someone leaves mid-game: the games session's rule (away
//     2 min while the other is there → they forfeit), reported like a win
//   - Last cloud's opener (the other moves first) is picked at random
//   - practice: a player who leaves mid-round voids the round unless their
//     answer is already in (quickdraw) or tapping is over (tug); the duel
//     pauses and the round is replayed when they return; still gone after
//     2 min → they forfeit the duel
//   - quickdraw: a reaction under 100 ms, or one reported more than 1 s before
//     the flash by the server clock, counts as a false start
//   - tug: a count above 20 taps/s since the start (+4 taps slack) is junk and
//     ignored; a junk final counts as final with the last good count
//   - nobody on the night page for 30 min → the night ends (idle)
//   - "Let's watch" during screening starts a new night; reset() is for the
//     server when the room's screening ends

import type {
  DuelGame,
  DuelView,
  NightChoice,
  NightClientMessage,
  NightFilm,
  NightResult,
  NightServerMessage,
  NightSnapshot,
  NightState,
  PracticeResult,
  PrepState,
  RoundOutcome,
  RoundReason,
  SwipeVote,
} from "../../shared/night-protocol.js";
import { GAME_IDS, type DuelFilm, type GameId } from "../../shared/games-protocol.js";
import { emitMetric, type NightMetricsEvent, type OnMetricsEvent } from "../metrics/events.js";

export const CALL_RENOTIFY_MS = 60_000;
export const DECK_SIZE = 20;
export const DUEL_WINS_NEEDED = 2;
export const ROUND_LEAD_MS = 3000;
export const QUICKDRAW_MIN_DELAY_MS = 1500;
export const QUICKDRAW_MAX_DELAY_MS = 4500;
export const QUICKDRAW_ANSWER_MS = 5000;
export const MIN_REACTION_MS = 100;
export const EARLY_REPORT_SLACK_MS = 1000;
export const TUG_COUNTDOWN_MS = 3000;
export const TUG_DURATION_MS = 10_000;
export const TUG_MAX_TAPS_PER_S = 20;
export const TUG_SLACK_TAPS = 4;
export const TUG_FINAL_GRACE_MS = 2000;
export const DUEL_FORFEIT_MS = 2 * 60_000;
export const CURTAIN_MS = 5000;
export const ABANDON_AFTER_MS = 30 * 60_000;
export const PRACTICE_RESULT_MS = 8000;

export interface Notification {
  title: string;
  body: string;
  url: string;
  tag: string;
}

export interface PrepStatus {
  prepState: PrepState;
  /** 0..100 while preparing */
  progress: number | null;
}

/** A mind duel for the games page (server/games/session.ts startDuel). */
export interface MindDuelStart {
  /** echoed back with the result, so a stale or unrelated game can't decide this night */
  id: string;
  game: GameId;
  /** Last cloud: the opener's partner moves first */
  opener: string;
  /** personId → their nominee */
  films: Record<string, DuelFilm>;
}

/** The games session's verdict on a mind duel (GameFinished from server/games/session.ts). */
export interface MindDuelResult {
  duel: string | null;
  game: GameId;
  winner: string;
  forfeit: boolean;
}

export interface NightDeps {
  now: () => number;
  /** [0, 1) like Math.random */
  random: () => number;
  people: () => { id: string; name: string }[];
  send: (personId: string, msg: NightServerMessage) => void;
  /** the library catalogue (only id, name, year, posterUrl, prepState are used) */
  films: () => Promise<NightFilm[]> | NightFilm[];
  /** queue the film's preparation (idempotent) */
  prepare: (filmId: string) => Promise<{ ok: boolean; reason?: string } | void> | { ok: boolean; reason?: string } | void;
  /** the film's prep state right now (polled on tick while on the ticket) */
  prepStatus: (filmId: string) => PrepStatus | null;
  notify: (personId: string, n: Notification) => unknown;
  /** hand the film to the room, with this night's id (the room keeps a copy for its metrics) */
  startScreening: (filmId: string, nightId: string | null) => void;
  newId?: () => string;
  /** metrics log (server/metrics): best-effort, never throws into the night */
  onEvent?: OnMetricsEvent;
  /** the games page: start / call off a mind duel; is anyone playing there */
  mindDuel?: {
    start: (d: MindDuelStart) => void;
    cancel: (id: string) => void;
    anyoneHere?: () => boolean;
  };
}

interface Draw {
  falseStart: boolean;
  reactionMs: number | null;
}

interface Round {
  seq: number;
  no: number;
  game: DuelGame;
  readyAt: number;
  flashAt: number | null;
  startsAt: number | null;
  endsAt: number | null;
  deadline: number;
  draws: Map<string, Draw>;
  taps: Map<string, number>;
  finals: Set<string>;
}

interface Duel {
  nominees: Record<string, string>;
  wins: Record<string, number>;
  round: Round | null;
  paused: { since: number; game: DuelGame } | null;
  no: number;
  seq: number;
  history: RoundOutcome[];
  /** a film night's duel: a mind game on the games page (null in practice) */
  mind: { id: string; game: GameId; winner: string | null; forfeit: boolean } | null;
}

/** A practice duel and where the night was when it started. */
interface Practice {
  from: "idle" | "lobby";
  nightId: string | null;
  calledBy: string | null;
  result: PracticeResult | null;
}

interface Ticket {
  filmId: string;
  prepState: PrepState | "unknown";
  progress: number | null;
  error: string | null;
}

export function createNight(deps: NightDeps) {
  const { now, send } = deps;
  const newId = deps.newId ?? (() => Math.random().toString(36).slice(2, 10));

  /** personId → ids of their sockets on the night page */
  const presence = new Map<string, Set<string>>();
  const lastNotified = new Map<string, number>();
  let allGoneSince: number | null = now();

  let state: NightState = "idle";
  let nightId: string | null = null;
  let calledBy: string | null = null;
  let deck: NightFilm[] | null = null;
  let deckError: string | null = null;
  let votes = new Map<string, Map<string, SwipeVote>>();
  let result: NightResult | null = null;
  let nominations: Map<string, string> | null = null;
  let duel: Duel | null = null;
  let choice: NightChoice | null = null;
  let ticket: Ticket | null = null;
  let curtainUntil: number | null = null;
  let practice: Practice | null = null;
  /** round seqs never repeat (rematches, new nights): a late answer can't land in a new round */
  let roundSeq = 0;
  /** mind duels started so far (the rotation of games across nights) */
  let mindDuels = 0;
  /** e2e test hook: the next mind duel's game */
  let nextMindGame: GameId | null = null;

  const metric = (e: NightMetricsEvent) => emitMetric(deps.onEvent, { at: now(), nightId, ...e });

  // ---------- people ----------
  const ids = () => deps.people().map((p) => p.id);
  const isPerson = (id: string) => ids().includes(id);
  const isPresent = (id: string) => (presence.get(id)?.size ?? 0) > 0;
  const bothPresent = () => ids().length === 2 && ids().every(isPresent);
  const partnerOf = (id: string) => ids().find((x) => x !== id) ?? null;
  const nameOf = (id: string) => deps.people().find((p) => p.id === id)?.name ?? "Someone";

  // ---------- snapshots ----------
  function duelView(): DuelView | null {
    if (!duel) return null;
    const r = duel.round;
    return {
      nominees: { ...duel.nominees },
      mind: duel.mind && { game: duel.mind.game, winner: duel.mind.winner, forfeit: duel.mind.forfeit },
      wins: { ...duel.wins },
      round: r && {
        seq: r.seq,
        no: r.no,
        game: r.game,
        readyAt: r.readyAt,
        flashAt: r.flashAt,
        startsAt: r.startsAt,
        endsAt: r.endsAt,
        deadline: r.deadline,
        answered: r.game === "quickdraw" ? [...r.draws.keys()] : [...r.finals],
      },
      paused: duel.paused && {
        since: duel.paused.since,
        waitingFor: ids().filter((id) => !isPresent(id)),
        forfeitAt: duel.paused.since + DUEL_FORFEIT_MS,
      },
      history: duel.history.map((h) => ({ ...h })),
    };
  }

  function snapshot(viewer: string): NightSnapshot {
    const mine = votes.get(viewer);
    const both = nominations !== null && ids().every((id) => nominations!.has(id));
    return {
      state,
      nightId,
      people: deps.people().map((p) => ({ id: p.id, name: p.name, present: isPresent(p.id) })),
      calledBy,
      deck: deck && deck.map((f) => ({ ...f })),
      deckError,
      myVotes: mine ? Object.fromEntries(mine) : {},
      votedCount: Object.fromEntries(ids().map((id) => [id, votes.get(id)?.size ?? 0])),
      result: result && { ...result, matches: result.matches.map((m) => ({ ...m, cuddles: [...m.cuddles] })), pool: [...result.pool] },
      nominations: nominations && {
        mine: nominations.get(viewer) ?? null,
        done: [...nominations.keys()],
        revealed: both ? Object.fromEntries(nominations) : null,
      },
      practice: practice !== null,
      practiceResult: practice?.result ? { ...practice.result } : null,
      duel: duelView(),
      choice: choice && { ...choice },
      ticket: ticket && { ...ticket, film: deck?.find((f) => f.id === ticket!.filmId) ?? null },
      curtainUntil,
    };
  }

  function publish() {
    for (const id of ids()) if (isPresent(id)) send(id, { type: "night", night: snapshot(id), serverTime: now() });
  }

  // ---------- idle / lobby ----------
  function reset() {
    if (state === "duel" && duel?.mind && duel.mind.winner === null) {
      const id = duel.mind.id;
      try {
        deps.mindDuel?.cancel(id); // the games page drops the undecided duel too
      } catch {
        // the night moves on regardless
      }
    }
    state = "idle";
    nightId = null;
    calledBy = null;
    deck = null;
    deckError = null;
    votes = new Map();
    result = null;
    nominations = null;
    duel = null;
    choice = null;
    ticket = null;
    curtainUntil = null;
    practice = null;
  }

  function ring(by: string) {
    const to = partnerOf(by);
    if (!to) return;
    const last = lastNotified.get(by);
    if (last !== undefined && now() - last < CALL_RENOTIFY_MS) return;
    lastNotified.set(by, now());
    try {
      const r = deps.notify(to, {
        title: `${nameOf(by)} wants to watch a film with you! 🍿`,
        body: "Tap to join the lobby",
        url: "/night.html",
        tag: "lets-watch",
      });
      if (r instanceof Promise) r.catch(() => {});
    } catch {
      // a failed push never blocks the night
    }
  }

  function call(by: string) {
    if (ids().length !== 2) return;
    if (state === "idle" || state === "screening") {
      reset();
      nightId = newId();
      state = "lobby";
      calledBy = by;
      ring(by);
      if (bothPresent()) startChoosing();
      return publish();
    }
    if (state === "lobby") ring(by); // ring again (after the 60 s quiet time)
  }

  // ---------- choosing ----------
  function shuffle<T>(list: T[]): T[] {
    const a = [...list];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(deps.random() * (i + 1));
      [a[i], a[j]] = [a[j]!, a[i]!];
    }
    return a;
  }

  function startChoosing() {
    state = "choosing";
    deck = null;
    deckError = null;
    votes = new Map();
    const forNight = nightId;
    const fresh = () => nightId === forNight && state === "choosing";
    Promise.resolve()
      .then(() => deps.films())
      .then(
        (films) => {
          if (!fresh()) return;
          const ready = shuffle(films.filter((f) => f.prepState === "ready"));
          const rest = shuffle(films.filter((f) => f.prepState !== "ready"));
          const picked = [...ready, ...rest].slice(0, DECK_SIZE).map((f) => ({
            id: f.id,
            name: f.name,
            year: f.year,
            posterUrl: f.posterUrl,
            prepState: f.prepState,
          }));
          deck = shuffle(picked);
          if (deck.length === 0) deckError = "The library has no films yet.";
          publish();
        },
        (err: unknown) => {
          if (!fresh()) return;
          deck = [];
          deckError = `The library isn't reachable (${(err as Error)?.message ?? "error"}).`;
          publish();
        },
      );
  }

  const likes = (v: SwipeVote | undefined) => v === "yes" || v === "cuddle";

  function finishChoosing(endedBy: string) {
    const [a, b] = ids() as [string, string];
    const matches = deck!
      .filter((f) => likes(votes.get(a)?.get(f.id)) && likes(votes.get(b)?.get(f.id)))
      .map((f) => ({ filmId: f.id, cuddles: [a, b].filter((p) => votes.get(p)?.get(f.id) === "cuddle") }));
    result = {
      matches,
      pool: matches.length >= 2 ? matches.map((m) => m.filmId) : deck!.map((f) => f.id),
      endedBy,
    };
    if (matches.length === 1) return choose({ filmId: matches[0]!.filmId, how: "match", winner: null, popcorn: null });
    state = "nominating";
    nominations = new Map();
  }

  function vote(by: string, filmId: string, v: SwipeVote) {
    if (state !== "choosing" || !deck || !deck.some((f) => f.id === filmId)) return;
    let mine = votes.get(by);
    if (!mine) votes.set(by, (mine = new Map()));
    mine.set(filmId, v);
    if (ids().every((id) => votes.get(id)?.size === deck!.length)) finishChoosing("all-voted");
    publish();
  }

  function nominate(by: string, filmId: string) {
    if (state !== "nominating" || !nominations || !result?.pool.includes(filmId)) return;
    nominations.set(by, filmId);
    const [a, b] = ids() as [string, string];
    const na = nominations.get(a);
    const nb = nominations.get(b);
    if (na && nb) {
      if (na === nb) choose({ filmId: na, how: "agreed", winner: null, popcorn: null });
      else startMindDuel({ [a]: na, [b]: nb });
    }
    publish();
  }

  // ---------- the film night's duel: a mind game ----------
  function startMindDuel(nominees: Record<string, string>) {
    const game = nextMindGame ?? GAME_IDS[mindDuels % GAME_IDS.length]!;
    nextMindGame = null;
    mindDuels++;
    const id = `${nightId ?? "night"}:duel${mindDuels}`;
    state = "duel";
    duel = {
      nominees,
      wins: Object.fromEntries(ids().map((p) => [p, 0])),
      round: null,
      paused: null,
      no: 1,
      seq: 0,
      history: [],
      mind: { id, game, winner: null, forfeit: false },
    };
    const film = (filmId: string): DuelFilm => {
      const f = deck?.find((x) => x.id === filmId);
      return { id: filmId, name: f?.name ?? filmId, year: f?.year ?? null, posterUrl: f?.posterUrl ?? null };
    };
    const opener = ids()[deps.random() < 0.5 ? 0 : 1]!;
    try {
      deps.mindDuel?.start({ id, game, opener, films: Object.fromEntries(Object.entries(nominees).map(([p, f]) => [p, film(f)])) });
    } catch {
      // the night page still shows the duel; leaving it is always possible
    }
  }

  /**
   * The games session decided a mind duel. Only the current, undecided duel of
   * this night counts; the winner's nominee becomes tonight's film.
   */
  function mindFinished(r: MindDuelResult) {
    const m = duel?.mind;
    if (state !== "duel" || !m || m.winner !== null || r.duel !== m.id || r.game !== m.game || !isPerson(r.winner)) return;
    m.winner = r.winner;
    m.forfeit = r.forfeit;
    duel!.wins[r.winner] = 1;
    winDuel(r.winner);
    publish();
  }

  // ---------- practice duel: the reflex games ----------
  const pickGame = (): DuelGame => (deps.random() < 0.5 ? "quickdraw" : "tug");

  function startDuel(nominees: Record<string, string>) {
    state = "duel";
    duel = {
      nominees,
      wins: Object.fromEntries(ids().map((id) => [id, 0])),
      round: null,
      paused: null,
      no: 1,
      seq: 0,
      history: [],
      mind: null,
    };
    newRound(pickGame());
  }

  function newRound(game: DuelGame) {
    const d = duel!;
    if (!bothPresent()) {
      d.round = null;
      d.paused = { since: now(), game };
      return;
    }
    d.paused = null;
    const readyAt = now() + ROUND_LEAD_MS;
    const r: Round = {
      seq: (d.seq = ++roundSeq),
      no: d.no,
      game,
      readyAt,
      flashAt: null,
      startsAt: null,
      endsAt: null,
      deadline: 0,
      draws: new Map(),
      taps: new Map(),
      finals: new Set(),
    };
    if (game === "quickdraw") {
      r.flashAt = readyAt + Math.round(QUICKDRAW_MIN_DELAY_MS + deps.random() * (QUICKDRAW_MAX_DELAY_MS - QUICKDRAW_MIN_DELAY_MS));
      r.deadline = r.flashAt + QUICKDRAW_ANSWER_MS;
    } else {
      r.startsAt = readyAt + TUG_COUNTDOWN_MS;
      r.endsAt = r.startsAt + TUG_DURATION_MS;
      r.deadline = r.endsAt + TUG_FINAL_GRACE_MS;
    }
    d.round = r;
  }

  function pauseRound() {
    const d = duel!;
    if (!d.round || d.paused) return;
    d.paused = { since: now(), game: d.round.game };
    d.round = null;
  }

  function endRound(winner: string | null, reason: RoundReason, detail: RoundOutcome["detail"]) {
    const d = duel!;
    const r = d.round!;
    d.history.push({ seq: r.seq, no: r.no, game: r.game, winner, reason, detail });
    d.round = null;
    if (winner === null) return newRound(r.game); // replay the same game
    d.wins[winner] = (d.wins[winner] ?? 0) + 1;
    if (d.wins[winner]! >= DUEL_WINS_NEEDED) return winDuel(winner);
    d.no++;
    newRound(pickGame());
  }

  function winDuel(winner: string) {
    if (practice) return finishPractice(winner);
    choose({ filmId: duel!.nominees[winner]!, how: "duel", winner, popcorn: partnerOf(winner) });
  }

  function decideQuickdraw() {
    const r = duel!.round!;
    const [a, b] = ids() as [string, string];
    const da = r.draws.get(a);
    const db = r.draws.get(b);
    const detail: RoundOutcome["detail"] = {};
    for (const [id, dr] of [[a, da], [b, db]] as const) {
      detail[id] = dr ? { falseStart: dr.falseStart, reactionMs: dr.reactionMs } : { reactionMs: null };
    }
    const okA = !!da && !da.falseStart;
    const okB = !!db && !db.falseStart;
    if (okA && okB) {
      if (da!.reactionMs === db!.reactionMs) return endRound(null, "tie", detail);
      return endRound(da!.reactionMs! < db!.reactionMs! ? a : b, "faster", detail);
    }
    if (okA || okB) {
      const loser = okA ? db : da;
      return endRound(okA ? a : b, loser?.falseStart ? "false-start" : "timeout", detail);
    }
    if (da?.falseStart && db?.falseStart) return endRound(null, "double-false-start", detail);
    return endRound(null, "no-winner", detail);
  }

  function decideTug() {
    const r = duel!.round!;
    const [a, b] = ids() as [string, string];
    const ta = r.taps.get(a) ?? 0;
    const tb = r.taps.get(b) ?? 0;
    const detail = { [a]: { taps: ta }, [b]: { taps: tb } };
    if (ta === tb) return endRound(null, "tie", detail);
    endRound(ta > tb ? a : b, "more-taps", detail);
  }

  function draw(by: string, msg: Extract<NightClientMessage, { type: "night-draw" }>) {
    const r = duel?.round;
    if (state !== "duel" || !r || r.game !== "quickdraw" || msg.seq !== r.seq || r.draws.has(by)) return;
    if (now() > r.deadline) return;
    if ("falseStart" in msg) {
      r.draws.set(by, { falseStart: true, reactionMs: null });
    } else {
      const tooFast = msg.reactionMs < MIN_REACTION_MS;
      const beforeFlash = now() < r.flashAt! - EARLY_REPORT_SLACK_MS;
      r.draws.set(by, tooFast || beforeFlash ? { falseStart: true, reactionMs: msg.reactionMs } : { falseStart: false, reactionMs: msg.reactionMs });
    }
    if (r.draws.size === ids().length) decideQuickdraw();
    publish();
  }

  /** The most taps a person could have made by now (20/s + slack). */
  function tapCap(r: Round): number {
    const elapsed = Math.min(Math.max(0, now() - r.startsAt!), TUG_DURATION_MS);
    return Math.floor((TUG_MAX_TAPS_PER_S * elapsed) / 1000) + TUG_SLACK_TAPS;
  }

  function taps(by: string, msg: Extract<NightClientMessage, { type: "night-taps" }>) {
    const r = duel?.round;
    if (state !== "duel" || !r || r.game !== "tug" || msg.seq !== r.seq || r.finals.has(by)) return;
    if (now() > r.deadline) return;
    const prev = r.taps.get(by) ?? 0;
    const junk = msg.count > tapCap(r);
    if (!junk && msg.count > prev) {
      r.taps.set(by, msg.count);
      const counts = Object.fromEntries(ids().map((id) => [id, r.taps.get(id) ?? 0]));
      for (const id of ids()) if (isPresent(id)) send(id, { type: "night-rope", seq: r.seq, counts, serverTime: now() });
    }
    if (!msg.final) return;
    r.finals.add(by);
    if (r.finals.size === ids().length) decideTug();
    publish();
  }

  /** A player left: void the round if it still needs them. */
  function onDuelAbsence(gone: string) {
    const r = duel?.round;
    if (!r) return;
    const needed = r.game === "quickdraw" ? !r.draws.has(gone) : now() < r.endsAt!;
    if (needed) pauseRound();
  }

  // ---------- practice duel ----------
  /** Start a practice duel (idle/lobby/screening, both here), or a rematch once one is over. */
  function startPractice(): boolean {
    if (!bothPresent()) return false;
    if (practice) {
      if (!practice.result) return false; // already playing
      practice.result = null;
    } else {
      // Also while a film night is on: the film lives in the room and isn't
      // touched; afterwards the evening page is back to plain idle.
      if (state !== "idle" && state !== "lobby" && state !== "screening") return false;
      practice = { from: state === "lobby" ? "lobby" : "idle", nightId, calledBy, result: null };
    }
    startDuel({});
    return true;
  }

  function finishPractice(winner: string) {
    const d = duel!;
    d.round = null;
    d.paused = null;
    practice!.result = { winner, popcorn: partnerOf(winner), backAt: now() + PRACTICE_RESULT_MS };
  }

  /** Back to where the night was before the practice duel. */
  function endPractice() {
    const p = practice!;
    reset();
    if (p.from === "idle") return;
    state = "lobby";
    nightId = p.nightId;
    calledBy = p.calledBy;
    if (bothPresent()) startChoosing(); // as the lobby does when both are here
  }

  // ---------- ticket / curtain ----------
  function choose(c: NightChoice) {
    choice = c;
    state = "ticket";
    const status = deps.prepStatus(c.filmId);
    ticket = { filmId: c.filmId, prepState: status?.prepState ?? "unknown", progress: status?.progress ?? null, error: null };
    metric({ event: "ticket", filmId: c.filmId, how: c.how });
    const forNight = nightId;
    const fresh = () => nightId === forNight && ticket?.filmId === c.filmId && state === "ticket";
    Promise.resolve()
      .then(() => deps.prepare(c.filmId))
      .then(
        (r) => {
          if (!fresh()) return;
          if (r && r.ok === false) ticket!.error = r.reason ?? "prepare failed";
          refreshPrep();
          checkCurtain();
          publish();
        },
        (err: unknown) => {
          if (!fresh()) return;
          ticket!.error = (err as Error)?.message ?? "prepare failed";
          publish();
        },
      );
    checkCurtain();
  }

  /** Re-read the film's prep state; true when it changed. */
  function refreshPrep(): boolean {
    if (!ticket) return false;
    const s = deps.prepStatus(ticket.filmId);
    const prepState = s?.prepState ?? "unknown";
    const progress = s?.progress ?? null;
    if (prepState === ticket.prepState && progress === ticket.progress) return false;
    ticket.prepState = prepState;
    ticket.progress = progress;
    return true;
  }

  function checkCurtain() {
    if (state !== "ticket" || ticket?.prepState !== "ready" || !bothPresent()) return;
    state = "curtain";
    curtainUntil = now() + CURTAIN_MS;
    metric({ event: "curtain-open", filmId: ticket.filmId, openAtMs: now(), curtainUntilMs: curtainUntil });
  }

  // ---------- messages, presence, time ----------
  function handle(personId: string, connId: string, msg: NightClientMessage): void {
    if (!isPerson(personId)) return;
    switch (msg.type) {
      case "night-join":
        return join(personId, connId);
      case "night-call":
        return call(personId);
      case "night-leave":
        if (practice) {
          endPractice();
          return publish();
        }
        if (state === "idle" || state === "screening") return;
        reset();
        return publish();
      case "night-vote":
        return vote(personId, msg.filmId, msg.vote);
      case "night-done":
        if (state !== "choosing" || !deck || deck.length === 0) return;
        finishChoosing(personId);
        return publish();
      case "night-nominate":
        return nominate(personId, msg.filmId);
      case "night-draw":
        return draw(personId, msg);
      case "night-taps":
        return taps(personId, msg);
      case "night-practice":
        if (startPractice()) publish();
        return;
      case "night-practice-stop":
        if (!practice) return;
        endPractice();
        return publish();
    }
  }

  function presenceChanged(personId: string, arrived: boolean) {
    allGoneSince = ids().some(isPresent) ? null : now();
    if (arrived) {
      if (state === "lobby" && bothPresent()) startChoosing();
      if (state === "duel" && duel?.paused && bothPresent()) newRound(duel.paused.game);
      if (state === "ticket") checkCurtain();
    } else if (state === "duel") {
      onDuelAbsence(personId);
    }
    publish();
  }

  function join(personId: string, connId: string) {
    let conns = presence.get(personId);
    if (!conns) presence.set(personId, (conns = new Set()));
    const first = conns.size === 0;
    conns.add(connId);
    if (first) presenceChanged(personId, true);
    else send(personId, { type: "night", night: snapshot(personId), serverTime: now() });
  }

  function disconnect(personId: string, connId: string) {
    const conns = presence.get(personId);
    if (!conns?.delete(connId)) return;
    if (conns.size === 0) presenceChanged(personId, false);
  }

  function tick(): void {
    const t = now();

    // Mid mind duel they are on the games page, not this one: that counts as here.
    if (allGoneSince !== null && state === "duel" && duel?.mind && deps.mindDuel?.anyoneHere?.()) allGoneSince = t;

    if (state !== "idle" && state !== "screening" && allGoneSince !== null && t - allGoneSince >= ABANDON_AFTER_MS) {
      reset();
      return publish();
    }

    if (practice?.result && t >= practice.result.backAt) {
      endPractice();
      return publish();
    }

    if (state === "duel" && duel) {
      if (duel.paused) {
        const away = ids().filter((id) => !isPresent(id));
        if (away.length === 1 && t - duel.paused.since >= DUEL_FORFEIT_MS) {
          const winner = partnerOf(away[0]!)!;
          duel.history.push({ seq: duel.seq, no: duel.no, game: duel.paused.game, winner, reason: "forfeit", detail: {} });
          duel.paused = null;
          winDuel(winner);
          publish();
        }
      } else if (duel.round && t > duel.round.deadline) {
        if (duel.round.game === "quickdraw") decideQuickdraw();
        else decideTug();
        publish();
      }
    }

    if (state === "ticket") {
      const changed = refreshPrep();
      checkCurtain();
      if (changed || state !== "ticket") publish();
    }

    if (state === "curtain" && curtainUntil !== null && t >= curtainUntil) {
      state = "screening";
      const filmId = ticket!.filmId;
      publish();
      deps.startScreening(filmId, nightId);
    }
  }

  return {
    handle,
    disconnect,
    tick,
    snapshot,
    mindFinished,
    /** e2e test hook (OUR_CINEMA_E2E=1 only): the next mind duel plays this game */
    testNextMindGame(game: GameId) {
      nextMindGame = game;
    },
    /** the room's screening ended: back to idle */
    reset() {
      reset();
      publish();
    },
    state: () => state,
  };
}

export type Night = ReturnType<typeof createNight>;
