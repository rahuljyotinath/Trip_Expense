"use client"

import { useState } from "react"
import { formatTripDates } from "@/components/trip/trip-format"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { errorText } from "@/lib/api-error"
import { patchGroup, respondTripInvite, type GroupFetchDetail } from "@/lib/client-api"
import { suggestedMember } from "@/lib/operations"
import type { Group, PublicProfile } from "@/lib/types"

/** Runs one step at a time and keeps its error next to the button that caused it. */
function useStep() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function run(step: () => Promise<unknown>) {
    setBusy(true)
    setError(null)
    try {
      await step()
    } catch (failure) {
      setError(errorText(failure))
    } finally {
      setBusy(false)
    }
  }
  return { busy, error, run }
}

/** What someone sees before they are let in: the trip's name, and the next step for them. */
export function TripJoinCard({
  detail,
  joinCode,
  onChanged,
  onDeclined,
}: {
  detail: GroupFetchDetail
  joinCode: string
  onChanged: () => Promise<void>
  onDeclined: () => void
}) {
  const { group, viewerTripInvite: invite, joinRequest } = detail
  const { busy, error, run } = useStep()
  const dates = formatTripDates(group)
  const waiting = joinRequest?.status === "pending"

  return (
    <Card className="max-w-xl">
      <CardHeader>
        <CardTitle className="font-heading text-3xl">{group.name}</CardTitle>
        <CardDescription>
          {dates ? `${dates}. ` : ""}
          {waiting
            ? "Your request is with the trip admin. You can open the trip once they approve it."
            : invite
              ? "You are invited to this trip."
              : joinRequest?.status === "rejected"
                ? "Your last request was declined. You can ask again."
                : "The trip admin approves who joins."}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {error ? (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {waiting ? (
            <Button variant="outline" disabled={busy} onClick={() => void run(onChanged)}>
              Check again
            </Button>
          ) : invite ? (
            <>
              <Button
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await respondTripInvite("accept", invite.id)
                    await onChanged()
                  })
                }
              >
                Accept invite
              </Button>
              <Button
                variant="outline"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await respondTripInvite("decline", invite.id)
                    onDeclined()
                  })
                }
              >
                Decline
              </Button>
            </>
          ) : (
            <Button
              disabled={busy || !joinCode}
              onClick={() =>
                void run(async () => {
                  await patchGroup(group.id, { action: "request-join", code: joinCode })
                  await onChanged()
                })
              }
            >
              Ask to join
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  )
}

/** For someone who is let in but has not said which name on the trip is theirs. */
export function ClaimSeatCard({
  group,
  profile,
  joinCode,
  onGroup,
}: {
  group: Group
  profile: PublicProfile
  joinCode: string
  onGroup: (group: Group) => void
}) {
  const { busy, error, run } = useStep()
  const open = group.members.filter((member) => !member.profileId)
  const suggestion = suggestedMember(group, profile.name)

  return (
    <Card className="mb-4">
      <CardHeader>
        <CardTitle>Which one is you?</CardTitle>
        <CardDescription>
          {open.length > 0
            ? "Pick your name to log spends and see your balance."
            : "Every name on this trip is taken. Ask the trip admin to add you."}
        </CardDescription>
      </CardHeader>
      {open.length > 0 ? (
        <CardContent className="space-y-3">
          {error ? (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
          <div className="flex flex-wrap gap-2">
            {open.map((member) => (
              <Button
                key={member.id}
                variant="outline"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    const answer = await patchGroup(group.id, {
                      action: "claim",
                      memberId: member.id,
                      code: joinCode || group.code,
                    })
                    if (!answer.preview) onGroup(answer.group)
                  })
                }
              >
                {member.name}
                {suggestion?.id === member.id ? " · looks like you" : ""}
              </Button>
            ))}
          </div>
        </CardContent>
      ) : null}
    </Card>
  )
}
