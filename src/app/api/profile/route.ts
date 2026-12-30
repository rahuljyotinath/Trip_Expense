import { updateProfile } from "@/lib/auth-ops"
import { limitRate } from "@/lib/auth-store"
import { readGroupsForProfile, updateStore } from "@/lib/db"
import { HttpError, json, readBody, route, text } from "@/lib/http"
import { deleteAccount } from "@/lib/operations"
import { verifyPassword } from "@/lib/passwords"
import { clearSession, currentProfile, requireProfile } from "@/lib/session"
import { publicProfile } from "@/lib/types"

export const GET = route(async () => {
  const profile = await currentProfile()
  return json({ profile: profile ? publicProfile(profile) : null })
})

export const PATCH = route(async (request) => {
  const { id } = await requireProfile()
  const body = await readBody<{ name?: unknown; email?: unknown; phone?: unknown; upiId?: unknown }>(
    request
  )
  const field = (value: unknown) => (value === undefined ? undefined : text(value))
  const result = await updateStore({ profileIds: [id] }, (store) =>
    updateProfile(store, {
      profileId: id,
      name: field(body.name),
      email: field(body.email),
      phone: field(body.phone),
      upiId: field(body.upiId),
    })
  )
  return json({ profile: publicProfile(result.profile) })
})

export const DELETE = route(async (request) => {
  const profile = await requireProfile()
  const body = await readBody<{ password?: unknown }>(request)
  await limitRate(`password:${profile.id}`, 10, 15)
  if (!(await verifyPassword(text(body.password), profile.passwordHash))) {
    throw new HttpError(400, "That password is not right.")
  }
  const trips = await readGroupsForProfile(profile.id)
  await updateStore({ tripIds: trips.map((item) => item.id), profileIds: [profile.id] }, (store) =>
    deleteAccount(store, profile.id)
  )
  await clearSession()
  return json({ ok: true })
})
