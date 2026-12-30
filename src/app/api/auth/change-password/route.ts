import { changePassword, validatePassword } from "@/lib/auth-ops"
import { limitRate } from "@/lib/auth-store"
import { updateStore } from "@/lib/db"
import { json, readBody, route, text } from "@/lib/http"
import { hashPassword, verifyPassword } from "@/lib/passwords"
import { requireProfile, startSession } from "@/lib/session"
import { publicProfile } from "@/lib/types"

export const POST = route(async (request) => {
  const { id, passwordHash: checkedHash } = await requireProfile()
  const body = await readBody<{ currentPassword?: unknown; newPassword?: unknown }>(request)
  await limitRate(`password:${id}`, 10, 15)
  const newPassword = validatePassword(text(body.newPassword))
  if (!(await verifyPassword(text(body.currentPassword), checkedHash))) {
    throw new Error("Your current password is not right.")
  }
  const passwordHash = await hashPassword(newPassword)
  const { profile } = await updateStore({ profileIds: [id] }, (store) =>
    changePassword(store, { profileId: id, checkedHash, passwordHash })
  )
  // Every other device is signed out. This one gets a fresh session.
  const sessionToken = await startSession(profile)
  return json({ profile: publicProfile(profile), sessionToken })
})
