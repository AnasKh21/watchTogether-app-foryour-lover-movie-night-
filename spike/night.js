// Night test bench (shared/night-protocol.ts). Plain JS, one file.
// The server decides everything; this page shows the snapshot, measures the
// games locally (offset-corrected clock) and sends what the player did.
// The socket and the clock come from web/lib.
import { createSocket } from "/lib/socket.js";
import { createClock } from "/lib/clock.js";

const $ = (id) => document.getElementById(id);

let me = null;
let night = null;
let prev = null;
let leaving = false;

const socket = createSocket({
  onOpen: () => {
    setConn("on", "connected");
    send({ type: "night-join" });
    clock.measure();
  },
  onClose: () => { setConn("off", "offline, retrying"); clock.stop(); },
  shouldReconnect: () => !leaving,
  onMessage: (msg) => onMessage(msg),
});
const send = socket.send;
const clock = createClock({ send });
const serverNow = clock.now;
const log = (event, data) => {
  send({ type: "log", check: "night", event, data });
  $("log").textContent = `${new Date().toLocaleTimeString()} ${event} ${data ? JSON.stringify(data) : ""}\n` + $("log").textContent.slice(0, 4000);
};

// ---------- notifications (built in parallel: only if /notify.js is there) ----------
const notifier = window.OurNotify || null;
if (notifier) {
  try {
    if (typeof notifier.subscribeButton === "function") {
      const el = notifier.subscribeButton();
      if (el) $("subscribeSlot").append(el);
    } else if (typeof notifier.subscribe === "function") {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "ghost";
      b.textContent = "Turn on notifications";
      b.onclick = () => notifier.subscribe();
      $("subscribeSlot").append(b);
    }
  } catch (e) {
    log("notify-ui-error", { message: e.message });
  }
}
const chime = () => { try { if (notifier && typeof notifier.chime === "function") notifier.chime(); } catch {} };

// ---------- socket ----------
function setConn(cls, text) { $("conn").className = "chip " + cls; $("conn").lastElementChild.textContent = text; }

function onMessage(msg) {
  switch (msg.type) {
    case "hello": me = msg.you; break;
    case "pong": clock.onPong(msg); break;
    case "night": onSnapshot(msg.night); break;
    case "night-rope": onRope(msg); break;
    // room messages ("snapshot", "prepare", …) belong to the sync page
  }
}

// ---------- helpers ----------
const partner = () => (night ? night.people.find((p) => p.id !== me) : null);
const nameOf = (id) => (id === me ? "You" : (night && night.people.find((p) => p.id === id) || {}).name || "Someone");
const filmOf = (id) => (night && night.deck ? night.deck.find((f) => f.id === id) : null);
const filmName = (id) => { const f = filmOf(id); return f ? `${f.name}${f.year ? ` (${f.year})` : ""}` : id; };
function setPoster(img, f) {
  if (f && f.posterUrl) { img.src = f.posterUrl; img.hidden = false; } else { img.removeAttribute("src"); img.hidden = true; }
}

