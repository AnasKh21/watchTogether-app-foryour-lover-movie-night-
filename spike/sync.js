// Sync test client for the room engine (shared/protocol.ts). Plain JS.
"use strict";

const $ = (id) => document.getElementById(id);
const film = $("film");
const APPLE = "https://devstreaming-cdn.apple.com/videos/streaming/examples/img_bipbop_adv_example_fmp4/master.m3u8";
const sources = { apple: APPLE };

let ws = null;
let bootId = null;   // the server's boot id from hello
let leftByMe = false; // I pressed Leave
let me = null;
let offsetMs = 0; // serverTime ≈ Date.now() + offsetMs
let room = null;
let currentFilm = null;
let playTimer = null;
let lastSeekLatencyMs;
let lastSnapshotLog = "";

const serverNow = () => Date.now() + offsetMs;
const send = (m) => ws && ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify(m));
const log = (check, event, data) => send({ type: "log", check, event, data });

// ---------- the two faces (spike/call.js) ----------
const call = window.OurCall.createCall({
  send,
  log,
  serverNow,
  localVideo: $("myFace"),
  remoteVideo: $("theirFace"),
  onStatus: (s) => {
    $("theirBox").toggleAttribute("data-live", s.live);
    $("myBox").dataset.camera = s.camera;
    $("myBox").dataset.mic = s.mic;
  },
});
// Any tap: iOS may need a gesture to start her sound or retry the camera.
document.addEventListener("pointerdown", () => call.kick(), { capture: true, passive: true });

// ---------- films: the library (Jellyfin catalogue + our own prep) ----------
// Both screens use the app's stable film ids, so "start" means the same film.
let catalogue = [];
const STATE_LABEL = { none: "not prepared", queued: "queued", preparing: "preparing", ready: "ready", failed: "prep failed" };

async function loadFilms() {
  try {
    const r = await fetch("/api/films");
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const body = await r.json();
    catalogue = Array.isArray(body) ? body : body.films || [];
  } catch (e) {
    $("filmStatus").textContent = "Film library not reachable yet (Jellyfin starting?). The Apple sample still works.";
    return;
  }
  const keep = $("source").value;
  $("source").querySelectorAll("option[data-lib]").forEach((o) => o.remove());
  for (const f of catalogue) {
    sources[f.id] = `/films/${f.id}/master.m3u8`;
    const o = document.createElement("option");
    o.value = f.id;
    o.dataset.lib = "1";
    const pct = f.prepState === "preparing" && f.progress != null ? ` ${Math.round(f.progress * 100)}%` : "";
    o.textContent = `${f.name}${f.year ? ` (${f.year})` : ""} · ${STATE_LABEL[f.prepState] || f.prepState}${pct}`;
    $("source").append(o);
  }
  if (keep) $("source").value = keep;
  updateStartButton();
}

function selectedFilm() { return catalogue.find((f) => f.id === $("source").value) || null; }

function updateStartButton() {
  const f = selectedFilm();
  const btn = $("start");
  if (!f) { btn.textContent = "Start for both"; btn.dataset.action = "start"; $("filmStatus").textContent = ""; return; }
  if (f.prepState === "ready") { btn.textContent = "Start for both"; btn.dataset.action = "start"; $("filmStatus").textContent = "Ready to watch."; }
  else if (f.prepState === "preparing" || f.prepState === "queued") {
    btn.textContent = "Preparing…"; btn.dataset.action = "wait";
    $("filmStatus").textContent = `Preparing for the iPhones${f.progress != null ? `: ${Math.round(f.progress * 100)}%` : "…"} You can start once it's ready.`;
  } else {
    btn.textContent = "Prepare this film"; btn.dataset.action = "prepare";
    $("filmStatus").textContent = f.prepState === "failed" ? "Preparation failed last time. Try again; the laptop log says why." : "This film needs preparing once for iPhone (a few minutes).";
  }
}
$("source").addEventListener("change", updateStartButton);
loadFilms();
setInterval(() => { if (catalogue.some((f) => f.prepState === "preparing" || f.prepState === "queued")) loadFilms(); }, 3000);

