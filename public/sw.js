// FuelBuddy service worker: makes the app installable and opens it without a
// connection. Your data still comes live from Supabase; nothing is cached there.
// - Pages: network first, so every deploy shows up on the next open.
// - Built assets (hashed file names): cache first, they never change.
// - Fonts and OCR language data: cached after first use.

const CACHE = 'fuelbuddy-v1'
const SHELL = ['/', '/manifest.webmanifest', '/favicon.svg', '/icons/icon-180.png', '/icons/icon-192.png']

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()))
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  )
})

const cacheFirst = async (request) => {
  const cached = await caches.match(request)
  if (cached) return cached
  const response = await fetch(request)
  if (response.ok || response.type === 'opaque') {
    const cache = await caches.open(CACHE)
    cache.put(request, response.clone())
  }
  return response
}

const networkFirst = async (request) => {
  try {
    const response = await fetch(request)
    if (response.ok) {
      const cache = await caches.open(CACHE)
      cache.put('/', response.clone())
    }
    return response
  } catch {
    return (await caches.match('/')) ?? Response.error()
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return
  const url = new URL(request.url)

  if (request.mode === 'navigate' && url.origin === self.location.origin) {
    event.respondWith(networkFirst(request))
    return
  }

  const sameOriginAsset = url.origin === self.location.origin && url.pathname.startsWith('/assets/')
  const font = url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com'
  const ocrData = url.hostname === 'cdn.jsdelivr.net'
  if (sameOriginAsset || font || ocrData) event.respondWith(cacheFirst(request))
})