// ---------- snapshot → screen ----------
function onSnapshot(s) {
  prev = night;
  night = s;
  const other = partner();

  // Chime when the partner calls or arrives.
  if (prev && other) {
    const was = prev.people.find((p) => p.id === other.id);
    if (s.calledBy === other.id && prev.calledBy !== other.id) chime();
    else if (was && !was.present && other.present) chime();
  }
  if (!prev || prev.state !== s.state || prev.practice !== s.practice) log("state", { state: s.state, practice: s.practice });

  for (const sec of document.querySelectorAll("section[data-step]")) sec.classList.toggle("on", sec.dataset.step === s.state);
  $("leave").hidden = s.state === "idle" || s.state === "screening";
  $("leave").textContent = s.practice ? "Stop" : s.state === "lobby" ? "Cancel" : "Leave";

  labelInvite(s.people);
  $("people").replaceChildren(...s.people.map((p) => {
    const c = document.createElement("span");
    c.className = "chip";
    c.toggleAttribute("data-here", p.present);
    c.innerHTML = `<i class="dot"></i><span></span>`;
    c.lastElementChild.textContent = `${p.id === me ? "You" : p.name} · ${p.present ? "here" : "away"}`;
    return c;
  }));

  renderPlay(s);
  renderLobby(s);
  renderChoosing(s);
  renderNominating(s);
  renderDuel(s);
  renderTicket(s);

  // Go to the theatre only when the curtain opens while this page is open,
  // not every time the page is opened during a film (that trapped people out
  // of the evening page: no Invite, no Play a game).
  if (s.state === "curtain") setTimeout(goToScreen, 1500);
  if (s.state === "screening" && prevState === "curtain") goToScreen();
  // The mind duel is played on the games page: go there when it starts (not
  // every time this page opens, so the evening stays reachable mid-duel).
  if (s.state === "duel" && s.duel && s.duel.mind && !s.duel.mind.winner && prevState === "nominating") setTimeout(goToDuel, 2200);
  prevState = s.state;
}
let prevState = null;

function goToDuel() {
  if (leaving || !night || night.state !== "duel" || !night.duel || !night.duel.mind) return;
  leaving = true;
  log("to-duel", { game: night.duel.mind.game });
  location.assign("/games");
}

const MIND_GAMES = { codebreaker: "Codebreaker", twentyfour: "Twenty-four", lastcloud: "Last cloud" };

function goToScreen() {
  if (leaving) return;
  leaving = true;
  log("to-screen");
  setTimeout(() => location.assign("/sync.html"), 150);
}

function renderLobby(s) {
  if (s.state !== "lobby") return;
  const other = partner();
  $("lobbyTitle").textContent = s.calledBy === me ? "You called" : `${nameOf(s.calledBy)} wants to watch a film 🍿`;
  $("lobbyText").textContent = other && other.present ? "Both here!" : `Waiting for ${other ? other.name : "them"} to open this page…`;
  $("ringAgain").hidden = s.calledBy !== me;
}

// "Play a game": a practice duel, no film at stake. Needs both on this page.
function renderPlay(s) {
  const other = partner();
  const here = !!(other && other.present);
  for (const b of document.querySelectorAll("[data-play]")) b.disabled = !here;
  for (const h of document.querySelectorAll("[data-play-hint]")) {
    h.hidden = here;
    h.textContent = `${other ? other.name : "They"} isn't on this page yet. Open it together to play.`;
  }
}

function renderChoosing(s) {
  if (s.state !== "choosing") return;
  $("deckError").textContent = s.deckError || "";
  if (!s.deck) { $("swipeProgress").textContent = "Dealing the cards…"; $("swipeCard").hidden = true; return; }
  const other = partner();
  const total = s.deck.length;
  $("swipeProgress").textContent = `You ${s.votedCount[me] || 0}/${total} · ${other ? other.name : "them"} ${other ? s.votedCount[other.id] || 0 : 0}/${total}`;
  const next = s.deck.find((f) => !(f.id in s.myVotes));
  $("swipeCard").hidden = !next;
  $("swipeWaiting").hidden = !!next || total === 0;
  $("swipeWaiting").textContent = `All swiped. Waiting for ${other ? other.name : "them"}… (or tap Done)`;
  $("doneBtn").hidden = total === 0;
  if (next) {
    $("swipeCard").dataset.film = next.id;
    setPoster($("poster"), next);
    $("cardTitle").textContent = `${next.name}${next.year ? ` (${next.year})` : ""}${next.prepState === "ready" ? " · ready" : ""}`;
  }
}

function renderResultLine(s) {
  const r = s.result;
  if (!r) return "";
  const ended = r.endedBy === "all-voted" ? "" : ` ${nameOf(r.endedBy)} tapped Done.`;
  if (r.matches.length === 0) return `No match tonight.${ended} Each picks one film from the deck.`;
  const list = r.matches.map((m) => `${filmName(m.filmId)}${m.cuddles.length ? " 💞".repeat(m.cuddles.length) : ""}`).join(", ");
  return `${r.matches.length} matches: ${list}.${ended}`;
}