// ---------- socket ----------
function connect() {
  const proto = location.protocol === "https:" ? "wss" : "ws";
  ws = new WebSocket(`${proto}://${location.host}/ws`);
  ws.onopen = () => {
    setConn("on", "connected");
    for (let i = 0; i < 5; i++) setTimeout(() => send({ type: "ping", clientSentAt: Date.now() }), i * 250);
    call.onSocketOpen();
  };
  ws.onclose = () => { setConn("off", "offline, retrying"); call.onSocketClose(); setTimeout(connect, 1500); };
  ws.onmessage = (ev) => onMessage(JSON.parse(ev.data));
}
function setConn(cls, text) { $("conn").className = "chip " + cls; $("conn").lastElementChild.textContent = text; }

let bestRtt = Infinity;
function onMessage(msg) {
  switch (msg.type) {
    case "hello":
      // A new bootId = the server restarted (maybe with new code): reload this page.
      if (bootId && msg.bootId !== bootId) { location.reload(); return; }
      bootId = msg.bootId;
      me = msg.you;
      offsetMs = msg.serverTime - Date.now();
      $("restartBtn").hidden = !msg.owner;
      // Opening the theatre means "I'm here", unless I pressed Leave.
      if (!leftByMe) send({ type: "rejoin" });
      break;
    case "server-restarting": $("restarting").hidden = false; break;
    case "pong": {
      const rtt = Date.now() - msg.clientSentAt;
      if (rtt < bestRtt) { bestRtt = rtt; offsetMs = msg.serverTime - (msg.clientSentAt + rtt / 2); }
      break;
    }
    case "snapshot": onSnapshot(msg.room); break;
    case "prepare": onPrepare(msg); break;
    case "play": onPlay(msg); break;
    case "seek": onSeek(msg.toPositionS); break;
    case "turn": call.onTurn(msg); break;
    case "signal": call.onSignal(msg); break;
  }
}

// ---------- prepare → ack ----------
function bufferedAhead() {
  const t = film.currentTime;
  for (let i = 0; i < film.buffered.length; i++) {
    if (film.buffered.start(i) <= t + 0.25 && film.buffered.end(i) >= t) return film.buffered.end(i) - t;
  }
  return 0;
}

// ---------- loading a film: native HLS on iPhone/Safari, hls.js elsewhere ----------
// Chrome/Edge on the PC claim "maybe" for HLS but fail (error 4), so any
// non-Apple browser with MediaSource uses hls.js. Safari keeps its own player.
let hls = null;
let currentPrep = null;
const isApple = /^Apple/.test(navigator.vendor || "");
const useHlsJs = (url) => /\.m3u8($|\?)/.test(url) && !isApple && window.Hls && Hls.isSupported();

function sourceFor(filmId) {
  if (filmId === "apple") return APPLE;
  if (/^[0-9a-f]{16}$/.test(filmId)) return `/films/${filmId}/master.m3u8`;
  return sources[filmId] || null;
}

function loadSource(url, timeoutMs = 20000) {
  return new Promise((resolve, reject) => {
    if (hls) { hls.destroy(); hls = null; }
    const ok = () => done();
    const bad = () => done(new Error(`video error ${film.error ? film.error.code : "?"}`));
    const t = setTimeout(() => done(new Error("timed out")), timeoutMs);
    function done(err) {
      clearTimeout(t);
      film.removeEventListener("loadedmetadata", ok);
      film.removeEventListener("error", bad);
      if (err) reject(err); else resolve();
    }
    film.addEventListener("loadedmetadata", ok);
    film.addEventListener("error", bad);
    if (useHlsJs(url)) {
      hls = new Hls({ enableWorker: true });
      hls.on(Hls.Events.ERROR, (_e, d) => { if (d.fatal) done(new Error(`hls.js ${d.type}/${d.details}`)); });
      hls.loadSource(url);
      hls.attachMedia(film);
    } else {
      film.removeAttribute("src");
      film.src = url;
      film.load();
    }
  });
}

