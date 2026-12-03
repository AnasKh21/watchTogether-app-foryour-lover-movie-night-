// @ts-check
// Mind games: choose a game, wait for the other, both say ready, a 3-2-1,
// play, see who won. The server decides everything (server/games/session.ts);
// this page shows its games-state and sends what you did.
//
// Duel mode (session.duel, started by the film night when the nominees
// differ): the two films at stake head the page, there is no rematch and no
// leaving the game (the way out is back to the evening, and the game waits),
// and the result says whose film it is, with "Get your tickets".

import { mountSky, setSky } from "./lib/sky.js";
import { createSocket } from "./lib/socket.js";
import { createSeat } from "./lib/seat.js";
import { createAvatar } from "./lib/avatar.js";
import { avatarFor } from "./lib/avatars.js";
import { burst, lift } from "./games/fx.js";
import { h, s } from "./games/ui.js";
import { symbolSvg } from "./games/symbols.js";
import { codebreakerStatus, renderCodebreaker } from "./games/codebreaker.js";
import { renderTwentyFour, twentyFourStatus } from "./games/twentyfour.js";
import { lastCloudStatus, renderLastCloud } from "./games/lastcloud.js";

/** @typedef {import("../shared/protocol").ServerMessage} ServerMessage */
/** @typedef {import("../shared/protocol").ClientMessage} ClientMessage */
/** @typedef {import("../shared/games-protocol").GamesState} GamesState */
/** @typedef {import("../shared/games-protocol").GamesSessionView} GamesSessionView */
/** @typedef {import("../shared/games-protocol").GamesPerson} GamesPerson */
/** @typedef {import("../shared/games-protocol").GameId} GameId */
/** @typedef {import("../shared/games-protocol").GameBoardView} GameBoardView */
/** @typedef {import("../shared/games-protocol").GamesDuelView} GamesDuelView */

/** @param {string} id */
const $ = (id) => /** @type {HTMLElement} */ (document.getElementById(id));

/** @type {Record<GameId, { name: string, short: string, rule: string }>} */
const GAMES = {
  codebreaker: {
    name: "Codebreaker",
    short: "Hide a code of four symbols, then crack the other one in fewer guesses.",
    rule: "Each of you sets a secret code of four symbols, then cracks the other's. Every guess tells you how many symbols are exact and how many are misplaced. Fewer guesses wins.",
  },
  twentyfour: {
    name: "Twenty-four",
    short: "Make 24 from the same four numbers with + − × ÷. First to three rounds.",
    rule: "You both get the same four numbers. Use each once with + − × ÷ and brackets to make 24. The first right answer takes the round; first to 3 wins.",
  },
  lastcloud: {
    name: "Last cloud",
    short: "Take clouds from one row in turn. Whoever takes the last cloud loses.",
    rule: "Rows of clouds. On your turn take as many as you like from one row. Whoever takes the very last cloud loses.",
  },
};

mountSky({ time: "day", far: 3, near: 2 });

/** @type {GamesState | null} */
let state = null;
let offsetMs = 0;
/** @type {GamesSessionView | null} */
let prevSession = null;
/** @type {GameBoardView | null} */
let prevBoard = null;
/** the result waits while the last move's animation plays */
let holdResultUntil = 0;
/** @type {ReturnType<typeof setTimeout> | undefined} */
let timer;

const serverNow = () => Date.now() + offsetMs;

// ---------- socket ----------
const socket = createSocket({
  onOpen: () => {
    socket.send({ type: "games-join" });
  },
  onClose: () => {
    $("presenceText").textContent = "Reconnecting";
    $("presenceDot").className = "oc-dot is-away";
  },
  onMessage: (/** @type {ServerMessage} */ msg) => {
    if (msg.type === "games-state") {
      offsetMs = msg.serverTime - Date.now();
      onState(msg.games);
    } else if (msg.type === "rejected") {
      note(msg.detail);
    }
  },
});
socket.connect();
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") socket.revive();
});
/** @param {ClientMessage} msg */
function send(msg) {
  if (!socket.send(msg)) note("Not connected: trying again.");
}

