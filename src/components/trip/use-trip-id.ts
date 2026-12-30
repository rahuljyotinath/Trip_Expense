"use client"

import { usePathname } from "next/navigation"

/** The trip in the address bar. Read from the path, because /open-trip stands in for it offline. */
export function useTripId() {
  const match = /^\/trip\/([^/]+)/.exec(usePathname() ?? "")
  return match ? decodeURIComponent(match[1]!) : ""
}
