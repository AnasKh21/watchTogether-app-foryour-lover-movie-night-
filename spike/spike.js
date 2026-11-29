// Our Cinema iPhone spike (build task T1). Plain JS, no build step.
// Every result goes to the laptop over the WebSocket (eng review O3: no Mac,
// so no Safari Web Inspector), with an HTTP fallback.
"use strict";

const $ = (id) => document.getElementById(id);
const film = $("film");
const face = $("face");
const conn = $("conn");

// ---------- logging ----------
let ws = null;
const queue = [];

function log(check, event, data) {
  const msg = { type: "log", check, event, data };
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  else queue.push(msg);
}

function flushQueue() {
  while (queue.length && ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(queue.shift()));
}

// If the socket is down when the page hides, don't lose what's queued.
function flushOverHttp() {
  while (queue.length) {
    const { check, event, data } = queue.shift();
    fetch("/api/log", { method: "POST", body: JSON.stringify({ check, event, data }), keepalive: true }).catch(() => {});
  }
}

window.addEventListener("error", (e) => log("err", "error", { message: String(e.message), at: `${e.filename}:${e.lineno}` }));
window.addEventListener("unhandledrejection", (e) => log("err", "rejection", { message: String(e.reason && e.reason.message || e.reason) }));

// ---------- WebSocket with reconnect + clock offset ----------
let wsOpenWaiters = [];
let pingTimer = null;

function setConn(state, text) {
  conn.className = "chip " + state;
  conn.lastElementChild.textContent = text;
}

function connect() {
  const proto = location.protocol === "https:" ? "wss" : "ws";
  ws = new WebSocket(`${proto}://${location.host}/ws`);
  ws.onopen = () => {
    setConn("on", "laptop connected");
    flushQueue();
    wsOpenWaiters.forEach((r) => r());
    wsOpenWaiters = [];
    measureClock();
  };
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.type === "pong") onPong(msg);
  };
  ws.onclose = () => {
    setConn("off", "laptop offline, retrying");
    clearInterval(pingTimer);
    setTimeout(connect, 1500);
  };
}

function waitForSocket(timeoutMs) {
  if (ws && ws.readyState === WebSocket.OPEN) return Promise.resolve(true);
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(false), timeoutMs);
    wsOpenWaiters.push(() => { clearTimeout(t); resolve(true); });
  });
}

const rtts = [];
function measureClock() {
  rtts.length = 0;
  let n = 0;
  clearInterval(pingTimer);
  pingTimer = setInterval(() => {
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({ type: "ping", clientSentAt: Date.now() }));
    if (++n >= 5) clearInterval(pingTimer);
  }, 300);
}
function onPong({ clientSentAt, serverTime }) {
  const now = Date.now();
  const rtt = now - clientSentAt;
  rtts.push({ rtt, offset: serverTime - (clientSentAt + rtt / 2) });
  if (rtts.length === 5) {
    const best = rtts.reduce((a, b) => (a.rtt <= b.rtt ? a : b));
    log("clock", "offset", { bestRttMs: best.rtt, offsetMs: Math.round(best.offset), rtts: rtts.map((r) => r.rtt) });
  }
}

// ---------- device ----------
const standalone = navigator.standalone === true || matchMedia("(display-mode: standalone)").matches;
const device = {
  ua: navigator.userAgent,
  mode: standalone ? "home-screen app" : "browser tab",
  viewport: `${innerWidth}x${innerHeight}@${devicePixelRatio}`,
  secure: isSecureContext,
};
$("device").textContent = `${device.mode} · ${device.viewport} · ${isSecureContext ? "HTTPS ok" : "NOT HTTPS: camera and wake lock will fail"}`;
log("S10", "device", device);

// ---------- film source ----------
fetch("/api/media").then((r) => r.json()).then((files) => {
  for (const f of files) {
    const o = document.createElement("option");
    o.value = "/media/" + f.split("/").map(encodeURIComponent).join("/");
    o.textContent = "Your file: " + f;
    $("source").append(o);
  }
}).catch(() => {});

$("load").onclick = () => {
  film.src = $("source").value;
  film.load();
  log("film", "load", { src: film.src.startsWith(location.origin) ? "own file" : "apple sample" });
};
$("play").onclick = () => {
  if (!film.paused) return film.pause();
  // A new Load interrupts a pending play(); that's expected, not an error.
  film.play().catch((e) => { if (e.name !== "AbortError") log("film", "play-error", { name: e.name, message: e.message }); });
};
film.addEventListener("play", () => ($("play").textContent = "Pause"));
film.addEventListener("pause", () => ($("play").textContent = "Play"));
film.addEventListener("error", () => log("film", "error", { code: film.error && film.error.code }));
// If Apple's fullscreen player takes over, S1 fails by itself.
film.addEventListener("webkitbeginfullscreen", () => { log("S1", "native-fullscreen", {}); mark("S1", "fail"); });