// ---------- a quiet message ----------
/** @type {ReturnType<typeof setTimeout> | undefined} */
let noteTimer;
/** @param {string} text */
function note(text) {
  const n = $("note");
  n.textContent = text;
  n.hidden = false;
  clearTimeout(noteTimer);
  noteTimer = setTimeout(() => (n.hidden = true), 4200);
}

// ---------- people ----------
function people() {
  const st = /** @type {GamesState} */ (state);
  const you = st.people.find((p) => p.id === st.you) ?? { id: st.you, name: "You", role: "owner", here: true };
  const partner = st.people.find((p) => p.id !== st.you) ?? null;
  return { you, partner };
}

// ---------- state ----------
/** @param {GamesState} next */
function onState(next) {
  const before = state?.session ?? null;
  state = next;
  const s = next.session;
  if (before?.phase === "playing" && s?.phase === "over") holdResultUntil = Date.now() + 1500;
  render();
  // the other one said ready: their seat lifts
  if (before && s && (s.phase === "ready" || s.phase === "waiting") && before.game === s.game) {
    const { partner } = people();
    if (partner && s.ready.includes(partner.id) && !before.ready.includes(partner.id)) lift(document.querySelector(`#readySeats [data-person="${partner.id}"] .oc-seat`));
  }
  prevSession = s;
}

function show(/** @type {string} */ name) {
  for (const el of document.querySelectorAll("section[data-screen]")) /** @type {HTMLElement} */ (el).hidden = /** @type {HTMLElement} */ (el).dataset.screen !== name;
  document.body.dataset.view = name;
}

function render() {
  if (!state) return;
  clearTimeout(timer);
  const { you, partner } = people();
  const sess = state.session;
  renderDuelFrame(sess, you, partner);

  // presence line
  const dot = $("presenceDot");
  if (partner) {
    dot.dataset.role = partner.role;
    dot.className = partner.here ? "oc-dot" : "oc-dot is-away";
    $("presenceText").textContent = partner.here ? `${partner.name} is here` : `${partner.name} isn't on this page`;
  } else {
    $("presenceText").textContent = "Nobody else has a ticket yet";
  }

  if (!sess || !partner) {
    setSky("day");
    renderChooser(partner);
    show("choose");
    prevBoard = null;
    return;
  }
  switch (sess.phase) {
    case "waiting":
      setSky("golden");
      renderWaiting(sess, partner);
      return show("waiting");
    case "ready":
      setSky("golden");
      renderReady(sess, you, partner);
      return show("ready");
    case "left":
      setSky("day");
      renderLeft(sess, partner);
      return show("left");
    case "playing":
    case "over": {
      setSky("day");
      const holding = sess.phase === "over" && Date.now() < holdResultUntil;
      if (sess.phase === "playing" || holding) {
        renderPlay(sess, you, partner);
        show("play");
        if (holding) timer = setTimeout(render, holdResultUntil - Date.now());
      } else {
        renderResult(sess, you, partner);
        show("over");
      }
    }
  }
}

// ---------- duel mode: tonight's film at stake ----------
const EVENING = "/night.html";
/** the session is a film-night duel that isn't decided yet: the game can't be left */
const duelOn = (/** @type {GamesSessionView | null} */ sess) => !!sess?.duel && sess.phase !== "over" && sess.phase !== "left";
/** @param {GamesDuelView} duel @param {string} id */
const filmTitle = (duel, id) => duel.films[id]?.name ?? "their film";

for (const b of document.querySelectorAll("[data-leave]")) /** @type {HTMLElement} */ (b).dataset.label = b.textContent ?? "";

/**
 * The stake header, the way back to the evening and the away note.
 * @param {GamesSessionView | null} sess
 * @param {GamesPerson} you
 * @param {GamesPerson | null} partner
 */