async function onPrepare({ prepareId, filmId, positionS }) {
  clearTimeout(playTimer);
  currentPrep = prepareId;
  const stale = () => currentPrep !== prepareId; // a newer prepare (e.g. another film) took over

  if (currentFilm !== filmId) {
    const url = sourceFor(filmId);
    try {
      if (!url) throw new Error("unknown film");
      currentFilm = filmId;
      await loadSource(url);
    } catch (e) {
      currentFilm = null;
      log("film", "load-failed", { filmId, error: e.message, player: url && useHlsJs(url) ? "hls.js" : "native" });
      $("filmStatus").textContent = `This screen can't load the film (${e.message}).`;
      return; // no ack: the room shows "waiting for the other screen"
    }
    if (stale()) return;
    log("film", "loaded", { filmId, player: useHlsJs(url) ? "hls.js" : "native" });
  }
  film.pause();
  if (Math.abs(film.currentTime - positionS) > 0.05) {
    film.currentTime = positionS;
    await Promise.race([once(film, "seeked"), sleep(5000)]);
  }
  if (stale()) return;
  // iOS only buffers after a play attempt: nudge it muted, then stop.
  const wasMuted = film.muted;
  film.muted = true;
  await film.play().catch(() => {});
  film.pause();
  film.currentTime = positionS;
  film.muted = wasMuted;

  const t0 = Date.now();
  while (bufferedAhead() < 3 && Date.now() - t0 < 14000) {
    if (stale()) return;
    await sleep(200);
  }
  if (stale()) return;
  send({ type: "ack", prepareId, bufferedAheadS: bufferedAhead() });
}

// ---------- scheduled play ----------
function onPlay({ positionS, atServerTime }) {
  clearTimeout(playTimer);
  const wait = atServerTime - serverNow();
  const go = () => {
    const late = serverNow() - atServerTime;
    if (late > 200) {
      // Too late to start in sync: the room re-prepares both of us.
      send({ type: "missed", prepareId: room && room.prepareId });
      return;
    }
    film.currentTime = positionS + Math.max(0, late) / 1000;
    film.play().catch((e) => log("sync", "play-error", { name: e.name }));
  };
  if (wait <= 0) go();
  else playTimer = setTimeout(go, wait);
}

// ---------- drift correction from the server ----------
async function onSeek(toPositionS) {
  const t0 = performance.now();
  film.currentTime = toPositionS;
  await once(film, "seeked");
  lastSeekLatencyMs = Math.round(performance.now() - t0);
  log("sync", "seek", { toPositionS, latencyMs: lastSeekLatencyMs });
}

