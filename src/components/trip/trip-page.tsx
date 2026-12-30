"use client"

import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { useState } from "react"
import { AlertCircle } from "lucide-react"
import { PageLoadFallback } from "@/components/page-load-fallback"
import { TripDesk } from "@/components/trip/trip-desk"
import { ClaimSeatCard, TripJoinCard } from "@/components/trip/trip-join-card"
import { TripLoadError } from "@/components/trip/trip-load-error"
import { Shell } from "@/components/trip/trip-shell"
import { useTripId } from "@/components/trip/use-trip-id"
import { useTripLoad } from "@/components/trip/use-trip-load"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { errorText } from "@/lib/api-error"
import { logoutUser } from "@/lib/client-api"
import { isGroupMember } from "@/lib/trip-access"

export function TripPage() {
  const router = useRouter()
  const joinCode = (useSearchParams().get("join") ?? "").trim().toUpperCase()
  const groupId = useTripId()
  const tripPath = groupId ? `/trip/${groupId}` : "/"

  const { profile, group, detail, setGroup, loadError, loading, fromCache, refreshGroup } =
    useTripLoad(groupId, tripPath)

  const [deskError, setDeskError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const [expenseOpen, setExpenseOpen] = useState(false)
  const [paymentOpen, setPaymentOpen] = useState(false)

  async function copyInvite(value: string) {
    await navigator.clipboard.writeText(value)
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1400)
  }

  async function onLogout() {
    try {
      if (await logoutUser()) router.replace("/login")
    } catch (error) {
      setDeskError(errorText(error))
    }
  }

  if (loading) return <PageLoadFallback message="Loading trip…" compact />
  if (!group || !detail || !profile) {
    return <TripLoadError profile={profile} message={loadError} />
  }

  const seated = isGroupMember(profile.id, group)
  const requests = detail.pendingJoinRequests.length

  return (
    <Shell
      profile={profile}
      compact
      onHome={() => router.push("/")}
      onLogout={() => void onLogout()}
    >
      <div className="flex flex-1 flex-col">
        {deskError ? (
          <Alert variant="destructive" className="mb-4 shrink-0">
            <AlertCircle />
            <AlertTitle>Hold on</AlertTitle>
            <AlertDescription>{deskError}</AlertDescription>
          </Alert>
        ) : null}
        {detail.preview ? (
          <TripJoinCard
            detail={detail}
            joinCode={joinCode}
            onChanged={refreshGroup}
            onDeclined={() => router.replace("/")}
          />
        ) : (
          <>
            {requests > 0 ? (
              <Alert className="mb-4 shrink-0">
                <AlertTitle>
                  {requests === 1 ? "Someone wants to join" : `${requests} people want to join`}
                </AlertTitle>
                <AlertDescription>
                  <Link href={`${tripPath}/settings`} className="underline underline-offset-2">
                    Approve or decline in trip settings
                  </Link>
                </AlertDescription>
              </Alert>
            ) : null}
            {!seated ? (
              <ClaimSeatCard
                group={group}
                profile={profile}
                joinCode={joinCode}
                onGroup={setGroup}
              />
            ) : null}
            <TripDesk
              profile={profile}
              group={group}
              tripPath={tripPath}
              busy={busy}
              copied={copied}
              expenseOpen={expenseOpen}
              paymentOpen={paymentOpen}
              onExpenseOpen={setExpenseOpen}
              onPaymentOpen={setPaymentOpen}
              onCopy={copyInvite}
              onRefresh={refreshGroup}
              onGroup={setGroup}
              onError={setDeskError}
              onBusy={setBusy}
              onLeft={() => router.replace("/")}
              fromCache={fromCache}
              linkedProfiles={detail.linkedProfiles}
            />
          </>
        )}
      </div>
    </Shell>
  )
}