function renderDuelFrame(sess, you, partner) {
  const duel = sess?.duel ?? null;
  const on = duelOn(sess);
  document.body.toggleAttribute("data-duel", !!duel);
  const home = /** @type {HTMLAnchorElement} */ ($("homeLink"));
  home.href = duel ? EVENING : "/";
  home.textContent = duel ? "Evening" : "Home";
  for (const b of document.querySelectorAll("[data-leave]")) {
    const el = /** @type {HTMLElement} */ (b);
    el.textContent = on ? "Back to the evening" : (el.dataset.label ?? "");
  }

  const stake = $("stake");
  stake.hidden = !duel || !partner;
  if (!duel || !partner || !sess) return;
  // her film first, then his: each title by its person's face
  const order = [you, partner].sort((a, b) => (a.role === b.role ? 0 : a.role === "partner" ? -1 : 1));
  const films = $("stakeFilms");
  const key = order.map((p) => `${p.id}:${duel.films[p.id]?.id}`).join("|");
  if (films.dataset.for !== key) {
    films.replaceChildren();
    order.forEach((p, i) => {
      const f = duel.films[p.id];
      if (i > 0) films.append(h("span", { class: "g-stake-or", text: "or" }));
      films.append(
        h(
          "div",
          { class: "g-stake-film", "data-person": p.id, "data-role": p.role },
          createAvatar(avatarFor(p.role), { size: 44, label: p.id === you.id ? "Your pick" : `${p.name}'s pick` }),
          h("span", { class: "g-stake-text" }, h("span", { class: "g-stake-title", text: f?.name ?? "" }), f?.year ? h("span", { class: "g-stake-year", text: String(f.year) }) : null),
        ),
      );
    });
    films.dataset.for = key;
  }
  stake.setAttribute("aria-label", `Tonight's film: ${order.map((p) => filmTitle(duel, p.id)).join(" or ")}`);
  const decided = sess.phase === "over" || sess.phase === "left" ? sess.winner : null;
  stake.toggleAttribute("data-decided", !!decided);
  for (const el of films.querySelectorAll(".g-stake-film")) {
    const id = /** @type {HTMLElement} */ (el).dataset.person;
    el.classList.toggle("is-picked", !!decided && id === decided);
    el.classList.toggle("is-out", !!decided && id !== decided);
  }

  // the other stepped away mid-game: the game waits for them, then it's a forfeit
  const note = $("stakeNote");
  const away = sess.phase === "playing" ? duel.away : null;
  note.hidden = !away || away.who === you.id;
  if (away && away.who !== you.id) {
    const at = new Date(away.forfeitAt - offsetMs).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    note.textContent = `${partner.name} left the game. If they're not back by ${at}, you win and pick the film.`;
  }
}

/** "Anas picks tonight's film: Heat" (real names on both phones). */
function picksLine(/** @type {GamesSessionView} */ sess) {
  const st = /** @type {GamesState} */ (state);
  const w = st.people.find((p) => p.id === sess.winner);
  return sess.duel && w ? `${w.name} picks tonight's film: ${filmTitle(sess.duel, w.id)}` : "";
}

for (const b of document.querySelectorAll("[data-tickets]")) {
  b.addEventListener("click", (ev) => {
    burst(/** @type {Element} */ (ev.currentTarget));
    send({ type: "games-leave" }); // seen it: this result no longer greets you on the games page
    setTimeout(() => location.assign(EVENING), 120);
  });
}

// ---------- choose ----------
/** A small live drawing of each game (not an icon in a circle). */
function glyph(/** @type {GameId} */ game) {
  const g = h("span", { class: `g-glyph g-glyph-${game}`, "aria-hidden": "true" });
  if (game === "codebreaker") {
    [3, 0, 4, 1].forEach((sym, i) => {
      const cell = h("span", { class: "g-glyph-cell" }, symbolSvg(sym, 22));
      cell.style.setProperty("--i", String(i));
      g.append(cell);
    });
  } else if (game === "twentyfour") {
    g.append(h("span", { class: "g-glyph-sum", text: "8 × 3" }), h("span", { class: "g-glyph-24", text: "24" }));
  } else {
    const svg = s("svg", { viewBox: "0 0 64 40", width: 64, height: 40 }, g);
    [1, 3, 5, 7].forEach((n, r) => {
      for (let i = 0; i < n; i++) {
        const last = r === 3 && i === n - 1;
        s("circle", { cx: 32 - (n - 1) * 3.6 + i * 7.2, cy: 6 + r * 9.4, r: 3.1, class: last ? "g-glyph-last" : "" }, svg);
      }
    });
  }
  return g;
}

