// The mind games over the room's WebSocket (server/games/session.ts).
// These types are unioned into shared/protocol.ts.
//
//   no session → games-open{game} → waiting (the other isn't on the page)
//   → ready (both here; each taps "I'm ready", the opener already is)
//   → playing (a 3-2-1 countdown until startsAt, then moves count)
//   → over (winner) → games-rematch from both → playing again
//   games-leave at any point: the other sees "<name> left the game"
//
// Duel mode: on a film night, when the two nominees differ, the night starts
// the game itself (no games-open) with tonight's film at stake (session.duel).
// Both tap "I'm ready"; there is no rematch and no leaving mid-game: a player
// away for 2 minutes mid-game forfeits, and the winner's nominee is the film.
//
// The server sends each person their OWN games-state: the opponent's secret
// code never leaves the server until the game is over.

export type GameId = "codebreaker" | "twentyfour" | "lastcloud";
export const GAME_IDS: readonly GameId[] = ["codebreaker", "twentyfour", "lastcloud"];

export type GamesPhase = "waiting" | "ready" | "playing" | "over" | "left";

export type GamesRejectCode =
  | "UNKNOWN"
  | "BAD_MESSAGE"
  | "NOT_IN_GAME"
  | "NOT_HERE"
  | "NO_PARTNER"
  | "BUSY"
  | "WRONG_PHASE"
  | "WRONG_TURN"
  | "BAD_MOVE"
  | "NOT_A_PLAYER"
  | "ALREADY_FINISHED";

export type GamesMove =
  /** Codebreaker: your secret, 4 symbols 0..5 */
  | { kind: "set-code"; code: number[] }
  /** Codebreaker: a guess at the other's secret */
  | { kind: "guess"; code: number[] }
  /** Twenty-four: an answer such as "(8 − 4) × 6" */
  | { kind: "submit"; expr: string }
  /** Twenty-four: give up this deal (both pass: void round) */
  | { kind: "pass" }
  /** Last cloud: take `count` clouds from row `row` */
  | { kind: "take"; row: number; count: number };

export type GamesClientMessage =
  /** this socket is on the games page (presence) */
  | { type: "games-join" }
  | { type: "games-open"; game: GameId }
  | { type: "games-ready" }
  | { type: "games-move"; move: GamesMove }
  | { type: "games-leave" }
  | { type: "games-rematch" };

/** Only answered by a server started with OUR_CINEMA_E2E=1 (e2e tests); anything else rejects it. */
export type GamesTestMessage =
  | { type: "games-test"; action: "peek" }
  | { type: "games-test"; action: "seed"; seed: number }
  /** the night's next mind duel is this game (instead of the rotation) */
  | { type: "games-test"; action: "duel-game"; game: GameId };

export interface GamesPerson {
  id: string;
  name: string;
  /** colour means a person: the owner is the sun, the partner the rose */
  role: "owner" | "partner";
  /** has the games page open */
  here: boolean;
}

export interface CodebreakerGuess {
  code: number[];
  exact: number;
  misplaced: number;
}

export interface CodebreakerView {
  game: "codebreaker";
  phase: "setting" | "guessing" | "over";
  /** your own code (null until you set it) */
  mySecret: number[] | null;
  /** who has set a code */
  codeSet: string[];
  /** per person: their guesses at the other's code */
  guesses: Record<string, CodebreakerGuess[]>;
  finished: Record<string, boolean>;
  cracked: Record<string, boolean>;
  maxGuesses: number;
  /** both codes, only once the game is over */
  revealed: Record<string, number[]> | null;
}

export interface TwentyFourRoundView {
  no: number;
  numbers: number[];
  winner: string | null;
  answer: string;
}

export interface TwentyFourView {
  game: "twentyfour";
  round: number;
  numbers: number[];
  passed: string[];
  points: Record<string, number>;
  pointsToWin: number;
  history: TwentyFourRoundView[];
}

export interface LastCloudView {
  game: "lastcloud";
  rows: number[];
  startRows: number[];
  turn: string;
  first: string;
  moves: { by: string; row: number; count: number }[];
  loser: string | null;
}

export type GameBoardView = CodebreakerView | TwentyFourView | LastCloudView;

/** A nominee in a duel: what the page needs to show it. */
export interface DuelFilm {
  id: string;
  name: string;
  year: number | null;
  posterUrl: string | null;
}

/** Duel mode: tonight's film is at stake. */
export interface GamesDuelView {
  /** personId → the film they nominated; the winner's is tonight's film */
  films: Record<string, DuelFilm>;
  /** a player away from the page mid-game: they forfeit at forfeitAt (server time) unless back */
  away: { who: string; forfeitAt: number } | null;
  /** decided by a forfeit (phase "left"; the winner is the one who stayed) */
  forfeit: boolean;
}

export interface GamesSessionView {
  game: GameId;
  phase: GamesPhase;
  openedBy: string;
  /** phase ready: who tapped "I'm ready"; phase over: who wants to play again */
  ready: string[];
  /** server time the countdown ends and moves count (phase playing) */
  startsAt: number | null;
  leftBy: string | null;
  /** games played in this sitting, from 1 */
  match: number;
  /** wins per person in this sitting */
  tally: Record<string, number>;
  winner: string | null;
  board: GameBoardView | null;
  /** a film-night duel (no rematch, no leaving mid-game), or null for a game for fun */
  duel: GamesDuelView | null;
}

export interface GamesState {
  you: string;
  people: GamesPerson[];
  session: GamesSessionView | null;
}

export type GamesServerMessage =
  | { type: "games-state"; games: GamesState; serverTime: number }
  /** a message the server didn't take: the page shows `detail` quietly */
  | { type: "rejected"; for: string; code: GamesRejectCode; detail: string }
  | { type: "games-test-reply"; action: GamesTestMessage["action"]; opponentCode: number[] | null };
