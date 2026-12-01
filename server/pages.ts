// Small server-rendered pages for the way in: ticket, "Who are you?",
// settings, and the owner's invite setup. Same palette as the spike.

import type { Person } from "./identity.js";

export function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

function layout(title: string, body: string, head = ""): string {
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta name="apple-mobile-web-app-title" content="Our Cinema">
<link rel="apple-touch-icon" href="/icon.svg">
<title>${esc(title)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Caprasimo&family=Familjen+Grotesk:wght@400;600;700&display=swap">
<link rel="stylesheet" href="/style.css">
${head}
</head><body><main class="narrow">${body}</main></body></html>`;
}

/** Only same-app paths like "/sync.html": never another site. */
export function safeNext(next: string | null | undefined): string {
  return next && /^\/[A-Za-z0-9_.\/-]*$/.test(next) && !next.startsWith("//") ? next : "/";
}

export function ticketPage(person: Person, partner: Person | null, next: string | null = "/"): string {
  const to = esc(safeNext(next));
  const from = partner ? ` from ${esc(partner.name)}` : "";
  return layout(
    "Your ticket · Our Cinema",
    `<section class="ticket-card">
  <p class="admit">ADMIT TWO · PRIVATE SCREENING</p>
  <h1>Welcome, ${esc(person.name)}</h1>
  <p>This is your personal ticket${from}. It only works for you.</p>
</section>
<section class="card" id="install">
  <h2>Put the cinema on your Home Screen</h2>
  <ol class="steps">
    <li>Tap the <strong>Share</strong> button at the bottom of Safari (the square with an arrow).</li>
    <li>Scroll down and tap <strong>Add to Home Screen</strong>, then <strong>Add</strong>.</li>
    <li>From now on, open <strong>Our Cinema</strong> from your Home Screen.</li>
  </ol>
  <a class="button" href="${to}">I've done it, continue</a>
</section>
<script>
  // Opened from the Home Screen: this launch just bound the app to you.
  if (navigator.standalone === true || matchMedia("(display-mode: standalone)").matches) location.replace("${to}");
</script>`,
    `<link rel="manifest" href="/manifest/${encodeURIComponent(person.token)}.webmanifest">`,
  );
}

export function badTicketPage(): string {
  return layout(
    "Ticket not valid · Our Cinema",
    `<section class="card"><h1>This ticket isn't valid</h1>
<p>Ask for a new invite, or enter your pair code.</p>
<a class="button" href="/who">Enter a pair code</a></section>`,
  );
}

export function whoPage(): string {
  return layout(
    "Who are you? · Our Cinema",
    `<section class="card">
  <h1>Who are you?</h1>
  <p>This phone doesn't know you yet. Ask the other person for the 6-character pair code in their <em>Settings</em>.</p>
  <form id="f" class="stack" autocomplete="off">
    <label for="code">Pair code</label>
    <input id="code" name="code" inputmode="text" autocapitalize="characters" maxlength="9" required>
    <button type="submit">Come in</button>
    <p id="msg" class="hint" role="status"></p>
  </form>
</section>
<script>
  document.getElementById("f").addEventListener("submit", async (e) => {
    e.preventDefault();
    const msg = document.getElementById("msg");
    const r = await fetch("/api/pair", { method: "POST", body: JSON.stringify({ code: document.getElementById("code").value }) });
    if (r.ok) { location.replace("/"); return; }
    msg.textContent = r.status === 429
      ? "Too many tries. Wait 10 minutes, then try again."
      : "That code didn't work. Check it with the other person and try again.";
  });
</script>`,
  );
}

export function settingsPage(person: Person, partner: Person | null, partnerCode: string | null): string {
  const pair = partner && partnerCode
    ? `<section class="card"><h2>Pair code for ${esc(partner.name)}</h2>
<p>If ${esc(partner.name)}'s phone forgets who they are, they type this on the "Who are you?" screen. It works once, then changes.</p>
<p class="code">${esc(partnerCode)}</p></section>`
    : `<section class="card"><h2>Pair code</h2><p>No partner yet.</p></section>`;
  const setup = person.role === "owner" ? `<a class="button ghost" href="/setup">Invite setup</a>` : "";
  const restart = person.role === "owner"
    ? `<section class="card stack"><h2>Restart the cinema</h2>
<p>Restarts the server with the latest code. Both screens reload by themselves, and a film resumes where it was.</p>
<button id="restartBtn" type="button" class="ghost">♻️ Restart cinema</button><p id="restartHint" class="hint" role="status"></p></section>
<script>
  document.getElementById("restartBtn").addEventListener("click", async () => {
    const hint = document.getElementById("restartHint");
    hint.textContent = "Restarting…";
    const r = await fetch("/api/restart", { method: "POST" }).catch(() => null);
    if (!r || !r.ok) { hint.textContent = "Couldn't restart. Use npm run restart on the laptop."; return; }
    setTimeout(function wait() { fetch("/settings").then((x) => x.ok ? location.reload() : setTimeout(wait, 700)).catch(() => setTimeout(wait, 700)); }, 1500);
  });
</script>`
    : "";
  return layout(
    "Settings · Our Cinema",
    `<h1>Settings</h1><p>You are <strong>${esc(person.name)}</strong>.</p>${pair}
<section class="card stack">
  <h2>Notifications</h2>
  <p>So your phone buzzes when ${partner ? esc(partner.name) : "the other person"} wants to watch, even when the app is closed.</p>
  <button id="notifyBtn" type="button">Turn on notifications</button>
  <p id="notifyHint" class="hint" role="status"></p>
</section>
${restart}
<div class="row"><a class="button" href="/night.html">🍿 Evening &amp; games</a><a class="button ghost" href="/">Back to the cinema</a>${setup}</div>
<script src="/notify.js"></script>
<script>
  if (window.OurNotify) OurNotify.subscribeButton(document.getElementById("notifyBtn"), { hint: document.getElementById("notifyHint") });
</script>`,
  );
}

export function setupPage(owner: Person, partner: Person | null, shareLink: string | undefined, ownerJoinUrl: string): string {
  return layout(
    "Invite setup · Our Cinema",
    `<h1>Invite setup</h1>
<p class="hint">Only you can see this page.</p>

<section class="card stack">
  <h2>Your name</h2>
  <form id="meForm" class="stack" autocomplete="off">
    <label for="me">How the invite signs off</label>
    <input id="me" name="me" maxlength="40" required value="${esc(owner.name === "You" ? "" : owner.name)}">
    <button type="submit">Save my name</button>
  </form>
</section>

<section class="card stack">
  <h2>1 · Her name</h2>
  <form id="nameForm" class="stack" autocomplete="off">
    <label for="name">What should the cinema call her?</label>
    <input id="name" name="name" maxlength="40" required value="${esc(partner?.name ?? "")}">
    <button type="submit">Save name</button>
  </form>
</section>

<section class="card stack">
  <h2>2 · Your Tailscale share link</h2>
  <ol class="steps">
    <li>Open <a href="https://login.tailscale.com/admin/machines" target="_blank" rel="noopener">Tailscale → Machines</a>.</li>
    <li>On your laptop's row, tap <strong>⋯ → Share…</strong>, choose the link option, and copy the link. It only opens this laptop, nothing else.</li>
    <li>Paste it here. It works once and expires after 30 days.</li>
  </ol>
  <label for="share">Share link</label>
  <input id="share" type="url" placeholder="https://login.tailscale.com/admin/invite/…" value="${esc(shareLink ?? "")}">
</section>

<section class="card stack">
  <h2>3 · Send it to her</h2>
  <button id="make" type="button">Make the invite</button>
  <textarea id="invite" rows="11" readonly aria-label="Invite message"></textarea>
  <div class="row">
    <button id="shareBtn" type="button" disabled>Send…</button>
    <button id="copyBtn" type="button" class="ghost" disabled>Copy</button>
  </div>
  <p id="msg" class="hint" role="status"></p>
</section>

<section class="card stack">
  <h2>Your own ticket</h2>
  <p>Open this on <strong>your</strong> iPhone and add it to your Home Screen too:</p>
  <p class="code small">${esc(ownerJoinUrl)}</p>
</section>
<a class="button" href="/">Back to the cinema</a>

<script>
  const msg = document.getElementById("msg");
  const invite = document.getElementById("invite");
  document.getElementById("meForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const r = await fetch("/api/me", { method: "POST", body: JSON.stringify({ name: document.getElementById("me").value }) });
    msg.textContent = r.ok ? "Saved your name." : "Couldn't save your name.";
  });
  document.getElementById("nameForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const r = await fetch("/api/partner", { method: "POST", body: JSON.stringify({ name: document.getElementById("name").value }) });
    msg.textContent = r.ok ? "Saved." : "Couldn't save the name.";
  });
  document.getElementById("make").addEventListener("click", async () => {
    const r = await fetch("/api/invite", { method: "POST", body: JSON.stringify({ shareLink: document.getElementById("share").value }) });
    const body = await r.json().catch(() => ({}));
    if (!r.ok) { msg.textContent = body.error || "Couldn't make the invite."; return; }
    invite.value = body.text;
    msg.textContent = "Ready. Send it to her however you like.";
    document.getElementById("shareBtn").disabled = !navigator.share;
    document.getElementById("copyBtn").disabled = false;
  });
  document.getElementById("shareBtn").addEventListener("click", () => {
    navigator.share({ title: "Our Cinema", text: invite.value }).catch(() => {});
  });
  document.getElementById("copyBtn").addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(invite.value); msg.textContent = "Copied."; }
    catch { invite.select(); msg.textContent = "Selected. Use Copy from the menu."; }
  });
</script>`,
  );
}

export function manifest(person: Person): string {
  return JSON.stringify({
    name: "Our Cinema",
    short_name: "Our Cinema",
    start_url: `/join/${encodeURIComponent(person.token)}`,
    scope: "/",
    display: "standalone",
    orientation: "any",
    background_color: "#0c1317",
    theme_color: "#0c1317",
    icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml" }],
  });
}

export const ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 180 180">
<rect width="180" height="180" rx="40" fill="#0c1317"/>
<path d="M30 58h120v18a14 14 0 0 0 0 28v18H30v-18a14 14 0 0 0 0-28z" fill="#f2e3c4"/>
<path d="M90 80c-6-9-20-6-20 4 0 9 12 15 20 22 8-7 20-13 20-22 0-10-14-13-20-4z" fill="#f28ea4"/>
</svg>`;
