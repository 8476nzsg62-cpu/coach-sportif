// Garde l'appli sur le téléphone pour qu'elle marche sans Internet.
const VERSION = 'coach-20261213185311';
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
  'js/icons.js',
  'js/main.js',
  'js/onboarding.js',
  'js/pose.js',
  'js/program.js',
  'js/rank.js',
  'js/store.js',
  'js/views.js',
  'js/workout.js',
  'style.css',
];
const CDN = ['cdn.jsdelivr.net', 'storage.googleapis.com'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('coach-') && k !== VERSION).map((k) => caches.delete(k))))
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
