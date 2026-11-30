// Our Cinema service worker (served at /sw.js, scope /). Its only job is
// Web Push: show the notification the laptop sent, and open the app on tap.
// No fetch handler on purpose: the network behaves exactly as without it.
//
// iOS revokes push permission for a worker that receives a push without
// showing a notification, so every push shows one, even when the app is open.

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

function sameOriginPath(url) {
  try {
    const u = new URL(url || "/", self.location.origin);
    return u.origin === self.location.origin ? u.pathname + u.search + u.hash : "/";
  } catch (_) {
    return "/";
  }
}

self.addEventListener("push", (event) => {
  let d = {};
  try {
    d = event.data ? event.data.json() : {};
  } catch (_) {
    d = { body: event.data ? event.data.text() : "" };
  }
  const title = typeof d.title === "string" && d.title ? d.title : "Our Cinema";
  const url = sameOriginPath(d.url);
  const tag = typeof d.tag === "string" && d.tag ? d.tag : "our-cinema";

  event.waitUntil(
    (async () => {
      await self.registration.showNotification(title, {
        body: typeof d.body === "string" ? d.body : "",
        icon: "/icon.svg",
        badge: "/icon.svg",
        tag,
        renotify: true,
        data: { url },
      });
      // Open app windows chime (spike/notify.js listens for this).
      const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const w of wins) w.postMessage({ type: "our-notify:push", title, body: d.body || "", url, tag });
    })(),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = sameOriginPath(event.notification.data && event.notification.data.url);

  event.waitUntil(
    (async () => {
      const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const win = wins.find((w) => new URL(w.url).origin === self.location.origin);
      if (win) {
        const focused = await win.focus().catch(() => win);
        const target = new URL(url, self.location.origin).href;
        if (focused && focused.url !== target && "navigate" in focused) {
          // navigate() only works on windows this worker controls; else ask the page.
          const done = await focused.navigate(target).catch(() => null);
          if (!done) focused.postMessage({ type: "our-notify:open", url });
        }
        return;
      }
      await self.clients.openWindow(url);
    })(),
  );
});