function renderNominating(s) {
  if (s.state !== "nominating") return;
  const n = s.nominations || { mine: null, done: [] };
  const other = partner();
  $("nomTitle").textContent = s.result && s.result.matches.length ? "It's a match… or several" : "No match";
  $("nomText").textContent = `${renderResultLine(s)} ${n.mine
    ? (other && n.done.includes(other.id) ? "" : `Waiting for ${other ? other.name : "them"}… (you can still change)`)
    : "Pick your film."}`;
  $("pool").replaceChildren(...s.result.pool.map((id) => {
    const li = document.createElement("li");
    const b = document.createElement("button");
    b.type = "button";
    const m = s.result.matches.find((x) => x.filmId === id);
    b.textContent = `${filmName(id)}${m && m.cuddles.length ? " 💞" : ""}`;
    b.dataset.filmId = id; // e2e: pick a prepared film when there are several matches
    b.setAttribute("aria-pressed", String(n.mine === id));
    b.onclick = () => send({ type: "night-nominate", filmId: id });
    li.append(b);
    return li;
  }));
}

function renderTicket(s) {
  if (s.state === "curtain" && s.ticket) {
    const f = s.ticket.film;
    $("curtainTitle").textContent = f ? `${f.name}${f.year ? ` (${f.year})` : ""}` : "";
  }
  if (s.state !== "ticket" || !s.ticket) return;
  const c = s.choice;
  let line = "";
  if (c.how === "duel") {
    const pop = c.popcorn === me ? "you make" : `${nameOf(c.popcorn)} makes`;
    const mind = s.duel && s.duel.mind;
    const how = !mind ? "" : mind.forfeit ? `${nameOf(c.popcorn)} left the game. ` : `${c.winner === me ? "You" : nameOf(c.winner)} won ${MIND_GAMES[mind.game] || "the duel"}. `;
    line = `${how}${c.winner === me ? "You pick" : `${nameOf(c.winner)} picks`} the film! ${pop[0].toUpperCase() + pop.slice(1)} the popcorn 🍿`;
  } else if (c.how === "match") line = "It's a match 💞";
  else line = "You both picked it 💞";
  $("choiceLine").textContent = line;
  const f = s.ticket.film;
  setPoster($("ticketPoster"), f);
  $("ticketTitle").textContent = f ? `${f.name}${f.year ? ` (${f.year})` : ""}` : s.ticket.filmId;
  const t = s.ticket;
  const pct = t.prepState === "ready" ? 100 : t.progress || 0;
  $("prepBar").style.width = `${pct}%`;
  const other = partner();
  const wait = other && !other.present ? ` Waiting for ${other.name} to be here.` : "";
  $("prepText").textContent = t.error
    ? `Preparation problem: ${t.error}`
    : t.prepState === "ready" ? `Ready.${wait}` : `Preparing for the iPhones: ${Math.round(pct)}%… (${t.prepState})${wait}`;
}

// ---------- duel ----------
let flashTimer = null;
let flashShownAt = null; // performance.now() when the flash was painted
let drawnSeq = 0;        // the quickdraw round we already answered
let tug = { seq: 0, count: 0, sentFinal: false, them: 0, timer: null };

