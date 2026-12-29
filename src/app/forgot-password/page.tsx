import { Suspense } from "react"
import { PageLoadFallback } from "@/components/page-load-fallback"
import { ForgotPasswordPage } from "@/components/profile/forgot-password-page"

export default function Page() {
  return (
    <Suspense fallback={<PageLoadFallback />}>
      <ForgotPasswordPage />
    </Suspense>
  )
}