// ---------- room state ----------
let missedSent = null;
function onSnapshot(r) {
  room = r;
  // This page may load after the room already sent "prepare" (the evening flow
  // sends both phones here at the curtain). Catch up from the snapshot.
  if (r.state === "preparing" && r.prepareId && r.prepareId !== currentPrep && r.filmId) {
    onPrepare({ prepareId: r.prepareId, filmId: r.filmId, positionS: r.anchor.positionS });
  }
  // Arrived while the film is already playing: ask the room to re-sync both of us.
  if (r.state === "playing" && r.filmId && currentFilm !== r.filmId && r.prepareId && missedSent !== r.prepareId) {
    missedSent = r.prepareId;
    send({ type: "missed", prepareId: r.prepareId });
  }
  const mePerson = r.people.find((p) => p.id === me);
  const other = r.people.find((p) => p.id !== me);

  if (r.state === "paused" || r.state === "hold" || r.state === "ended") {
    clearTimeout(playTimer);
    film.pause();
    if (Math.abs(film.currentTime - r.anchor.positionS) > 0.3) film.currentTime = r.anchor.positionS;
  }
  film.muted = r.duck && !(mePerson && mePerson.mic === "whispering") ? true : false;

  // Faces: big while paused, small in the corner while the film plays.
  call.onSnapshot(r, me);
  $("theatre").classList.toggle("faces-big", r.state === "paused");
  $("theirBox").toggleAttribute("data-speaking", !!other && other.mic !== "muted");
  $("theirName").textContent = other ? other.name : "";
  $("theirLens").dataset.initial = other && other.name ? other.name.trim().charAt(0).toUpperCase() : "?";

  const label = {
    idle: "Waiting to start",
    preparing: "Getting ready…",
    playing: "Playing together",
    hold: r.hold && r.hold.reason === "buffer" ? `Waiting for a connection…` : "Waiting for the other screen…",
    paused: r.pause && r.pause.reason === "left"
      ? `${nameOf(r, r.pause.by) === "you" ? "You" : nameOf(r, r.pause.by)} left · the film keeps its place`
      : r.pause && r.pause.reason === "restart"
      ? "The cinema restarted · tap I'm ready to continue"
      : r.pause && r.pause.reason === "away"
      ? `${nameOf(r, r.pause.by)} stepped away`
      : `Paused by ${nameOf(r, r.pause && r.pause.by)}${r.pause && r.pause.reason ? ` · "${r.pause.reason}"` : ""}`,
    ended: "The night ended",
  }[r.state];
  $("state").textContent = label;
  $("pauseBtn").hidden = r.state === "paused" || r.state === "ended" || r.state === "idle";
  $("readyBtn").hidden = r.state !== "paused";
  $("readyBtn").textContent = mePerson && mePerson.ready ? "Waiting for the other…" : "I'm ready";
  const muted = !!(mePerson && mePerson.selfMuted);
  $("muteBtn").setAttribute("aria-pressed", String(muted));
  $("muteBtn").textContent = muted ? "🔇 Muted" : "🎤 Mic on";

  $("people").textContent = r.people
    .map((p) => `${p.id === me ? "You" : p.name}: ${p.left ? "left" : p.connected ? (p.away ? "away" : "here") : "not connected"}, mic ${p.mic}${p.selfMuted ? " (muted)" : ""}${p.ready ? ", ready" : ""}`)
    .join("\n");

  const key = `${r.state}:${r.pause && r.pause.reason}:${other && other.away}`;
  if (key !== lastSnapshotLog) { lastSnapshotLog = key; log("sync", "state", { state: r.state, pause: r.pause, hold: r.hold }); }
}
const nameOf = (r, id) => (id === me ? "you" : (r.people.find((p) => p.id === id) || {}).name || "someone");

// ---------- reports + heartbeat ----------
// "Still here" every second: the room calls someone away after 4 s of silence
// (AWAY_AFTER_MS), so four beats must be lost in a row, not two (two late beats
// on a busy device used to pause the film for both). test/room/beat.test.ts checks it.
const BEAT_INTERVAL_MS = 1000;
// Only while the page is visible: a hidden page says so once ("hidden") and goes quiet.
setInterval(() => { if (document.visibilityState === "visible") send({ type: "beat" }); }, BEAT_INTERVAL_MS);
setInterval(() => {
  if (!room || room.state !== "playing" || film.paused) return;
  const msg = { type: "report", positionS: film.currentTime, bufferedAheadS: bufferedAhead() };
  if (lastSeekLatencyMs !== undefined) msg.seekLatencyMs = lastSeekLatencyMs;
  send(msg);
  // Wave 0 quality sample: Safari plays HLS natively, so the rendition is only
  // visible as the picture height (main = source height, fallback = 720p).
  // `npm run spikelog` turns these into "% of time on main".
  log("film", "quality", { filmId: currentFilm, videoHeight: film.videoHeight, videoWidth: film.videoWidth, positionS: Math.round(film.currentTime) });
  const expected = room.anchor.positionS + Math.max(0, serverNow() - room.anchor.atServerTime) / 1000;
  $("sync").textContent = `Position ${film.currentTime.toFixed(2)} s · expected ${expected.toFixed(2)} s · drift ${Math.round((film.currentTime - expected) * 1000)} ms · buffer ${bufferedAhead().toFixed(1)} s · clock offset ${Math.round(offsetMs)} ms`;
}, 5000);