function renderDuel(s) {
  if (s.state !== "duel" || !s.duel) { renderPracticeOver(null); return; }
  const d = s.duel;
  const other = partner();
  $("openDuel").hidden = !d.mind;
  if (d.mind) {
    // A film night's duel: a mind game on the games page decides the film.
    const game = MIND_GAMES[d.mind.game] || "A mind game";
    renderPracticeOver(null);
    $("quickdraw").hidden = true;
    $("tug").hidden = true;
    $("lastRound").textContent = "";
    $("duelTitle").textContent = `Mind duel: ${game} decides tonight's film`;
    $("score").textContent = `Your film: ${filmName(d.nominees[me])} · ${other ? `${other.name}'s: ${filmName(d.nominees[other.id])}` : ""}`;
    $("duelText").textContent = `Play it on both phones. Whoever wins picks the film.`;
    $("openDuel").textContent = `Open ${game}`;
    return;
  }
  $("score").textContent = `You ${d.wins[me] || 0} — ${d.wins[other && other.id] || 0} ${other ? other.name : ""}`;
  $("duelTitle").textContent = s.practice
    ? "Practice round 🎮"
    : `Duel: ${filmName(d.nominees[me])} vs ${filmName(other && d.nominees[other.id])}`;
  const last = d.history[d.history.length - 1];
  $("lastRound").textContent = last ? describeOutcome(last) : "";
  renderPracticeOver(s.practiceResult);

  const r = d.round;
  $("quickdraw").hidden = !r || r.game !== "quickdraw";
  $("tug").hidden = !r || r.game !== "tug";
  if (d.paused) {
    $("duelText").textContent = `Paused: waiting for ${d.paused.waitingFor.map(nameOf).join(" & ")} to come back (forfeit at ${new Date(d.paused.forfeitAt - clock.offsetMs()).toLocaleTimeString()}).`;
    return;
  }
  if (!r) { if (s.practiceResult) $("duelText").textContent = ""; return; }
  $("duelText").textContent = `Round ${r.no}: ${r.game === "quickdraw" ? "Cinema Quickdraw. Tap the moment it flashes." : "Heart Tug-of-War. Tap as fast as you can for 10 s."}`;
  if (r.game === "quickdraw") setupQuickdraw(r);
  else setupTug(r);
}

let practiceTimer = null;
function renderPracticeOver(res) {
  clearInterval(practiceTimer);
  $("practiceOver").hidden = !res;
  if (!res) return;
  const wins = res.winner === me ? "You win" : `${nameOf(res.winner)} wins`;
  const pop = res.popcorn === me ? "You make" : `${nameOf(res.popcorn)} makes`;
  $("practiceLine").textContent = `${wins} the duel! ${pop} the popcorn 🍿`;
  const tickBack = () => {
    const s = Math.max(0, Math.ceil((res.backAt - serverNow()) / 1000));
    $("practiceBackIn").textContent = `Back in ${s} s…`;
  };
  tickBack();
  practiceTimer = setInterval(tickBack, 500);
}

function describeOutcome(o) {
  const who = o.winner ? `${nameOf(o.winner)} won round ${o.no}` : `Round ${o.no} replayed`;
  const bits = Object.entries(o.detail).map(([id, x]) =>
    `${nameOf(id)}: ${x.taps !== undefined ? `${x.taps} taps` : x.falseStart ? "false start" : x.reactionMs == null ? "no answer" : `${Math.round(x.reactionMs)} ms`}`);
  return `${who} (${o.reason}). ${bits.join(" · ")}`;
}

function setupQuickdraw(r) {
  const btn = $("flash");
  if (btn.dataset.seq !== String(r.seq)) {
    btn.dataset.seq = String(r.seq);
    btn.dataset.phase = "wait";
    btn.textContent = "Get ready…";
    flashShownAt = null;
    clearTimeout(flashTimer);
    const showAt = () => { btn.dataset.phase = "armed"; btn.textContent = "Wait for it…"; };
    setTimeout(showAt, Math.max(0, r.readyAt - serverNow()));
    flashTimer = setTimeout(() => {
      if (drawnSeq === r.seq) return;
      btn.dataset.phase = "flash";
      btn.textContent = "TAP!";
      requestAnimationFrame(() => { flashShownAt = performance.now(); });
    }, Math.max(0, r.flashAt - serverNow()));
  }
  if (r.answered.includes(me)) btn.textContent = btn.dataset.phase === "early" ? "False start! Waiting…" : "Waiting for the other…";
}

