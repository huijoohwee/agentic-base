const CACHE = 'agentic-base-app-v47';
const ASSETS = [
  '/?v=33', '/demo/?v=33', '/demo/index.html?v=33', '/demo/app.mjs?v=36', '/demo/styles.css?v=35',
  '/demo/browser-data-view.js?v=36', '/demo/dropdown-menus.js?v=31', '/demo/browser-data-view.css?v=36', '/demo/manifest.webmanifest?v=32',
  '/demo/multi-d-tiktok-demo.html', '/demo/multi-d-tiktok-demo.mjs?v=6',
  '/demo/toolbar.css', '/demo/panel-section.css', '/src/index.mjs', '/src/errors.mjs', '/src/schema.mjs', '/src/query.mjs', '/src/value-rules.mjs',
  '/src/projectors.mjs', '/src/engine.mjs', '/src/adapters/memory.mjs',
  '/src/adapters/indexeddb.mjs', '/src/record-links.mjs', '/src/record-fields.mjs',
  '/src/record-changes.mjs', '/src/record-history.mjs', '/src/saved-views.mjs',
  '/src/relational-table.mjs', '/src/record-workspace.mjs', '/src/record-field-controls.mjs',
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('agentic-base-') && key !== CACHE)
    .map(key => caches.delete(key)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(caches.open(CACHE).then(async cache => {
    const url = new URL(request.url);
    const cached = await cache.match(request) ?? (request.mode === 'navigate'
      ? await cache.match(url.pathname, { ignoreSearch: true }) : null);
    return cached ?? fetch(request);
  }));
});