/** @param {GamesPerson | null} partner */
function renderChooser(partner) {
  $("chooseLede").textContent = partner
    ? `Three duels decided by thinking, never by luck. Pick one and ${partner.name} joins from their phone.`
    : "Three duels decided by thinking, never by luck. Invite the other one first.";
  const list = $("gameList");
  if (list.childElementCount) return;
  for (const id of /** @type {GameId[]} */ (["codebreaker", "twentyfour", "lastcloud"])) {
    const b = h("button", { type: "button", class: "g-game", "data-game": id }, glyph(id), h("span", { class: "g-game-text" }, h("span", { class: "g-game-name", text: GAMES[id].name }), h("span", { class: "g-game-rule", text: GAMES[id].short })));
    b.addEventListener("click", () => {
      burst(b);
      send({ type: "games-open", game: id });
    });
    list.append(h("li", {}, b));
  }
}

// ---------- waiting / ready / left ----------
/**
 * @param {GamesSessionView} sess
 * @param {GamesPerson} partner
 */
function renderWaiting(sess, partner) {
  const holder = $("waitingSeat");
  if (holder.dataset.person !== partner.id) {
    const seat = createSeat(partner, { size: 128 });
    seat.classList.add("is-away");
    holder.replaceChildren(seat);
    holder.dataset.person = partner.id;
  }
  $("waitingTitle").textContent = `Waiting for ${partner.name}`;
  const game = GAMES[sess.game].name;
  $("waitingText").textContent = sess.duel
    ? `${game} decides tonight's film. It starts when ${partner.name} opens it from the evening.`
    : sess.openedBy === state?.you
      ? `You picked ${game}. ${partner.name} joins by opening Mind games on their phone.`
      : `${game} is picked. It starts when ${partner.name} is back on this page.`;
}

/**
 * @param {GamesSessionView} sess
 * @param {GamesPerson} you
 * @param {GamesPerson} partner
 */
function renderReady(sess, you, partner) {
  $("readyTitle").textContent = GAMES[sess.game].name;
  $("readyRule").textContent = sess.duel ? `${GAMES[sess.game].rule} The winner's film is tonight's film.` : GAMES[sess.game].rule;
  const seats = $("readySeats");
  if (seats.dataset.for !== `${you.id}:${partner.id}`) {
    seats.replaceChildren(
      ...[you, partner].map((p) =>
        h("div", { class: "g-ready-seat", "data-person": p.id }, createSeat(p, { size: 104 }), h("p", { class: "g-ready-name", text: p.id === you.id ? "You" : p.name }), h("p", { class: "g-ready-state" })),
      ),
    );
    seats.dataset.for = `${you.id}:${partner.id}`;
  }
  for (const p of [you, partner]) {
    const ready = sess.ready.includes(p.id);
    const box = /** @type {HTMLElement} */ (seats.querySelector(`[data-person="${p.id}"]`));
    box.classList.toggle("is-ready", ready);
    /** @type {HTMLElement} */ (box.querySelector(".g-ready-state")).textContent = ready ? "Ready" : "Not ready yet";
  }
  const mine = sess.ready.includes(you.id);
  const btn = /** @type {HTMLButtonElement} */ ($("readyBtn"));
  btn.disabled = mine;
  btn.textContent = mine ? `Waiting for ${partner.name}` : "I'm ready";
}

/**
 * @param {GamesSessionView} sess
 * @param {GamesPerson} partner
 */
