import Link from "next/link"
import { AlertCircle } from "lucide-react"
import { Shell } from "@/components/trip/trip-shell"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import type { PublicProfile } from "@/lib/types"

export function TripLoadError({
  profile,
  message,
}: {
  profile: PublicProfile | null
  message: string | null
}) {
  return (
    <Shell profile={profile} compact>
      <Alert variant="destructive">
        <AlertCircle />
        <AlertTitle>Could not open this trip</AlertTitle>
        <AlertDescription>{message ?? "This link may be wrong or expired."}</AlertDescription>
      </Alert>
      <Link href="/" className="mt-4 inline-block text-sm underline underline-offset-4">
        Back to home
      </Link>
    </Shell>
  )
}
