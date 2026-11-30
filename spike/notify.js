// Our Cinema notifications helper. Any page can include it with one tag:
//
//   <script src="/notify.js"></script>
//
// and gets window.OurNotify:
//
//   OurNotify.subscribeButton(button, { hint, send })
//       wires a button that turns Web Push on (and, once on, sends a test).
//       `hint` (optional element) gets a one-line explanation when needed.
//       `send` (optional) sends a WS message, e.g. (m) => ws.send(JSON.stringify(m));
//       without it, log lines go to POST /api/log.
//   OurNotify.chime()        a short two-note chime (Web Audio, no files); never throws
//   OurNotify.state()        "needs-home-screen" | "unsupported" | "blocked" | "off" |
//                            "asking" | "working" | "on" | "test-sent" | "error" | "unknown"
//   OurNotify.refresh()      re-check (returns a Promise of the state)
//   OurNotify.setSender(fn)  route log lines over the WebSocket
//
// The button gets data-notify-state="<state>" for styling; its text is set here.
// A push that arrives while the app is open chimes and fires
// window "ournotify:push" (detail: { title, body, url, tag }).
//
// iOS facts (16.4+): push works only in the Home Screen app, the permission
// prompt must come from a tap, and the service worker lives at /sw.js.

(function () {
  "use strict";
  if (window.OurNotify) return;

  const CHECK = "notify";
  const LABELS = {
    unknown: "Notifications…",
    "needs-home-screen": "Add Our Cinema to your Home Screen first",
    unsupported: "Notifications aren't available here",
    blocked: "Blocked in Settings",
    off: "Turn on notifications",
    asking: "Allow it in the prompt…",
    working: "Turning on…",
    on: "Notifications on ✓",
    "test-sent": "Test sent, check your lock screen ✓",
    error: "Couldn't turn on. Tap to try again",
  };
  const HINTS = {
    "needs-home-screen": "In Safari, tap Share, then Add to Home Screen, then open Our Cinema from your Home Screen and tap here again.",
    unsupported: "This browser can't receive notifications from Our Cinema (iPhone needs iOS 16.4 or later).",
    blocked: "Open Settings → Notifications → Our Cinema and turn on Allow Notifications.",
    on: "Tap to send yourself a test.",
  };

  let sender = null;
  let current = "unknown";
  const buttons = new Set();
  const hints = new Map();

  // ---------- logging (WS when a sender is given, else POST /api/log) ----------
  function log(event, data) {
    if (sender) {
      try {
        sender({ type: "log", check: CHECK, event, data });
        return;
      } catch (_) {
        /* fall back to HTTP */
      }
    }
    try {
      fetch("/api/log", { method: "POST", body: JSON.stringify({ check: CHECK, event, data }), keepalive: true }).catch(() => {});
    } catch (_) {
      /* no network: nothing to do */
    }
  }

  // ---------- environment ----------
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const isStandalone = () => navigator.standalone === true || (window.matchMedia && matchMedia("(display-mode: standalone)").matches);
  const canPush = () => window.isSecureContext && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

  // ---------- render ----------
  function set(state) {
    if (state !== current) log("state", { state });
    current = state;
    for (const el of buttons) {
      el.textContent = LABELS[state] || state;
      el.dataset.notifyState = state;
      el.disabled = state === "asking" || state === "working" || state === "unsupported";
      const hint = hints.get(el);
      if (hint) hint.textContent = HINTS[state] || "";
    }
    return state;
  }

  // ---------- service worker + key, prepared before any tap ----------
  let registration = null;
  let keyPromise = null;

  function register() {
    if (registration || !canPush()) return registration;
    registration = navigator.serviceWorker.register("/sw.js", { scope: "/" }).then(
      (reg) => (log("sw-registered", { scope: reg.scope }), reg),
      (e) => {
        log("sw-error", { name: e && e.name, message: e && e.message });
        registration = null;
        throw e;
      },
    );
    return registration;
  }

  function serverKey() {
    keyPromise =
      keyPromise ||
      fetch("/api/push/key", { credentials: "same-origin" })
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`key ${r.status}`))))
        .then((j) => j.publicKey)
        .catch((e) => {
          keyPromise = null;
          throw e;
        });
    return keyPromise;
  }

  function b64urlToBytes(s) {
    const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
    const raw = atob(b64);
    const out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }

  function sameKey(sub, keyBytes) {
    const k = sub.options && sub.options.applicationServerKey;
    if (!k) return true; // can't tell; trust it
    const a = new Uint8Array(k);
    return a.length === keyBytes.length && a.every((b, i) => b === keyBytes[i]);
  }

  async function postJson(path, body) {
    const r = await fetch(path, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return r;
  }

  const hostOf = (endpoint) => {
    try {
      return new URL(endpoint).hostname;
    } catch (_) {
      return "?";
    }
  };

  let resynced = false;
  async function refresh() {
    if (isIOS && !isStandalone()) return set("needs-home-screen");
    if (!canPush()) return set("unsupported");
    if (Notification.permission === "denied") return set("blocked");
    try {
      const reg = await register();
      const sub = await reg.pushManager.getSubscription();
      if (sub && Notification.permission === "granted") {
        // Endpoints can rotate; tell the server once per page load (idempotent).
        if (!resynced) {
          resynced = true;
          postJson("/api/push/subscribe", { subscription: sub.toJSON() }).catch(() => {});
        }
        return set("on");
      }
      return set("off");
    } catch (e) {
      log("refresh-error", { name: e && e.name, message: e && e.message });
      return set("error");
    }
  }

  async function enable(permissionAsked) {
    set("asking");
    const permission = await permissionAsked;
    log("permission", { permission });
    if (permission === "denied") return set("blocked");
    if (permission !== "granted") return set("off");

    set("working");
    try {
      await register();
      const reg = await navigator.serviceWorker.ready;
      const keyBytes = b64urlToBytes(await serverKey());
      let sub = await reg.pushManager.getSubscription();
      if (sub && !sameKey(sub, keyBytes)) {
        await sub.unsubscribe(); // the laptop's keys changed: start over
        sub = null;
      }
      sub = sub || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes }));
      const r = await postJson("/api/push/subscribe", { subscription: sub.toJSON() });
      if (!r.ok) throw new Error(`subscribe ${r.status} ${(await r.json().catch(() => ({}))).error || ""}`.trim());
      resynced = true;
      log("subscribed", { host: hostOf(sub.endpoint) });
      return set("on");
    } catch (e) {
      log("subscribe-error", { name: e && e.name, message: e && e.message });
      return set(Notification.permission === "denied" ? "blocked" : "error");
    }
  }

  async function sendTest() {
    set("working");
    try {
      const r = await postJson("/api/push/test", {});
      const j = await r.json().catch(() => ({}));
      log("test", { status: r.status, result: j });
      if (r.status === 409) return enable(Promise.resolve(Notification.permission)); // server forgot this phone
      if (!r.ok || !j.sent) return set("error");
      set("test-sent");
      setTimeout(() => current === "test-sent" && set("on"), 4000);
      return current;
    } catch (e) {
      log("test-error", { message: e && e.message });
      return set("error");
    }
  }

  function onTap() {
    unlockAudio();
    const s = current;
    if (s === "on") return void sendTest();
    if (s === "off" || s === "error" || s === "unknown") {
      if (!canPush()) return void refresh();
      // Ask right here, inside the tap: iOS only shows the prompt for a user gesture.
      const asked = Notification.permission === "granted" ? Promise.resolve("granted") : Notification.requestPermission();
      return void enable(asked);
    }
    log("tap", { state: s }); // needs-home-screen / blocked: the hint explains
  }

  function subscribeButton(el, opts) {
    if (!el) return;
    opts = opts || {};
    if (typeof opts.send === "function") sender = opts.send;
    if (opts.hint) hints.set(el, opts.hint);
    if (!buttons.has(el)) {
      buttons.add(el);
      el.setAttribute("aria-live", "polite");
      el.addEventListener("click", onTap);
    }
    set(current);
    if (canPush() && !(isIOS && !isStandalone())) {
      // Prepare the worker and the key now, so the tap only has to ask.
      try {
        register().catch(() => {});
      } catch (_) {
        /* reported by register */
      }
      serverKey().catch(() => {});
    }
    void refresh();
  }

  // ---------- messages from the worker ----------
  function onWorkerMessage(e) {
    const d = e.data || {};
    if (d.type === "our-notify:push") {
      chime();
      window.dispatchEvent(new CustomEvent("ournotify:push", { detail: { title: d.title, body: d.body, url: d.url, tag: d.tag } }));
    } else if (d.type === "our-notify:open" && typeof d.url === "string" && d.url.startsWith("/") && !d.url.startsWith("//")) {
      location.href = d.url;
    }
  }
  if (canPush()) navigator.serviceWorker.addEventListener("message", onWorkerMessage);

  // ---------- chime ----------
  // Two soft bell notes a fourth apart (G5 → C6). iOS keeps audio locked until
  // a tap, so the context is unlocked on the first touch of the page; before
  // that, chime() is silently skipped.
  let ctx = null;
  let lastChime = 0;

  function audio() {
    if (ctx) return ctx;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try {
      ctx = new AC();
    } catch (_) {
      ctx = null;
    }
    return ctx;
  }

  function unlockAudio() {
    const c = audio();
    if (!c) return;
    try {
      if (c.state !== "running") c.resume().catch(() => {});
      const b = c.createBuffer(1, 1, 22050); // a silent sample makes iOS consider audio "started"
      const s = c.createBufferSource();
      s.buffer = b;
      s.connect(c.destination);
      s.start(0);
    } catch (_) {
      /* still locked: fine */
    }
  }
  for (const type of ["pointerdown", "touchend", "keydown"]) {
    window.addEventListener(type, unlockAudio, { capture: true, passive: true, once: true });
  }

  function bell(c, out, freq, at) {
    const partials = [
      [1, 0.55],
      [2.01, 0.14],
      [3.02, 0.05],
    ];
    for (const [ratio, level] of partials) {
      const osc = c.createOscillator();
      const g = c.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq * ratio, at);
      g.gain.setValueAtTime(0.0001, at);
      g.gain.exponentialRampToValueAtTime(level, at + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, at + (ratio === 1 ? 1.1 : 0.45));
      osc.connect(g).connect(out);
      osc.start(at);
      osc.stop(at + 1.2);
    }
  }

  function play(c) {
    const out = c.createGain();
    out.gain.value = 0.35;
    out.connect(c.destination);
    const t = c.currentTime + 0.02;
    bell(c, out, 783.99, t);
    bell(c, out, 1046.5, t + 0.17);
  }

  function chime() {
    try {
      const now = Date.now();
      if (now - lastChime < 1500) return false; // a push and a WS message for the same event chime once
      const c = audio();
      if (!c) return false;
      lastChime = now;
      if (c.state === "running") {
        play(c);
        return true;
      }
      // Locked (no tap yet): try, but never play a stale chime later.
      c.resume()
        .then(() => {
          if (Date.now() - now < 800 && c.state === "running") play(c);
        })
        .catch(() => {});
      return false;
    } catch (_) {
      return false;
    }
  }

  window.OurNotify = {
    subscribeButton,
    chime,
    state: () => current,
    refresh,
    setSender: (fn) => {
      sender = typeof fn === "function" ? fn : null;
    },
  };
})();