$("flash").addEventListener("pointerdown", (e) => {
  e.preventDefault();
  const r = night && night.duel && night.duel.round;
  if (!r || r.game !== "quickdraw" || drawnSeq === r.seq) return;
  if (serverNow() < r.readyAt) return; // not shown yet: not a false start
  drawnSeq = r.seq;
  if (flashShownAt === null) {
    clearTimeout(flashTimer);
    $("flash").dataset.phase = "early";
    $("flash").textContent = "False start!";
    send({ type: "night-draw", seq: r.seq, falseStart: true });
    log("quickdraw", { seq: r.seq, falseStart: true });
    return;
  }
  const reactionMs = Math.max(0, Math.round(e.timeStamp - flashShownAt));
  $("flash").textContent = `${reactionMs} ms`;
  send({ type: "night-draw", seq: r.seq, reactionMs });
  log("quickdraw", { seq: r.seq, reactionMs });
});

function setupTug(r) {
  if (tug.seq === r.seq) return;
  clearInterval(tug.timer);
  tug = { seq: r.seq, count: 0, sentFinal: false, them: 0, timer: null };
  drawRope();
  tug.timer = setInterval(() => {
    const t = serverNow();
    const area = $("tapArea");
    if (t < r.startsAt) { area.disabled = true; area.textContent = `Ready… ${Math.ceil((r.startsAt - t) / 1000)}`; return; }
    if (t < r.endsAt) {
      area.disabled = false;
      area.textContent = `Tap! ${Math.ceil((r.endsAt - t) / 1000)} s`;
      send({ type: "night-taps", seq: r.seq, count: tug.count, final: false });
      return;
    }
    area.disabled = true;
    area.textContent = `${tug.count} taps`;
    if (!tug.sentFinal) {
      tug.sentFinal = true;
      send({ type: "night-taps", seq: r.seq, count: tug.count, final: true });
      log("tug", { seq: r.seq, count: tug.count });
    }
    clearInterval(tug.timer);
  }, 250);
}

$("tapArea").addEventListener("pointerdown", (e) => {
  e.preventDefault();
  const r = night && night.duel && night.duel.round;
  if (!r || r.game !== "tug" || r.seq !== tug.seq) return;
  const t = serverNow();
  if (t < r.startsAt || t >= r.endsAt) return;
  tug.count++;
  drawRope();
});

function onRope(msg) {
  if (msg.seq !== tug.seq) return;
  const other = partner();
  if (other) tug.them = msg.counts[other.id] || 0;
  drawRope();
}

function drawRope() {
  const other = partner();
  const total = tug.count + tug.them;
  const lead = total ? (tug.count - tug.them) / total : 0; // -1..1, towards you on the left
  $("ropeKnot").style.left = `${50 - lead * 45}%`;
  $("ropeMe").textContent = `you ${tug.count}`;
  $("ropeThem").textContent = `${other ? other.name : "them"} ${tug.them}`;
}

// ---------- buttons ----------
$("letsWatch").onclick = () => send({ type: "night-call" });
// The invite button carries her name ("Invite Jinane 🍿"): the final design
// turns it into tapping her profile.
function labelInvite(people) {
  const other = (people || []).find((p) => p.id !== me);
  if (other) $("letsWatch").textContent = `Invite ${other.name} 🍿`;
}
$("ringAgain").onclick = () => send({ type: "night-call" });
$("leave").onclick = () => send(night && night.practice ? { type: "night-practice-stop" } : { type: "night-leave" });
for (const b of document.querySelectorAll("[data-play]")) b.onclick = () => send({ type: "night-practice" });
for (const b of document.querySelectorAll("[data-new-evening]")) b.onclick = () => send({ type: "night-call" });
$("rematch").onclick = () => send({ type: "night-practice" });
$("practiceBack").onclick = () => send({ type: "night-practice-stop" });
$("doneBtn").onclick = () => send({ type: "night-done" });
for (const b of document.querySelectorAll("[data-vote]")) {
  b.onclick = () => {
    const filmId = $("swipeCard").dataset.film;
    if (filmId) send({ type: "night-vote", filmId, vote: b.dataset.vote });
  };
}

// The socket drops when the phone sleeps: reconnect (and re-join) on return.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible") return;
  socket.revive();
});

socket.connect();
