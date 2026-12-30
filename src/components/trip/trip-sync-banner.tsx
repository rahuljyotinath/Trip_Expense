"use client"

import Link from "next/link"
import { useSyncExternalStore } from "react"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  discardRefused,
  emptyOutboxStatus,
  outboxStatus,
  retryRefused,
  subscribeOutbox,
} from "@/lib/client-api"
import { formatMoney } from "@/lib/money"
import type { RefusedOp } from "@/lib/offline-outbox"

const LABELS: Record<string, string> = {
  "add-expense": "New spend",
  "update-expense": "Edited spend",
  "delete-expense": "Deleted spend",
  "void-expense": "Removed spend",
  "add-payment": "New paid-back",
  "update-payment": "Edited paid-back",
  "void-payment": "Removed paid-back",
  "reorder-ledger-day": "New order",
}

function describe(op: RefusedOp, currency: string) {
  const { action, reason, amount } = op.body
  return [
    LABELS[String(action)] ?? "Change",
    typeof reason === "string" && reason ? `“${reason}”` : null,
    typeof amount === "number" ? formatMoney(amount, currency) : null,
  ]
    .filter(Boolean)
    .join(" ")
}

/** Says what has not reached the server yet, and never lets a refused change vanish quietly. */
export function TripSyncBanner({
  groupId,
  currency,
  tripPath,
  fromCache,
}: {
  groupId: string
  currency: string
  tripPath: string
  fromCache: boolean
}) {
  const status = useSyncExternalStore(
    subscribeOutbox,
    () => outboxStatus(groupId),
    emptyOutboxStatus
  )
  const { pending, refused, paused } = status
  const count = `${pending} ${pending === 1 ? "change" : "changes"}`

  return (
    <>
      {pending > 0 ? (
        <p className="mt-1 text-xs text-muted-foreground" role="status">
          {paused === "signed-out" ? (
            <>
              {count} saved on this device.{" "}
              <Link
                href={`/login?next=${encodeURIComponent(tripPath)}`}
                className="underline underline-offset-2"
              >
                Sign in again
              </Link>{" "}
              to sync.
            </>
          ) : paused ? (
            `${count} saved on this device. Will sync when the connection is back.`
          ) : (
            "Saving…"
          )}
        </p>
      ) : fromCache ? (
        <p className="mt-1 text-xs text-muted-foreground" role="status">
          Showing the copy on this device.
        </p>
      ) : null}
      {refused.map((op) => (
        <Alert key={op.opId} variant="destructive" className="mt-2">
          <AlertTitle>Not saved: {describe(op, currency)}</AlertTitle>
          <AlertDescription className="space-y-2">
            <p>{op.reason}</p>
            <div className="flex gap-2">
              <Button size="xs" variant="outline" onClick={() => void retryRefused(op.opId)}>
                Try again
              </Button>
              <Button size="xs" variant="ghost" onClick={() => discardRefused(op.opId)}>
                Discard
              </Button>
            </div>
          </AlertDescription>
        </Alert>
      ))}
    </>
  )
}
