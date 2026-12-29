"use client"

import { useState } from "react"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { errorText } from "@/lib/api-error"
import { deleteTrip } from "@/lib/client-api"
import type { Group } from "@/lib/types"

export function TripDeleteCard({ group, onDeleted }: { group: Group; onDeleted: () => void }) {
  const [typed, setTyped] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function onDelete() {
    setBusy(true)
    setError(null)
    try {
      await deleteTrip(group.id)
      onDeleted()
    } catch (failure) {
      setError(errorText(failure))
      setBusy(false)
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Delete trip</CardTitle>
        <CardDescription>
          This deletes every spend and payment for everyone on the trip, and it cannot be undone.
          Export a CSV first if anyone needs a record.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {error ? (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
        <div className="space-y-1.5">
          <Label htmlFor="delete-trip-name">Type {group.name} to confirm</Label>
          <Input
            id="delete-trip-name"
            value={typed}
            autoComplete="off"
            disabled={busy}
            onChange={(event) => setTyped(event.target.value)}
          />
        </div>
        <Button
          variant="destructive"
          disabled={busy || typed.trim() !== group.name.trim()}
          onClick={() => void onDelete()}
        >
          Delete trip
        </Button>
      </CardContent>
    </Card>
  )
}
