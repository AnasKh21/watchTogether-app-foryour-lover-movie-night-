// The night: everything between "Let's watch" and the film starting
// (server/night/night.ts). These types are unioned into shared/protocol.ts.
//
//   idle → lobby (someone called) → choosing (Film Match deck) →
//   nominating (0 or 2+ matches) → duel (different nominees: a mind game on
//   the games page, duel.mind) → ticket (prep) → curtain → screening (the
//   room takes over)
//
// Practice duel: from idle or the lobby, with both on the night page, either
// may start a duel with no films at stake (state "duel", practice: true): the
// reflex games, Quickdraw and Tug, best of 3. It ends on a result shown for a
// few seconds, then the night goes back to where it came from.

import type { GameId } from "./games-protocol.js";

export type NightState = "idle" | "lobby" | "choosing" | "nominating" | "duel" | "ticket" | "curtain" | "screening";
export type SwipeVote = "no" | "yes" | "cuddle";
/** the practice duel's reflex games */
export type DuelGame = "quickdraw" | "tug";
export type PrepState = "none" | "queued" | "preparing" | "ready" | "failed";

/** One card of the Film Match deck (a slice of the library catalogue). */
export interface NightFilm {
  id: string;
  name: string;
  year: number | null;
  posterUrl: string | null;
  prepState: PrepState;
}

export interface NightPerson {
  id: string;
  name: string;
  /** has the night page open (a socket that sent night-join) */
  present: boolean;
}

export interface NightMatch {
  filmId: string;
  /** who swiped "cuddle" on it */
  cuddles: string[];
}

export interface NightResult {
  /** films both said yes (or cuddle) to, in deck order */
  matches: NightMatch[];
  /** the films one may nominate: the matches (2+), or the whole deck (0) */
  pool: string[];
  /** "all-voted", or the id of the person who tapped Done */
  endedBy: string;
}

export interface NightChoice {
  filmId: string;
  /** match: the only match · agreed: same nominee · duel: won the duel */
  how: "match" | "agreed" | "duel";
  winner: string | null;
  /** the duel's loser makes the popcorn */
  popcorn: string | null;
}

export type RoundReason =
  | "faster"
  | "false-start"
  | "timeout"
  | "tie"
  | "double-false-start"
  | "no-winner"
  | "more-taps"
  | "forfeit";

export interface RoundOutcome {
  seq: number;
  no: number;
  game: DuelGame;
  /** null = the round is replayed */
  winner: string | null;
  reason: RoundReason;
  /** per person: what they reported (revealed only once the round is decided) */
  detail: Record<string, { falseStart?: boolean; reactionMs?: number | null; taps?: number }>;
}

export interface DuelRoundView {
  /** unique per played round (replays get a new seq); phones echo it */
  seq: number;
  /** round number 1..3 (a replay keeps its number) */
  no: number;
  game: DuelGame;
  /** server time the round is shown as "get ready" (the last result shows until then) */
  readyAt: number;
  /** quickdraw: server time of the flash */
  flashAt: number | null;
  /** tug: server time tapping starts / stops */
  startsAt: number | null;
  endsAt: number | null;
  /** answers after this server time are ignored; the round is decided */
  deadline: number;
  /** who has answered (quickdraw) or sent their final count (tug) */
  answered: string[];
}

/** A film night's duel: a mind game played on the games page decides the film. */
export interface MindDuelView {
  game: GameId;
  /** set once the game is decided (the server's games session reports it) */
  winner: string | null;
  /** the loser was away from the game for 2 minutes */
  forfeit: boolean;
}

export interface DuelView {
  /** personId → filmId (empty in a practice duel) */
  nominees: Record<string, string>;
  /** a film night's mind duel; null in a practice duel (then rounds below) */
  mind: MindDuelView | null;
  wins: Record<string, number>;
  round: DuelRoundView | null;
  /** a player left mid-round: the round is void and waits for them */
  paused: { since: number; waitingFor: string[]; forfeitAt: number } | null;
  history: RoundOutcome[];
}

/** A finished practice duel: shown until backAt, then the night returns. */
export interface PracticeResult {
  winner: string;
  /** the loser makes the popcorn (just for fun) */
  popcorn: string | null;
  /** server time the night goes back to where it came from */
  backAt: number;
}

export interface TicketView {
  filmId: string;
  film: NightFilm | null;
  prepState: PrepState | "unknown";
  /** 0..100 while preparing */
  progress: number | null;
  error: string | null;
}

/** Each person gets their own snapshot: the other's votes and nominee stay hidden. */
export interface NightSnapshot {
  state: NightState;
  nightId: string | null;
  people: NightPerson[];
  calledBy: string | null;
  /** null while loading (or outside choosing..ticket) */
  deck: NightFilm[] | null;
  deckError: string | null;
  /** your own swipes only */
  myVotes: Record<string, SwipeVote>;
  /** how many cards each person has swiped (not what) */
  votedCount: Record<string, number>;
  result: NightResult | null;
  nominations: {
    mine: string | null;
    /** who has nominated */
    done: string[];
    /** everyone's nominee, once both have nominated */
    revealed: Record<string, string> | null;
  } | null;
  /** a practice duel (no films: duel.nominees is empty, no ticket after) */
  practice: boolean;
  /** the practice duel is over: its result, until backAt */
  practiceResult: PracticeResult | null;
  duel: DuelView | null;
  choice: NightChoice | null;
  ticket: TicketView | null;
  /** server time the curtain rises and the screening starts */
  curtainUntil: number | null;
}

export type NightClientMessage =
  /** this socket is on the night page (presence) */
  | { type: "night-join" }
  /** "Let's watch" */
  | { type: "night-call" }
  /** cancel the lobby / leave the night (not during screening) */
  | { type: "night-leave" }
  | { type: "night-vote"; filmId: string; vote: SwipeVote }
  /** stop swiping: unswiped cards count as no, for both */
  | { type: "night-done" }
  | { type: "night-nominate"; filmId: string }
  /** play a practice duel (idle or lobby, both here), or a rematch once it's over */
  | { type: "night-practice" }
  /** stop a practice duel: back to where it came from (night-leave does the same) */
  | { type: "night-practice-stop" }
  /** quickdraw: reaction measured on the phone from its own flash, or a tap before it */
  | { type: "night-draw"; seq: number; reactionMs: number }
  | { type: "night-draw"; seq: number; falseStart: true }
  /** tug: running tap count every 250 ms, then the final count */
  | { type: "night-taps"; seq: number; count: number; final: boolean };

export type NightServerMessage =
  | { type: "night"; night: NightSnapshot; serverTime: number }
  /** tug: live counts for the rope animation */
  | { type: "night-rope"; seq: number; counts: Record<string, number>; serverTime: number };
