// Compatible's service worker (registered by js/install.js).
// Kept small on purpose, so a new version of the site is never hidden behind an old copy:
// - Pages: always from the network. With no connection, /offline.html.
// - Fonts, icons and flags: from the phone once fetched (their names change when they do).
// - Everything else (scripts, styles, the database, payments, other sites): left alone.
// - Notifications about new matches (sent by the push-matches Edge Function): shown, and a tap
//   opens the dashboard.
// Change VERSION to clear what's kept.
const VERSION = 'v3';
const CACHE = `compatible-${VERSION}`;
const OFFLINE = '/offline.html';
const KEEP = /^\/(fonts|icons|img\/flags)\//;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll([OFFLINE, '/icons/icon-192.png?v=2'])).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('compatible-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    event.respondWith(fetch(req).catch(() => caches.match(OFFLINE)));
    return;
  }
  if (KEEP.test(url.pathname)) {
    event.respondWith(caches.open(CACHE).then(async (cache) => {
      const kept = await cache.match(req);
      if (kept) return kept;
      const res = await fetch(req);
      if (res.ok) cache.put(req, res.clone());
      return res;
    }));
  }
});

self.addEventListener('push', (event) => {
  let msg = {};
  try { msg = event.data ? event.data.json() : {}; } catch { msg = {}; }
  const title = msg.title || 'New match on Compatible';
  event.waitUntil(self.registration.showNotification(title, {
    body: msg.body || 'Someone matched your quiz. Tap to see them.',
    icon: '/icons/icon-192.png?v=2',
    badge: '/icons/badge-96.png?v=2',
    tag: msg.tag || 'compatible-matches', // a newer one replaces the last
    renotify: true,
    data: { url: msg.url || '/dashboard.html?source=push' },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  // Only the page's path is used, so a tap always opens our own site, at whatever address this
  // copy was installed from (compatiblequiz.com, www, or a preview).
  let target = new URL('/dashboard.html?source=push', self.location.origin);
  try {
    const given = new URL(event.notification.data?.url || target.href, self.location.origin);
    target = new URL(given.pathname + given.search, self.location.origin);
  } catch { /* keep the dashboard */ }
  event.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const tab = open.find((c) => new URL(c.url).pathname === target.pathname) || open[0];
    if (tab) { await tab.focus(); return tab.navigate ? tab.navigate(target.href) : undefined; }
    return self.clients.openWindow(target.href);
  })());
});
