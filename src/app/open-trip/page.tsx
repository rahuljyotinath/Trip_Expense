import { Suspense } from "react"
import { PageLoadFallback } from "@/components/page-load-fallback"
import { OpenTripPage } from "@/components/trip/open-trip-page"

export default function Page() {
  return (
    <Suspense fallback={<PageLoadFallback message="Loading trip…" compact />}>
      <OpenTripPage />
    </Suspense>
  )
}