// When the page comes back, the socket reconnects and the snapshot restores
// state; the call re-acquires a dead camera and restarts ICE.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible") {
    // App switch or locked screen: pause for both right away (no 10 s wait).
    send({ type: "hidden" });
    return;
  }
  send({ type: "beat" }); // back: clears "away" at once
  if (ws && ws.readyState !== WebSocket.OPEN) { try { ws.close(); } catch {} }
  call.onVisible();
});

// ---------- buttons ----------
$("start").onclick = async () => {
  film.muted = false; // the tap unlocks sound on iOS
  const action = $("start").dataset.action || "start";
  if (action === "wait") return;
  if (action === "prepare") {
    const r = await fetch(`/api/films/${$("source").value}/prepare`, { method: "POST" });
    log("library", "prepare", { status: r.status });
    return loadFilms();
  }
  send({ type: "start", filmId: $("source").value, positionS: 0 });
};
// ---------- recovery: Resync → Leave → Restart ----------
$("resyncBtn").onclick = () => {
  $("recoverHint").textContent = "Resyncing both screens…";
  if (!ws || ws.readyState !== WebSocket.OPEN) { try { ws && ws.close(); } catch {} } // onclose reconnects
  send({ type: "resync" });
  call.onVisible(); // re-check camera and restart the call's connection
  log("recover", "resync", {});
};
$("leaveBtn").onclick = () => {
  leftByMe = !leftByMe;
  send({ type: leftByMe ? "leave" : "rejoin" });
  $("leaveBtn").textContent = leftByMe ? "↩︎ Come back" : "🚪 Leave";
  $("recoverHint").textContent = leftByMe ? "You left. The film is paused for both and keeps its place." : "Welcome back. Tap I'm ready when you are.";
};
$("restartBtn").onclick = async () => {
  $("restartBtn").disabled = true;
  $("recoverHint").textContent = "Restarting with the latest code…";
  const r = await fetch("/api/restart", { method: "POST" }).catch(() => null);
  if (!r || !r.ok) { $("restartBtn").disabled = false; $("recoverHint").textContent = "Couldn't restart. Use npm run restart on the laptop."; }
};

$("muteBtn").onclick = () => {
  const mePerson = room && room.people.find((p) => p.id === me);
  send({ type: "self-mute", muted: !(mePerson && mePerson.selfMuted) });
};
$("pauseBtn").onclick = () => send({ type: "pause", reason: $("reason").value.trim() || undefined });
$("readyBtn").onclick = () => { film.play().then(() => film.pause()).catch(() => {}); send({ type: "ready" }); };
const whisper = $("whisper");
whisper.addEventListener("pointerdown", (e) => { e.preventDefault(); whisper.classList.add("held"); send({ type: "mic", state: "whispering" }); });
for (const ev of ["pointerup", "pointercancel", "pointerleave"]) {
  whisper.addEventListener(ev, () => { if (!whisper.classList.contains("held")) return; whisper.classList.remove("held"); send({ type: "mic", state: "muted" }); });
}

// ---------- subtitles drawn by the app ----------
function wireSubtitles() {
  const tracks = Array.from(film.textTracks || []);
  const track = tracks.find((t) => t.kind === "subtitles" || t.kind === "captions");
  if (!track) return;
  tracks.forEach((t) => (t.mode = "disabled"));
  track.mode = "hidden";
  track.oncuechange = () => { $("subs").textContent = Array.from(track.activeCues || []).map((c) => c.text.replace(/<[^>]+>/g, "")).join("\n"); };
}
if (film.textTracks) film.textTracks.addEventListener("addtrack", wireSubtitles);

// ---------- helpers ----------
function once(el, ev) { return new Promise((r) => el.addEventListener(ev, r, { once: true })); }
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

connect();
