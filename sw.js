// Minimal service worker: only here so the app can be installed on a phone.
// It deliberately caches NOTHING, so no lead data is ever stored offline.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {}); // network only
