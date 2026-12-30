import { setPassword } from "@/lib/auth-ops"
import { clientIp, consumeAuthToken, limitRate } from "@/lib/auth-store"
import { updateStore } from "@/lib/db"
import { json, readBody, route, text } from "@/lib/http"
import { hashPassword } from "@/lib/passwords"
import { MIN_PASSWORD } from "@/lib/profile-setup"
import { startSession } from "@/lib/session"
import { publicProfile } from "@/lib/types"

export const POST = route(async (request) => {
  const body = await readBody<{ token?: unknown; password?: unknown }>(request)
  await limitRate(`reset:${clientIp(request)}`, 30, 60)
  const password = text(body.password)
  // Checked before the token is used up, so a short password does not waste the link.
  if (password.length < MIN_PASSWORD || password.length > 200) {
    throw new Error(`Password must be ${MIN_PASSWORD} to 200 characters.`)
  }
  const token = await consumeAuthToken(text(body.token), "reset_password")
  if (!token) throw new Error("That link has expired or was already used. Ask for a new one.")
  const passwordHash = await hashPassword(password)
  const { profile } = await updateStore({ profileIds: [token.profileId] }, (store) =>
    setPassword(store, token.profileId, passwordHash)
  )
  const sessionToken = await startSession(profile)
  return json({ profile: publicProfile(profile), sessionToken })
})