// ---------- subtitles rendered by the app, not the native player ----------
function wireSubtitles() {
  const tracks = Array.from(film.textTracks || []);
  log("subs", "tracks", tracks.map((t) => ({ kind: t.kind, lang: t.language, label: t.label })));
  const track = tracks.find((t) => t.kind === "subtitles" || t.kind === "captions");
  if (!track) return;
  tracks.forEach((t) => (t.mode = "disabled"));
  track.mode = "hidden";
  track.oncuechange = () => {
    const cues = Array.from(track.activeCues || []);
    $("subs").textContent = cues.map((c) => c.text.replace(/<[^>]+>/g, "")).join("\n");
  };
}
film.addEventListener("loadedmetadata", () => {
  log("film", "metadata", { duration: film.duration, w: film.videoWidth, h: film.videoHeight });
  wireSubtitles();
});
if (film.textTracks) film.textTracks.addEventListener("addtrack", wireSubtitles);

// ---------- manual answers ----------
function mark(check, state) {
  const li = document.querySelector(`li[data-check="${check}"]`);
  if (li) li.dataset.state = state;
}
document.querySelectorAll(".answers button").forEach((b) => {
  b.onclick = () => {
    const check = b.closest("li").dataset.check;
    mark(check, b.dataset.answer);
    log(check, "answer", { answer: b.dataset.answer, mode: device.mode, duckMode });
  };
});

// ---------- S2: camera + mic once, mic muted ----------
let stream = null;
async function startCamera(reason) {
  const t0 = performance.now();
  stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: 640 }, audio: true });
  stream.getAudioTracks().forEach((t) => (t.enabled = false));
  face.srcObject = stream;
  log("S2", "camera-on", {
    reason,
    ms: Math.round(performance.now() - t0),
    tracks: stream.getTracks().map((t) => `${t.kind}:${t.readyState}:${t.enabled ? "on" : "muted"}`),
  });
}
$("cam").onclick = () => startCamera("button").catch((e) => log("S2", "camera-error", { name: e.name, message: e.message }));

// ---------- S4: whisper ducking chain (GainNode → muted → none) ----------
let audioCtx = null;
let gain = null;
let duckMode = "none";

$("duck").onclick = () => {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (!gain) {
      const src = audioCtx.createMediaElementSource(film);
      gain = audioCtx.createGain();
      src.connect(gain).connect(audioCtx.destination);
    }
    audioCtx.resume();
    duckMode = "gain";
    // Eng review Q1: an iOS interruption suspends the context and the film
    // goes silent. Resume it; if that fails, fall back to the mute toggle.
    audioCtx.onstatechange = () => {
      log("S4", "audio-state", { state: audioCtx.state });
      if (audioCtx.state === "suspended" || audioCtx.state === "interrupted") {
        audioCtx.resume().catch(() => { duckMode = "muted"; log("S4", "fallback-muted", {}); });
      }
    };
    log("S4", "routed", { state: audioCtx.state });
    $("duck").setAttribute("aria-pressed", "true");
  } catch (e) {
    duckMode = "muted";
    log("S4", "route-error", { name: e.name, message: e.message });
  }
};
$("duckMuted").onclick = () => { duckMode = "muted"; log("S4", "mode", { duckMode }); };

const whisper = $("whisper");
function whisperDown(e) {
  e.preventDefault();
  whisper.classList.add("held");
  if (stream) stream.getAudioTracks().forEach((t) => (t.enabled = true));
  if (duckMode === "gain" && gain) gain.gain.setTargetAtTime(0.3, audioCtx.currentTime, 0.05);
  if (duckMode === "muted") film.muted = true;
}
function whisperUp() {
  whisper.classList.remove("held");
  if (stream) stream.getAudioTracks().forEach((t) => (t.enabled = false));
  if (gain) gain.gain.setTargetAtTime(1, audioCtx.currentTime, 0.05);
  film.muted = false;
}
whisper.addEventListener("pointerdown", whisperDown);
whisper.addEventListener("pointerup", whisperUp);
whisper.addEventListener("pointercancel", whisperUp);
whisper.addEventListener("pointerleave", whisperUp);