function renderLeft(sess, partner) {
  const holder = $("leftSeat");
  if (holder.dataset.person !== partner.id) {
    const seat = createSeat(partner, { size: 120 });
    seat.classList.add("is-away");
    holder.replaceChildren(seat);
    holder.dataset.person = partner.id;
  }
  const you = state?.you;
  $("leftTitle").textContent = sess.leftBy === you ? "You left the game" : `${sess.leftBy === partner.id ? partner.name : "Someone"} left the game`;
  const duel = !!sess.duel;
  $("leftText").textContent = duel ? picksLine(sess) : "The game is over. Pick another when you're both here.";
  $("leftBackBtn").hidden = duel;
  $("leftHomeLink").hidden = duel;
  /** @type {HTMLElement} */ (document.querySelector('[data-screen="left"] [data-tickets]')).hidden = !duel;
}

$("readyBtn").addEventListener("click", (ev) => {
  burst(/** @type {Element} */ (ev.currentTarget));
  lift(document.querySelector(`#readySeats [data-person="${state?.you}"] .oc-seat`));
  send({ type: "games-ready" });
});
for (const b of document.querySelectorAll("[data-leave]")) {
  b.addEventListener("click", () => {
    // tonight's duel can't be left: going back to the evening, the game waits (2 minutes mid-game)
    if (duelOn(state?.session ?? null)) location.assign(EVENING);
    else send({ type: "games-leave" });
  });
}

// ---------- playing ----------
/**
 * @param {GamesSessionView} sess
 * @param {GamesPerson} you
 * @param {GamesPerson} partner
 */
function renderPlay(sess, you, partner) {
  const board = sess.board;
  if (!board) return;
  const startsAt = sess.startsAt ?? 0;
  const live = sess.phase === "playing" && serverNow() >= startsAt;
  if (sess.phase === "playing" && !live) countdown(startsAt, you, partner);
  else $("countdown").hidden = true;

  // the players: avatar, name, how they're doing; Last cloud's mover steps forward
  const strip = $("players");
  if (strip.dataset.for !== `${you.id}:${partner.id}`) {
    strip.replaceChildren(
      ...[you, partner].map((p) =>
        h("div", { class: "g-player", "data-person": p.id, "data-role": p.role }, createAvatar(avatarFor(p.role), { size: 52 }), h("span", { class: "g-player-text" }, h("span", { class: "g-player-name", text: p.id === you.id ? "You" : p.name }), h("span", { class: "g-player-status", "data-score": p.id }))),
      ),
    );
    strip.dataset.for = `${you.id}:${partner.id}`;
  }
  for (const p of [you, partner]) {
    const el = /** @type {HTMLElement} */ (strip.querySelector(`[data-person="${p.id}"]`));
    const status = board.game === "codebreaker" ? codebreakerStatus(board, p.id) : board.game === "twentyfour" ? twentyFourStatus(board, p.id) : lastCloudStatus(board, p.id);
    /** @type {HTMLElement} */ (el.querySelector(".g-player-status")).textContent = status;
    el.classList.toggle("is-turn", board.game === "lastcloud" && board.turn === p.id && sess.phase === "playing");
  }

  const ctx = {
    me: you.id,
    you,
    partner,
    session: sess,
    live,
    note,
    move: (/** @type {import("../shared/games-protocol").GamesMove} */ m) => send({ type: "games-move", move: m }),
  };
  const root = $("board");
  const prev = prevBoard && prevBoard.game === board.game && prevSession?.match === sess.match ? prevBoard : null;
  const again = () => render();
  if (board.game === "codebreaker") renderCodebreaker(root, ctx, board, prev?.game === "codebreaker" ? prev : null, again);
  else if (board.game === "twentyfour") renderTwentyFour(root, ctx, board, prev?.game === "twentyfour" ? prev : null, again);
  else renderLastCloud(root, ctx, board, prev?.game === "lastcloud" ? prev : null, again);
  prevBoard = board;
  if (!live && sess.phase === "playing") timer = setTimeout(render, Math.max(50, startsAt - serverNow()));
}

