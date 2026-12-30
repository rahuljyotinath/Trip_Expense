"use client"

import { useSyncExternalStore } from "react"
import { PageLoadFallback } from "@/components/page-load-fallback"
import { TripAnalyticsPage } from "@/components/trip/trip-analytics-page"
import { TripPage } from "@/components/trip/trip-page"
import { TripSettingsPage } from "@/components/trip/trip-settings-page"

const never = () => () => {}

/**
 * The service worker serves this one static page for every /trip address when there is no
 * connection. The real trip pages need the server to finish loading.
 */
export function OpenTripPage() {
  const path = useSyncExternalStore(
    never,
    () => window.location.pathname,
    () => ""
  )
  if (!path.startsWith("/trip/")) return <PageLoadFallback message="Loading trip…" compact />
  if (path.endsWith("/settings")) return <TripSettingsPage />
  if (path.endsWith("/analytics")) return <TripAnalyticsPage />
  return <TripPage />
}
