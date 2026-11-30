// The night: everything between "Let's watch" and the film starting
// (server/night/night.ts). These types are unioned into shared/protocol.ts.
//
//   idle → lobby (someone called) → choosing (Film Match deck) →
//   nominating (0 or 2+ matches) → duel (different nominees) →
//   ticket (prep) → curtain → screening (the room takes over)

export type NightState = "idle" | "lobby" | "choosing" | "nominating" | "duel" | "ticket" | "curtain" | "screening";
export type SwipeVote = "no" | "yes" | "cuddle";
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

export interface DuelView {
  /** personId → filmId */
  nominees: Record<string, string>;
  wins: Record<string, number>;
  round: DuelRoundView | null;
  /** a player left mid-round: the round is void and waits for them */
  paused: { since: number; waitingFor: string[]; forfeitAt: number } | null;
  history: RoundOutcome[];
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
  /** quickdraw: reaction measured on the phone from its own flash, or a tap before it */
  | { type: "night-draw"; seq: number; reactionMs: number }
  | { type: "night-draw"; seq: number; falseStart: true }
  /** tug: running tap count every 250 ms, then the final count */
  | { type: "night-taps"; seq: number; count: number; final: boolean };

export type NightServerMessage =
  | { type: "night"; night: NightSnapshot; serverTime: number }
  /** tug: live counts for the rope animation */
  | { type: "night-rope"; seq: number; counts: Record<string, number>; serverTime: number };
