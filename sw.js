// Garde l'appli sur le téléphone pour qu'elle marche sans Internet.
const VERSION = 'coach-20270101180754';
const FILES = [
  './',
  'index.html',
  'manifest.webmanifest',
  'apple-touch-icon.png',
  'icon-192.png',
  'icon-512.png',
  'icon.svg',
  'js/coach.js',
  'js/env.js',
  'js/exercises.js',
  'js/figures.js',
  'js/icons.js',
  'js/main.js',
  'js/onboarding.js',
  'js/placement-math.js',
  'js/placement.js',
  'js/pose.js',
  'js/program.js',
  'js/rank.js',
  'js/room-math.js',
  'js/room-scene.js',
  'js/room.js',
  'js/rpg.js',
  'js/store.js',
  'js/three.min.js',
  'js/views.js',
  'js/workout.js',
  'style.css',
];
const CDN = ['cdn.jsdelivr.net', 'storage.googleapis.com'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('coach-') && k !== VERSION && k !== 'coach-cdn').map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === location.origin) {
    // appli : depuis le téléphone d'abord (hors ligne), sinon Internet
    e.respondWith(caches.open(VERSION).then(async (c) => {
      const hit = await c.match(req, { ignoreSearch: true }) || (req.mode === 'navigate' ? await c.match('./') : null);
      return hit || fetch(req);
    }));
  } else if (CDN.includes(url.hostname)) {
    // analyse des mouvements (caméra) : téléchargée une fois puis gardée
    e.respondWith(caches.open('coach-cdn').then(async (c) => {
      const hit = await c.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok || res.type === 'opaque') c.put(req, res.clone());
      return res;
    }));
  }
});
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { d = { body: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || 'Coach Sportif', {
    body: d.body || 'C’est l’heure de ta séance 💪', icon: 'icon-192.png', badge: 'icon-192.png',
    tag: d.tag || 'seance', renotify: true, data: { go: d.go || 'seance' },
  }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const go = (e.notification.data && e.notification.data.go) || 'accueil';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    for (const c of list) if (c.url.startsWith(self.registration.scope)) { c.postMessage({ go }); return c.focus(); }
    return self.clients.openWindow(new URL('./#' + go, self.registration.scope).href);
  }));
});
