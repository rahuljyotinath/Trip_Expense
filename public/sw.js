/* Tripzy PWA: pages come from the network first, and from the last visit when it is out of reach. */
const CACHE = "tripzy-shell-v2"
/* /open-trip is a static page that can show any trip saved on the device. */
const PAGES = ["/", "/offline", "/open-trip", "/login"]
const FILES = ["/icon.svg", "/manifest.webmanifest"]

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => Promise.all([cache.addAll(FILES), ...PAGES.map((p) => keepPage(cache, p))]))
      .then(() => self.skipWaiting())
  )
})

/* Stores a page together with the scripts, styles and fonts it names. */
async function keepPage(cache, path) {
  const response = await fetch(path, { cache: "no-cache" })
  if (!response.ok || response.redirected) return
  const html = await response.clone().text()
  await keepAssets(cache, html.match(/\/_next\/static\/[^"'\\\s)]+/g) ?? [])
  await cache.put(self.location.origin + path, response)
}

async function keepAssets(cache, hrefs) {
  await Promise.all(
    [...new Set(hrefs)].map(async (href) => {
      const url = new URL(href, self.location.origin)
      if (url.origin !== self.location.origin || !url.pathname.startsWith("/_next/static/")) return
      if (!(await cache.match(url.href))) await cache.add(url.href).catch(() => {})
    })
  )
}

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  )
})

/* The network answers when it can. Stored pages are only a fallback, looked up without the query. */
async function openPage(request, url) {
  try {
    return await fetch(request)
  } catch {
    const path = url.pathname.startsWith("/trip/") ? "/open-trip" : url.pathname
    return (
      (await caches.match(self.location.origin + path)) ??
      (await caches.match(self.location.origin + "/offline")) ??
      Response.error()
    )
  }
}

/* A trip was opened: keep the code it loaded, and refresh the pages in case of a new release. */
self.addEventListener("message", (event) => {
  const hrefs = event.data?.keepAssets
  if (!Array.isArray(hrefs)) return
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) =>
        Promise.all([
          keepAssets(cache, hrefs),
          ...PAGES.map((path) => keepPage(cache, path).catch(() => {})),
        ])
      )
  )
})

self.addEventListener("fetch", (event) => {
  const { request } = event
  if (request.method !== "GET") return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return

  if (request.mode === "navigate") {
    event.respondWith(openPage(request, url))
    return
  }

  if (
    url.pathname.startsWith("/_next/static/") ||
    url.pathname === "/icon.svg" ||
    url.pathname.startsWith("/icons/")
  ) {
    event.respondWith(
      caches.match(request).then(
        (cached) =>
          cached ??
          fetch(request).then((response) => {
            if (response.ok) {
              const copy = response.clone()
              event.waitUntil(caches.open(CACHE).then((cache) => cache.put(request, copy)))
            }
            return response
          })
      )
    )
  }
})
