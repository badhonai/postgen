/* PostGen service worker — deliberately conservative.
 *
 * Its jobs: make Chrome happy about installability, and keep the app
 * shell reachable on a flaky connection. Everything is network-first so
 * a fresh deploy always wins; the cache is only a fallback for page
 * navigations and a fast path for the (immutable, hashed-by-us) icons.
 */
// Bump on manifest/icon changes: v5 carries the dark splash colors,
// and installed apps only re-read the manifest when this cache turns over.
const CACHE = 'postgen-shell-v5'
const SHELL = ['/', '/manifest.webmanifest', '/favicon.svg', '/icons/icon-192.png', '/icons/icon-512.png']

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      // reload: bypass HTTP cache so a bumped shell is truly the new files
      .then((cache) => cache.addAll(SHELL.map((url) => new Request(url, { cache: 'reload' }))))
      .catch(() => undefined) // a missing shell file must never block install
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return

  // Icons/manifest: stale-while-revalidate, so a manifest color change
  // reaches installed apps on the next launch instead of never.
  if (url.pathname.startsWith('/icons/') || url.pathname === '/manifest.webmanifest' || url.pathname === '/favicon.svg') {
    event.respondWith(
      caches.open(CACHE).then(async (cache) => {
        const hit = await cache.match(request)
        const network = fetch(request)
          .then((res) => {
            if (res.ok) void cache.put(request, res.clone())
            return res
          })
          .catch(() => hit ?? Response.error())
        return hit ?? network
      }),
    )
    return
  }

  // Navigations: network-first, fall back to the cached shell offline.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((res) => {
          const copy = res.clone()
          void caches.open(CACHE).then((cache) => cache.put('/', copy))
          return res
        })
        .catch(() => caches.match('/').then((hit) => hit ?? Response.error())),
    )
  }
  // Everything else (JS/CSS chunks, API): straight to network so deploys
  // and data are never stale.
})