/** The joint moment: both faces turn to each other, 3-2-1. */
let countdownFor = 0;
/**
 * @param {number} startsAt
 * @param {GamesPerson} you
 * @param {GamesPerson} partner
 */
function countdown(startsAt, you, partner) {
  const box = $("countdown");
  if (countdownFor !== startsAt) {
    countdownFor = startsAt;
    $("cdLeft").replaceChildren(createAvatar(avatarFor(you.role), { size: 132, label: you.name }));
    $("cdRight").replaceChildren(createAvatar(avatarFor(partner.role), { size: 132, label: partner.name }));
    box.classList.remove("is-on");
    void box.offsetWidth;
    box.classList.add("is-on");
  }
  box.hidden = false;
  const left = Math.ceil((startsAt - serverNow()) / 1000);
  const n = $("cdNumber");
  const text = String(Math.max(1, Math.min(3, left)));
  if (n.textContent !== text) {
    n.textContent = text;
    n.classList.remove("tick");
    void n.offsetWidth;
    n.classList.add("tick");
  }
  clearTimeout(cdTimer);
  cdTimer = setTimeout(() => {
    if (serverNow() < startsAt) countdown(startsAt, you, partner);
    else render();
  }, 120);
}
/** @type {ReturnType<typeof setTimeout> | undefined} */
let cdTimer;

// ---------- the result ----------
/**
 * @param {GamesSessionView} sess
 * @param {GamesPerson} you
 * @param {GamesPerson} partner
 */
function renderResult(sess, you, partner) {
  $("countdown").hidden = true;
  const winner = sess.winner === you.id ? you : partner;
  const loser = winner.id === you.id ? partner : you;
  $("winnerSeat").replaceChildren(createSeat(winner, { size: 132, label: true }));
  const title = $("winnerTitle");
  title.replaceChildren(h("span", { class: `g-name g-name-${winner.role}`, text: winner.id === you.id ? "You" : winner.name }), document.createTextNode(winner.id === you.id ? " win" : " wins"));
  // a film-night duel: whose film it is
  const line = picksLine(sess);
  $("winnerLine").textContent = line;
  $("winnerLine").hidden = !line;

  const b = sess.board;
  let detail = "";
  if (b?.game === "codebreaker") {
    const n = b.guesses[winner.id]?.length ?? 0;
    detail = b.cracked[winner.id] ? `Cracked the code in ${n} ${n === 1 ? "guess" : "guesses"}.` : "Neither code was cracked; the first to run out wins the tie.";
  } else if (b?.game === "twentyfour") {
    detail = `${b.points[winner.id] ?? 0} rounds to ${b.points[loser.id] ?? 0}.`;
  } else if (b?.game === "lastcloud") {
    detail = `${loser.id === you.id ? "You" : loser.name} took the last cloud.`;
  }
  $("resultDetail").textContent = detail;
  const t = sess.tally;
  $("tally").textContent = sess.match > 1 ? `This sitting: ${you.name} ${t[you.id] ?? 0}, ${partner.name} ${t[partner.id] ?? 0}` : "";

  // no rematch for tonight's duel: the film is chosen, the way on is the ticket
  const duel = !!sess.duel;
  $("rematchBtn").hidden = duel;
  $("homeBtn").hidden = duel;
  $("ticketsBtn").hidden = !duel;
  if (duel) {
    $("rematchNote").textContent = "";
    return;
  }

  const asked = sess.ready.includes(you.id);
  const theyAsked = sess.ready.includes(partner.id);
  const btn = /** @type {HTMLButtonElement} */ ($("rematchBtn"));
  btn.disabled = asked;
  btn.textContent = asked ? `Waiting for ${partner.name}` : "Play again";
  $("rematchNote").textContent = theyAsked && !asked ? `${partner.name} wants to play again.` : "";
}
$("rematchBtn").addEventListener("click", (ev) => {
  burst(/** @type {Element} */ (ev.currentTarget));
  send({ type: "games-rematch" });
});
$("homeBtn").addEventListener("click", () => {
  send({ type: "games-leave" });
  setTimeout(() => location.assign("/"), 120);
});