// ---------- S6: freezes during speed change vs seeks ----------
// A freeze = the film is supposed to be playing but currentTime hasn't moved
// for more than 120 ms.
function watchFreezes(durationMs) {
  return new Promise((resolve) => {
    let last = film.currentTime;
    let lastMove = performance.now();
    let maxFreeze = 0;
    let freezes = 0;
    const end = performance.now() + durationMs;
    (function tick() {
      const now = performance.now();
      if (film.currentTime !== last) {
        const gap = now - lastMove;
        if (gap > 120) { freezes++; maxFreeze = Math.max(maxFreeze, gap); }
        last = film.currentTime;
        lastMove = now;
      }
      if (now < end) requestAnimationFrame(tick);
      else resolve({ freezes, maxFreezeMs: Math.round(maxFreeze) });
    })();
  });
}

function seekLatency(toS) {
  return new Promise((resolve) => {
    const t0 = performance.now();
    const target = toS;
    film.currentTime = target;
    (function poll() {
      // Playing again = currentTime moved past the target after the seek.
      if (!film.seeking && film.currentTime > target + 0.05) return resolve(Math.round(performance.now() - t0));
      if (performance.now() - t0 > 15000) return resolve(-1);
      requestAnimationFrame(poll);
    })();
  });
}

$("measure").onclick = async () => {
  if (film.paused) { $("measureOut").textContent = "Start the film first."; return; }
  const out = $("measureOut");
  out.textContent = "Measuring normal playback (4 s)…";
  const baseline = await watchFreezes(4000);
  out.textContent = "Changing speed to 1.03× (4 s)…";
  film.playbackRate = 1.03;
  const rate = await watchFreezes(4000);
  film.playbackRate = 1;
  out.textContent = "Jumping ahead 3 times…";
  const seeks = [];
  for (let i = 0; i < 3; i++) seeks.push(await seekLatency(film.currentTime + 10));
  const result = { baseline, rateChange: rate, seekLatencyMs: seeks };
  out.textContent =
    `Normal: ${baseline.freezes} freezes (max ${baseline.maxFreezeMs} ms)\n` +
    `Speed 1.03×: ${rate.freezes} freezes (max ${rate.maxFreezeMs} ms)\n` +
    `Jumps: ${seeks.join(" / ")} ms to play again`;
  log("S6", "measured", result);
  mark("S6", "measured");
};

// ---------- S7: wake lock ----------
let wakeLock = null;
async function requestWake(reason) {
  try {
    wakeLock = await navigator.wakeLock.request("screen");
    log("S7", "wake-lock", { ok: true, reason });
    $("wake").setAttribute("aria-pressed", "true");
  } catch (e) {
    log("S7", "wake-lock", { ok: false, reason, name: e && e.name, message: e && e.message });
  }
}
$("wake").onclick = () => requestWake("button");

// ---------- S8: leave the app for 30 s, then restore everything ----------
let hiddenAt = null;
document.addEventListener("visibilitychange", async () => {
  if (document.visibilityState === "hidden") {
    hiddenAt = Date.now();
    log("S8", "hidden", { playing: !film.paused });
    flushOverHttp();
    return;
  }
  if (hiddenAt === null) return;
  const awayMs = Date.now() - hiddenAt;
  hiddenAt = null;
  const t0 = performance.now();
  const before = {
    awayMs,
    socket: ws ? ["connecting", "open", "closing", "closed"][ws.readyState] : "none",
    camera: stream ? stream.getVideoTracks().map((t) => t.readyState).join(",") : "off",
    audio: audioCtx ? audioCtx.state : "not routed",
    filmPaused: film.paused,
  };

  // Reconnect sequence (design): socket → camera → audio → wake lock.
  const socketOk = await waitForSocket(10000);
  let cameraOk = !stream;
  if (stream && stream.getVideoTracks().some((t) => t.readyState === "ended")) {
    try { await startCamera("restore"); cameraOk = true; } catch { cameraOk = false; }
  } else if (stream) cameraOk = true;
  let audioOk = true;
  if (audioCtx && audioCtx.state !== "running") {
    try { await audioCtx.resume(); } catch { /* handled below */ }
    audioOk = audioCtx.state === "running";
    if (!audioOk) duckMode = "muted";
  }
  if (wakeLock) await requestWake("restore");

  const restoredMs = Math.round(performance.now() - t0);
  const result = { before, socketOk, cameraOk, audioOk, restoredMs };
  log("S8", "restored", result);
  $("awayOut").textContent =
    `Away ${Math.round(awayMs / 1000)} s. Found: socket ${before.socket}, camera ${before.camera}, sound ${before.audio}.\n` +
    `Restored in ${restoredMs} ms: socket ${socketOk ? "ok" : "FAILED"}, camera ${cameraOk ? "ok" : "FAILED"}, sound ${audioOk ? "ok" : "FAILED (now mute-toggle)"}.`;
  mark("S8", socketOk && cameraOk && audioOk && restoredMs <= 5000 ? "pass" : "fail");
});

connect();
