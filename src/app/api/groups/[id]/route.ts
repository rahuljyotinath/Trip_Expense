import { limitRate } from "@/lib/auth-store"
import { readProfileById, readProfileForSearch, updateStore } from "@/lib/db"
import { HttpError, json, readBody, route } from "@/lib/http"
import { mailReady, sendTripInviteEmail } from "@/lib/mailer"
import { groupChange } from "@/lib/group-changes"
import { deleteGroup } from "@/lib/operations"
import { requireProfile } from "@/lib/session"
import { text } from "@/lib/text"
import { canViewGroup, groupForViewer, tripPreview } from "@/lib/trip-access"
import { loadTripGetPayload } from "@/lib/trip-get-context"
import { tripJoinPath } from "@/lib/trip-invite-url"

type Context = { params: Promise<{ id: string }> }

export const GET = route<Context>(async (request, { params }) => {
  const viewer = await requireProfile()
  const { id } = await params
  const joinCode = new URL(request.url).searchParams.get("join")
  if (joinCode) await limitRate(`code:${viewer.id}`, 60, 10)
  const payload = await loadTripGetPayload(id, viewer, joinCode)
  if ("error" in payload) {
    if (payload.error === "not_found") throw new HttpError(404, "Trip not found.")
    throw new HttpError(403, "You don't have access to this trip.", "forbidden")
  }
  return json(payload)
})

export const PATCH = route<Context>(async (request, { params }) => {
  const profile = await requireProfile()
  const { id } = await params
  const body = await readBody<Record<string, unknown>>(request)
  const action = text(body.action)
  const change = groupChange(action)

  const profileIds = [profile.id]
  const inviting = action === "send-trip-invite"
  if (inviting) {
    await limitRate(`invite:${profile.id}`, 40, 60)
    const target = text(body.targetProfileId).trim()
      ? await readProfileById(text(body.targetProfileId).trim())
      : await readProfileForSearch(text(body.email))
    if (target) {
      body.targetProfileId = target.id
      profileIds.push(target.id)
    }
  }
  if (action === "request-join" || action === "claim") await limitRate(`code:${profile.id}`, 60, 10)

  const { before, after, invite } = await updateStore({ tripIds: [id], profileIds }, (store) => {
    const result = change(store, id, profile.id, body)
    return {
      store: result.store,
      before: store,
      after: result,
      invite: inviting ? result.store.tripInvites?.find((item) => !store.tripInvites?.includes(item)) : null,
    }
  })

  const { group } = after
  let mailed = false
  if (invite?.invitedEmail && mailReady()) {
    try {
      await sendTripInviteEmail(
        invite.invitedEmail,
        profile.name,
        group.name,
        tripJoinPath(group.id, group.code)
      )
      mailed = true
    } catch (error) {
      // The invite is saved and shows up when they sign in, so a mail failure is not fatal.
      console.error("[mail] invite not sent", error)
    }
  }
  const joinRequests = after.store.joinRequests ?? before.joinRequests ?? []
  const allowed = canViewGroup(profile.id, group, { joinCode: text(body.code), joinRequests })
  return json({
    group: allowed ? groupForViewer(group, profile.id) : tripPreview(group),
    preview: !allowed,
    joinRequest: joinRequests.find((item) => item.profileId === profile.id) ?? null,
    ...(inviting ? { mailed } : {}),
  })
})

export const DELETE = route<Context>(async (_request, { params }) => {
  const profile = await requireProfile()
  const { id } = await params
  await updateStore({ tripIds: [id], profileIds: [profile.id] }, (store) =>
    deleteGroup(store, { groupId: id, profileId: profile.id })
  )
  return json({ ok: true })
})
