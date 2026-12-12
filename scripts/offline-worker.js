// Vite supplies the build's version and immutable asset names. Only the public shell
// is cached here. No data files, third-party requests, query strings or account links.
const root = self.registration.scope
const prefix = 'powtracker-shell:' + root + ':'
const name = prefix + version
const files = new Set(assets.map(file => new URL(file, root).href))
const home = new URL('index.html', root).href

self.addEventListener('install', event => {
  event.waitUntil(caches.open(name).then(cache => cache.addAll([home, ...files].map(url => new Request(url, { cache: 'reload' })))))
})

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(
    keys.filter(key => key.startsWith(prefix) && key !== name).map(key => caches.delete(key)),
  )))
})

self.addEventListener('fetch', event => {
  const req = event.request
  if (req.method !== 'GET') return
  if (req.mode === 'navigate' && (req.url === root || req.url === home)) {
    // Online visitors always see the latest build. Never store a navigation response.
    event.respondWith(fetch(req).catch(async error => {
      const saved = await caches.match(home, { cacheName: name })
      if (!saved) throw error
      return saved
    }))
  } else if (files.has(req.url)) {
    // The installed requests have no Origin header. A module fetch may have
    // one and the server may use Vary: Origin. Look up the exact public URL.
    event.respondWith(caches.match(req.url, { cacheName: name }).then(saved => saved || fetch(req)))
  }
})
