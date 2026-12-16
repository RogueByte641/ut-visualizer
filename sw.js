'use strict';
// The release tool hashes the entire app shell and this worker. Keep a running
// session on a single version until all its tabs close.
const VERSION = 'f915db264b72';
const PREFIX = 'ut-visualizer-field-' + new URL(self.registration.scope).pathname + '@';
const CACHE = PREFIX + VERSION;
const ASSETS = [
  './', './index.html', './manifest.webmanifest', './icon-192.png', './icon-512.png',
  './assets/mark.svg', './assets/Lucide-LICENSE.txt',
  './css/app.css', './css/controls.css', './css/log.css', './css/stations.css', './css/print.css',
  './js/geometry.js', './js/setup.js', './js/records.js', './js/icons.js', './js/common.js',
  './js/diagram.js', './js/viewport.js', './js/offline.js', './js/stations.js',
  './js/report.js', './js/log.js', './js/app.js'
];
const urls = new Set(ASSETS.map(path => new URL(path, self.registration.scope).href));
self.addEventListener('install', event => {
  const files = [...urls].map(url => new Request(url, { cache: 'reload' }));
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(files)));
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const stale = (await caches.keys()).filter(key =>
      (key.startsWith(PREFIX) && key !== CACHE) || key === 'ut-visualizer-stable-compact1');
    await Promise.all(stale.map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});
self.addEventListener('message', event => {
  if (event.data !== 'check-offline' || !event.ports[0]) return;
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    const present = new Set((await cache.keys()).map(req => req.url));
    event.ports[0].postMessage([...urls].every(url => present.has(url)));
  })());
});
// Deploy.yml guards the experimental path and scopes both cache reads by name.
// The source worker also limits fetch handling to the exact application shell.
self.addEventListener('fetch',event=>{
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  const navigation = request.mode === 'navigate';
  if (navigation) url.search = '';
  if (!urls.has(url.href)) return;
  event.respondWith((async () => {
    const cached = await caches.match(event.request);
    if (cached) return cached;
    if (navigation) {
      const home = await caches.match('./index.html');
      if (home) return home;
    }
    return fetch(request);
  })());
});
