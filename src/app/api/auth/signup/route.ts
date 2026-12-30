import { normalizeUsername, signUp, validatePassword, validateUsername } from "@/lib/auth-ops"
import { clientIp, limitRate } from "@/lib/auth-store"
import { updateStore } from "@/lib/db"
import { HttpError, json, readBody, route, text } from "@/lib/http"
import { hashPassword } from "@/lib/passwords"
import { startSession } from "@/lib/session"
import { publicProfile } from "@/lib/types"

export const POST = route(async (request) => {
  const body = await readBody<{ username?: unknown; password?: unknown; name?: unknown }>(request)
  await limitRate(`signup:${clientIp(request)}`, 20, 60)
  const username = text(body.username)
  validateUsername(username)
  const passwordHash = await hashPassword(validatePassword(text(body.password)))
  try {
    const { profile } = await updateStore({ usernames: [normalizeUsername(username)] }, (store) =>
      signUp(store, { username, passwordHash, name: text(body.name) })
    )
    const sessionToken = await startSession(profile)
    return json({ profile: publicProfile(profile), sessionToken })
  } catch (error) {
    if ((error as { constraint_name?: string }).constraint_name === "profiles_username_lower_idx") {
      throw new HttpError(400, "That username is taken.")
    }
    throw error
  }
})
