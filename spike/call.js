// Camera call (T8): the two live faces during the film. Plain JS, no build.
//
// Media always goes through coturn on the laptop (her phone reaches only the
// laptop), so the RTCPeerConnection is relay-only, built from the server's
// `turn` message. Signalling rides the room WebSocket as {type:"signal", data}
// using MDN's perfect negotiation: the person whose id sorts first is
// "impolite" and owns the offers; the other is "polite" and answers.
//
//   video  camera from the start (front, ~640x480, 24 fps), sent all film
//   audio  a sendrecv transceiver with no track; the mic is attached with
//          replaceTrack only while the room has this person's mic whispering
//          or open (PAUSED opens both), so mic changes never renegotiate
//
// The impolite side creates both transceivers; the polite side adopts the
// ones its first offer creates (a remote offer never reuses addTransceiver
// transceivers, so creating them on both sides would double the m-lines).
"use strict";

(function (root) {
  const CHECK = "call";
  const MAX_SIGNAL_CHARS = 30 * 1024; // the server drops frames over 32 KiB
  const TURN_REFRESH_LEAD_MS = 10 * 60_000;
  const WATCHDOG_MS = 4000;
  const STUCK_MS = 10_000;
  const MIN_REBUILD_GAP_MS = 5000;
  const CAMERA = { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 24, max: 24 } };
  const MIC = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };

  // ---------- pure helpers (no DOM, no WebRTC) ----------

  /** Deterministic roles from the two ids: the id that sorts first is impolite. */
  function isPolite(myId, otherId) {
    return String(myId) > String(otherId);
  }

  /**
   * What to do with an existing pc after a socket reconnect, the page coming
   * back, or the other person reconnecting:
   *   "rebuild"      closed/failed: a new pc (same tracks)
   *   "resend-offer" our offer is still unanswered: send it again
   *   "restart-ice"  keep the pc, restart ICE (renegotiates through the offerer)
   *   "wait"         polite and never negotiated: the impolite side will offer
   */
  function recoveryFor(pc, polite) {
    if (pc.signalingState === "closed" || pc.connectionState === "closed" || pc.connectionState === "failed") return "rebuild";
    if (pc.signalingState === "have-local-offer") return "resend-offer";
    if (!pc.hasRemoteDescription) return polite ? "wait" : "restart-ice";
    return "restart-ice";
  }

  /** The room asks for this person's mic while whispering, and opens both while paused. */
  function micWanted(micState) {
    return micState === "whispering" || micState === "open";
  }

  /** ms until we should ask for a fresh relay pass (10 min before it runs out, never < 5 s). */
  function turnRefreshDelay(expiresAt, nowMs) {
    return Math.max(5000, expiresAt - nowMs - TURN_REFRESH_LEAD_MS);
  }

  /** "relay", "host", "srflx", "prflx" from an a=candidate line, else null. */
  function candidateType(line) {
    const m = / typ (\w+)/.exec(String(line || ""));
    return m ? m[1] : null;
  }

  // ---------- the call ----------

  /**
   * opts: send(msg) → bool, log(event, data), serverNow() → ms,
   *       localVideo, remoteVideo (elements), onStatus({connection, live, camera, mic})
   */
  function createCall(opts) {
    const { send, localVideo, remoteVideo } = opts;
    const log = (event, data) => opts.log(CHECK, event, data);
    const serverNow = opts.serverNow || Date.now;
    const onStatus = opts.onStatus || (() => {});

    let me = null;
    let otherId = null;
    let otherConnected = false;
    let myMic = "muted";
    let socketOpen = false;

    let turn = null; // { iceServers, iceTransportPolicy, expiresAt }
    let refreshTimer = null;
    let refreshAsked = false;

    let pc = null;
    let tx = { audio: null, video: null };
    let makingOffer = false;
    let ignoreOffer = false;
    let settingRemoteAnswer = false;
    let lastGoodAt = Date.now();
    let lastFixAt = 0;
    let lastRebuildAt = 0;

    let camTrack = null;
    let camPending = null;
    let camTapRetried = false;
    let micTrack = null;
    let micPending = null;
    const localStream = new MediaStream(); // only names our stream in the SDP
    let remoteStream = new MediaStream();
    let signals = Promise.resolve(); // remote signals are handled strictly in order

    const polite = () => isPolite(me, otherId);
    const err = (where, e) => log("error", { where, name: e && e.name, message: String((e && e.message) || e).slice(0, 200) });
    const status = () =>
      onStatus({
        connection: pc ? pc.connectionState : "none",
        live: remoteStream.getVideoTracks().some((t) => t.readyState === "live" && !t.muted),
        camera: camTrack ? camTrack.readyState : "off",
        mic: micTrack ? "on" : "off",
      });

    function sendSignal(data) {
      const msg = JSON.stringify({ type: "signal", data });
      if (msg.length > MAX_SIGNAL_CHARS) return err("signal-size", { name: "TooBig", message: `${msg.length} chars` }), false;
      return send({ type: "signal", data });
    }
    const sendDescription = (d) => sendSignal({ description: { type: d.type, sdp: d.sdp } });

    // ---------- relay pass ----------
    function onTurn(msg) {
      const fresh = refreshAsked;
      refreshAsked = false;
      turn = { iceServers: msg.iceServers, iceTransportPolicy: "relay", expiresAt: msg.expiresAt };
      clearTimeout(refreshTimer);
      const delay = turnRefreshDelay(msg.expiresAt, serverNow());
      refreshTimer = setTimeout(() => { refreshAsked = true; send({ type: "turn-refresh" }); }, delay);
      log("turn", { expiresInS: Math.round((msg.expiresAt - serverNow()) / 1000), fresh });

      startCamera("turn");
      if (pc && pc.signalingState !== "closed") {
        try {
          pc.setConfiguration({ ...pc.getConfiguration(), iceServers: turn.iceServers, iceTransportPolicy: "relay" });
          // coturn checks the pass's expiry on every refresh of an allocation:
          // move the call onto allocations made with the new pass.
          if (fresh && pc.connectionState === "connected") restart("turn-refresh");
        } catch (e) { err("set-configuration", e); }
      }
      maybeStart();
    }

    // ---------- camera + mic ----------
    function startCamera(reason) {
      if ((camTrack && camTrack.readyState === "live") || camPending) return camPending;
      const t0 = performance.now();
      camPending = navigator.mediaDevices.getUserMedia({ video: CAMERA, audio: false }).then((stream) => {
        const track = stream.getVideoTracks()[0];
        if (camTrack) camTrack.stop();
        camTrack = track;
        localVideo.srcObject = new MediaStream([track]);
        track.addEventListener("ended", () => { log("camera-ended", {}); status(); });
        const s = track.getSettings ? track.getSettings() : {};
        log("camera", { ok: true, reason, ms: Math.round(performance.now() - t0), width: s.width, height: s.height, fps: s.frameRate });
        attach("video", track);
        localVideo.play().catch(() => {});
      }).catch((e) => { log("camera", { ok: false, reason, name: e.name, message: String(e.message).slice(0, 200) }); })
        .finally(() => { camPending = null; status(); });
      return camPending;
    }

    function applyMic() {
      const want = micWanted(myMic);
      if (want && !micTrack && !micPending) {
        micPending = navigator.mediaDevices.getUserMedia({ audio: MIC, video: false }).then((stream) => {
          const track = stream.getAudioTracks()[0];
          if (!micWanted(myMic)) return track.stop(); // muted again while we waited
          micTrack = track;
          attach("audio", track);
          log("mic", { on: true, state: myMic });
        }).catch((e) => err("mic", e)).finally(() => { micPending = null; status(); applyMic(); });
      } else if (!want && micTrack) {
        const track = micTrack;
        micTrack = null;
        attach("audio", null);
        track.stop();
        log("mic", { on: false });
        status();
      }
    }

    /** Put a track (or nothing) on our sender of that kind: never renegotiates. */
    function attach(kind, track) {
      const t = tx[kind];
      if (!t || !pc || pc.signalingState === "closed") return;
      t.sender.replaceTrack(track).catch((e) => err(`replace-${kind}`, e));
    }

    // ---------- the peer connection ----------
    function maybeStart() {
      if (!pc && turn && me && otherId && otherConnected) newPc("start", !polite());
    }

    function newPc(reason, ownTransceivers) {
      if (pc) { try { pc.close(); } catch { /* already closed */ } }
      remoteStream = new MediaStream();
      remoteVideo.srcObject = remoteStream;
      makingOffer = ignoreOffer = settingRemoteAnswer = false;
      lastGoodAt = lastFixAt = Date.now();
      tx = { audio: null, video: null };

      const p = new RTCPeerConnection({ iceServers: turn.iceServers, iceTransportPolicy: "relay" });
      pc = p;
      log("pc-new", { reason, polite: polite(), ownTransceivers });

      p.onnegotiationneeded = async () => {
        if (p !== pc) return;
        try {
          makingOffer = true;
          await p.setLocalDescription();
          sendDescription(p.localDescription);
        } catch (e) { err("offer", e); } finally { makingOffer = false; }
      };
      p.onicecandidate = ({ candidate }) => {
        if (p !== pc || !candidate || !candidate.candidate) return;
        log("candidate", { type: candidateType(candidate.candidate), protocol: candidate.protocol }); // should be relay only
        sendSignal({ candidate: { candidate: candidate.candidate, sdpMid: candidate.sdpMid ?? null, sdpMLineIndex: candidate.sdpMLineIndex ?? null } });
      };
      p.onicecandidateerror = (e) => { if (p === pc) log("ice-error", { code: e.errorCode, text: String(e.errorText || "").slice(0, 80), url: e.url }); };
      p.onconnectionstatechange = () => {
        if (p !== pc) return;
        const state = p.connectionState;
        log("pc-state", { state, polite: polite() });
        if (state === "connected") { lastGoodAt = Date.now(); logPair(p); }
        if (state === "failed" && !polite()) restart("failed");
        status();
      };
      p.ontrack = ({ track }) => {
        if (p !== pc) return;
        // A fresh stream per track change: Safari doesn't always render a
        // track added to a stream that is already playing.
        remoteStream = new MediaStream([...remoteStream.getTracks().filter((t) => t.kind !== track.kind), track]);
        remoteVideo.srcObject = remoteStream;
        track.onunmute = () => { playRemote(); status(); };
        track.onmute = status;
        playRemote();
        status();
      };

      if (ownTransceivers) {
        tx.audio = p.addTransceiver("audio", { direction: "sendrecv", streams: [localStream] });
        tx.video = p.addTransceiver("video", { direction: "sendrecv", streams: [localStream] });
        attach("audio", micTrack);
        attach("video", camTrack);
      }
      status();
      return p;
    }

    /** Polite side: use the transceivers the remote offer created, sending on them too. */
    function adoptTransceivers() {
      for (const kind of ["audio", "video"]) {
        if (tx[kind] && !tx[kind].stopped && tx[kind].mid !== null) continue;
        // Only transceivers the offer associated (they have a mid).
        const t = pc.getTransceivers().find((x) => !x.stopped && x.mid !== null && x.receiver.track && x.receiver.track.kind === kind);
        if (!t) continue;
        if (t.direction !== "sendrecv") t.direction = "sendrecv";
        tx[kind] = t;
        attach(kind, kind === "audio" ? micTrack : camTrack);
      }
    }

    function rebuild(reason, ownTransceivers) {
      if (Date.now() - lastRebuildAt < MIN_REBUILD_GAP_MS) return log("rebuild-skipped", { reason }), false;
      lastRebuildAt = Date.now();
      newPc(reason, ownTransceivers);
      return true;
    }

    function restart(reason) {
      if (!pc) return maybeStart();
      lastFixAt = Date.now();
      const action = recoveryFor({ signalingState: pc.signalingState, connectionState: pc.connectionState, hasRemoteDescription: !!pc.remoteDescription }, polite());
      log("recover", { reason, action, state: pc.connectionState, signaling: pc.signalingState });
      if (action === "rebuild") rebuild(reason, !polite());
      else if (action === "resend-offer") sendDescription(pc.localDescription);
      else if (action === "restart-ice") {
        // A passive pc that never got an offer has nothing to restart: the
        // offerer starts over with its own transceivers.
        if (pc.getTransceivers().length === 0) { if (!polite()) rebuild(reason, true); }
        else pc.restartIce();
      }
    }

    function onSignal(msg) {
      signals = signals.then(() => handleSignal(msg)).catch((e) => err("signal", e));
      return signals;
    }

    async function handleSignal(msg) {
      if (!me || msg.from === me) return;
      if (msg.from !== otherId) otherId = msg.from;
      const { description, candidate } = msg.data;
      if (!pc) {
        if (!description || description.type !== "offer") return; // nothing to attach it to
        if (!turn) return log("signal-early", {});
        newPc("remote-offer", false);
      }
      if (description) return onDescription(description, true);
      try {
        await pc.addIceCandidate(candidate);
      } catch (e) {
        if (!ignoreOffer && pc.remoteDescription) err("add-candidate", e);
      }
    }

    async function onDescription(description, mayRebuild) {
      const p = pc;
      // A repeated offer we already answered: answer again instead of re-applying.
      if (description.type === "offer" && p.signalingState === "stable" && p.remoteDescription &&
          p.remoteDescription.sdp === description.sdp && p.localDescription) {
        return void sendDescription(p.localDescription);
      }
      // A late answer for an offer that's gone (rolled back or already answered).
      if (description.type === "answer" && p.signalingState !== "have-local-offer") return log("stale-answer", {});

      const readyForOffer = !makingOffer && (p.signalingState === "stable" || settingRemoteAnswer);
      const collision = description.type === "offer" && !readyForOffer;
      ignoreOffer = !polite() && collision;
      if (ignoreOffer) return log("glare-ignored", {});
      try {
        if (collision) await p.setLocalDescription({ type: "rollback" });
        settingRemoteAnswer = description.type === "answer";
        await p.setRemoteDescription(description);
        settingRemoteAnswer = false;
        if (description.type === "offer") {
          adoptTransceivers();
          await p.setLocalDescription();
          sendDescription(p.localDescription);
        }
      } catch (e) {
        settingRemoteAnswer = false;
        err(`apply-${description.type}`, e);
        if (p !== pc || !mayRebuild) return;
        // Usually the other side has a brand-new pc (reload) and ours can't
        // take its fingerprint: start clean. An offer goes onto a passive pc;
        // a failed answer means we offer again from a fresh one.
        if (rebuild(`bad-${description.type}`, description.type === "answer")) {
          if (description.type === "offer") return onDescription(description, false);
        }
      }
    }

    async function logPair(p) {
      try {
        const stats = await p.getStats();
        let pair = null;
        stats.forEach((s) => {
          if (s.type === "transport" && s.selectedCandidatePairId) pair = stats.get(s.selectedCandidatePairId);
        });
        if (!pair) stats.forEach((s) => { if (s.type === "candidate-pair" && s.state === "succeeded" && (s.nominated || s.selected)) pair = pair || s; });
        if (!pair) return log("ice-types", { found: false });
        const local = stats.get(pair.localCandidateId) || {};
        const remote = stats.get(pair.remoteCandidateId) || {};
        log("ice-types", {
          local: local.candidateType, remote: remote.candidateType,
          protocol: local.protocol, relayProtocol: local.relayProtocol,
          relayOnly: local.candidateType === "relay" && remote.candidateType === "relay",
        });
      } catch (e) { err("stats", e); }
    }

    function playRemote() {
      remoteVideo.play().catch((e) => { if (e.name !== "AbortError") log("remote-play", { name: e.name }); });
    }

    // ---------- room + lifecycle ----------
    function onSnapshot(room, myId) {
      me = myId;
      const other = room.people.find((p) => p.id !== myId);
      const mine = room.people.find((p) => p.id === myId);
      const wasConnected = otherConnected;
      if (other) otherId = other.id;
      otherConnected = !!(other && other.connected);
      myMic = mine ? mine.mic : "muted";
      applyMic();

      if (!pc) return maybeStart();
      // The other person came back: the offerer re-offers / restarts ICE.
      // When they leave we keep the pc and wait.
      if (otherConnected && !wasConnected && !polite()) restart("other-back");
    }

    /** Our socket (re)opened or the page is visible again. */
    function onReturn(reason) {
      if (camTrack && camTrack.readyState === "ended") startCamera(reason);
      if (pc && otherConnected && socketOpen) restart(reason);
      playRemote();
    }

    function onSocketOpen() {
      const again = socketOpen === false && pc !== null;
      socketOpen = true;
      if (again) onReturn("socket");
    }
    function onSocketClose() { socketOpen = false; }
    function onVisible() { onReturn("visible"); }

    /** Any tap: retry what needs a gesture on iOS (sound of the remote face, a refused camera). */
    function kick() {
      if (remoteVideo.paused && remoteStream.getTracks().length) playRemote();
      if (!camTrack && !camPending && turn && !camTapRetried) { camTapRetried = true; startCamera("tap"); }
    }

    // Self-healing: if the call is down while both of us are here, nudge it
    // every STUCK_MS. The impolite side drives; either side rebuilds a dead pc.
    setInterval(() => {
      if (!pc || !otherConnected || !socketOpen) return;
      if (pc.connectionState === "connected") { lastGoodAt = Date.now(); return; }
      if (Date.now() - lastGoodAt < STUCK_MS || Date.now() - lastFixAt < STUCK_MS) return;
      const action = recoveryFor({ signalingState: pc.signalingState, connectionState: pc.connectionState, hasRemoteDescription: !!pc.remoteDescription }, polite());
      if (action === "rebuild" || !polite()) restart("watchdog");
    }, WATCHDOG_MS);

    return { onTurn, onSignal, onSnapshot, onSocketOpen, onSocketClose, onVisible, kick, get pc() { return pc; } };
  }

  root.OurCall = { isPolite, recoveryFor, micWanted, turnRefreshDelay, candidateType, createCall };
})(typeof window !== "undefined" ? window : globalThis);
