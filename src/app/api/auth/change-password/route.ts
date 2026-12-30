import { changePassword } from "@/lib/auth-ops"
import { limitRate } from "@/lib/auth-store"
import { updateStore } from "@/lib/db"
import { json, readBody, route, text } from "@/lib/http"
import { requireProfile, startSession } from "@/lib/session"
import { publicProfile } from "@/lib/types"

export const POST = route(async (request) => {
  const { id } = await requireProfile()
  const body = await readBody<{ currentPassword?: unknown; newPassword?: unknown }>(request)
  await limitRate(`password:${id}`, 10, 15)
  const { profile } = await updateStore({ profileIds: [id] }, (store) =>
    changePassword(store, {
      profileId: id,
      currentPassword: text(body.currentPassword),
      newPassword: text(body.newPassword),
    })
  )
  // Every other device is signed out. This one gets a fresh session.
  const sessionToken = await startSession(profile)
  return json({ profile: publicProfile(profile), sessionToken })
})
