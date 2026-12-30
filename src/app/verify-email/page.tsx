import { Suspense } from "react"
import { PageLoadFallback } from "@/components/page-load-fallback"
import { VerifyEmailPage } from "@/components/profile/verify-email-page"

export default function Page() {
  return (
    <Suspense fallback={<PageLoadFallback />}>
      <VerifyEmailPage />
    </Suspense>
  )
}
