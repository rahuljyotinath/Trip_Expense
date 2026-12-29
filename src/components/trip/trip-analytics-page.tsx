"use client"

import dynamic from "next/dynamic"
import { useRouter } from "next/navigation"
import { useState } from "react"
import { TripLoadError } from "@/components/trip/trip-load-error"
import { Shell } from "@/components/trip/trip-shell"
import { applyGroupPatchOptimistic } from "@/lib/group-patch-optimistic"
import { TripAnalytics } from "@/components/trip/trip-analytics"
import { TripPageChrome } from "@/components/trip/trip-page-chrome"
import { useTripId } from "@/components/trip/use-trip-id"
import { useTripLoad } from "@/components/trip/use-trip-load"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { errorText } from "@/lib/api-error"
import { logoutUser } from "@/lib/client-api"
import { isTripAdmin } from "@/lib/trip-invites"
import type { Group } from "@/lib/types"
import { PageLoadFallback } from "@/components/page-load-fallback"
import { AlertCircle } from "lucide-react"

const ExpenseDialog = dynamic(
  () =>
    import("@/components/trip/trip-expense-payment-dialogs").then((m) => ({
      default: m.ExpenseDialog,
    })),
  { ssr: false }
)
const PaymentDialog = dynamic(
  () =>
    import("@/components/trip/trip-expense-payment-dialogs").then((m) => ({
      default: m.PaymentDialog,
    })),
  { ssr: false }
)

function mySeat(group: Group, profileId: string) {
  return group.members.find((member) => member.profileId === profileId) ?? null
}

export function TripAnalyticsPage() {
  const router = useRouter()
  const groupId = useTripId()
  const tripPath = groupId ? `/trip/${groupId}` : "/"

  const {
    profile,
    group,
    detail,
    setGroup,
    loadError,
    loading,
    fromCache,
    refreshGroup,
  } = useTripLoad(groupId, `${tripPath}/analytics`)

  const [deskError, setDeskError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const [expenseOpen, setExpenseOpen] = useState(false)
  const [paymentOpen, setPaymentOpen] = useState(false)
  const [importCsvText, setImportCsvText] = useState<string | null>(null)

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

  function tabHref(tab: "settle" | "ledger" | "people") {
    return tab === "ledger" ? tripPath : `${tripPath}?tab=${tab}`
  }

  if (loading) {
    return <PageLoadFallback message="Loading analytics…" compact />
  }

  if (!group || detail?.preview) {
    return <TripLoadError profile={profile} message={loadError} />
  }

  const seat = profile ? mySeat(group, profile.id) : null
  const tripAdmin = profile ? isTripAdmin(group, profile.id) : false
  const canWrite = Boolean(profile && seat)

  return (
    <Shell
      profile={profile}
      compact
      onHome={() => router.push("/")}
      onLogout={profile ? () => void onLogout() : undefined}
    >
      <div className="flex flex-1 flex-col">
        {deskError ? (
          <Alert variant="destructive" className="mb-4 shrink-0">
            <AlertCircle />
            <AlertTitle>Hold on</AlertTitle>
            <AlertDescription>{deskError}</AlertDescription>
          </Alert>
        ) : null}
        <TripPageChrome
          group={group}
          profile={profile}
          tripPath={tripPath}
          seatId={seat?.id ?? null}
          isTripAdmin={tripAdmin}
          canWrite={canWrite}
          busy={busy}
          copied={copied}
          fromCache={fromCache}
          activeTab="analytics"
          tabHref={tabHref}
          onCopy={copyInvite}
          onImportCsvReady={setImportCsvText}
          onImportCsvError={setDeskError}
          onPaymentOpen={() => setPaymentOpen(true)}
          onAddExpense={() => setExpenseOpen(true)}
        >
          <TripAnalytics group={group} tripPath={tripPath} />
        </TripPageChrome>
      </div>
      <Dialog
        open={Boolean(importCsvText)}
        onOpenChange={(open) => !open && setImportCsvText(null)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Import trip CSV?</DialogTitle>
            <DialogDescription>
              This replaces the names, spends, and paid-back entries on this trip with the ones
              in the file. People keep their seat when their name is in the file.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setImportCsvText(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={busy || !importCsvText || !profile}
              onClick={() => {
                if (!importCsvText || !profile) return
                const csv = importCsvText
                applyGroupPatchOptimistic({
                  group,
                  profile,
                  body: {
                    action: "import-trip-csv",
                    csv,
                    profileId: profile.id,
                  },
                  onGroup: setGroup,
                  onError: setDeskError,
                  onBusy: setBusy,
                  onDone: () => setImportCsvText(null),
                  refresh: refreshGroup,
                })
              }}
            >
              Replace from CSV
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {profile ? (
        <>
          <ExpenseDialog
            open={expenseOpen}
            expense={null}
            defaultDate={null}
            group={group}
            profile={profile}
            busy={busy}
            onOpen={setExpenseOpen}
            onSaved={() => setExpenseOpen(false)}
            onGroup={setGroup}
            onBusy={setBusy}
          />
          <PaymentDialog
            open={paymentOpen}
            group={group}
            profile={profile}
            busy={busy}
            onOpen={setPaymentOpen}
            onSaved={() => setPaymentOpen(false)}
            onGroup={setGroup}
            onBusy={setBusy}
          />
        </>
      ) : null}
    </Shell>
  )
}
