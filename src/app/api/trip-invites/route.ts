import { readInvite, readPendingInvites, updateStore } from "@/lib/db"
import { json, readBody, route, text } from "@/lib/http"
import { acceptTripInvite, declineTripInvite } from "@/lib/operations"
import { requireProfile } from "@/lib/session"
import { groupForViewer, tripPreview } from "@/lib/trip-access"

export const GET = route(async () => {
  const profile = await requireProfile()
  const invites = await readPendingInvites(profile)
  return json({
    invites: invites.map(({ id, groupId, status, tripName, invitedEmail, invitedPhone }) => ({
      id,
      groupId,
      status,
      tripName,
      invitedEmail,
      invitedPhone,
    })),
  })
})

export const POST = route(async (request) => {
  const { id } = await requireProfile()
  const body = await readBody<{ action?: unknown; inviteId?: unknown }>(request)
  const inviteId = text(body.inviteId)
  const invite = inviteId ? await readInvite(inviteId) : null
  if (!invite) throw new Error("Invite not found.")
  const scope = { tripIds: [invite.groupId], profileIds: [id] }

  if (body.action === "decline") {
    await updateStore(scope, (store) => declineTripInvite(store, { inviteId, profileId: id }))
    return json({ group: null, joinRequest: null })
  }
  if (body.action !== "accept") throw new Error("Unknown action.")
  const { group, joinRequest } = await updateStore(scope, (store) =>
    acceptTripInvite(store, { inviteId, profileId: id })
  )
  const approved = joinRequest.status === "approved"
  return json({
    group: approved ? groupForViewer(group, id) : { ...tripPreview(group), code: "" },
    preview: !approved,
    joinRequest,
  })
})
