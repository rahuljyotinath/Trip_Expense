import { Suspense } from "react"
import { PageLoadFallback } from "@/components/page-load-fallback"
import { ResetPasswordPage } from "@/components/profile/reset-password-page"

export default function Page() {
  return (
    <Suspense fallback={<PageLoadFallback />}>
      <ResetPasswordPage />
    </Suspense>
  )
}
