import { normalizeUsername, signUp } from "@/lib/auth-ops"
import { clientIp, limitRate } from "@/lib/auth-store"
import { updateStore } from "@/lib/db"
import { HttpError, json, readBody, route, text } from "@/lib/http"
import { startSession } from "@/lib/session"
import { publicProfile } from "@/lib/types"

export const POST = route(async (request) => {
  const body = await readBody<{ username?: unknown; password?: unknown; name?: unknown }>(request)
  await limitRate(`signup:${clientIp(request)}`, 20, 60)
  const username = text(body.username)
  try {
    const { profile } = await updateStore({ usernames: [normalizeUsername(username)] }, (store) =>
      signUp(store, { username, password: text(body.password), name: text(body.name) })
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
