/**
 * Asks the service worker to keep the code this page has loaded. On a first visit most of it
 * arrives before the worker is in charge, so it would be missing without a connection.
 */
export async function keepCodeOffline() {
  if (!navigator.serviceWorker?.getRegistration) return
  if (!(await navigator.serviceWorker.getRegistration())) return
  const { active } = await navigator.serviceWorker.ready
  const assets = performance
    .getEntriesByType("resource")
    .map((entry) => new URL(entry.name))
    .filter((url) => url.origin === location.origin && url.pathname.startsWith("/_next/static/"))
    .map((url) => url.href)
  active?.postMessage({ keepAssets: [...new Set(assets)] })
}
