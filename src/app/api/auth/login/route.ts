import { logInWithProfile, normalizeUsername } from "@/lib/auth-ops"
import { clearRate, clientIp, limitRate } from "@/lib/auth-store"
import { readProfileByUsername } from "@/lib/db"
import { json, readBody, route, text } from "@/lib/http"
import { startSession } from "@/lib/session"
import { publicProfile } from "@/lib/types"

export const POST = route(async (request) => {
  const body = await readBody<{ username?: unknown; password?: unknown }>(request)
  const username = normalizeUsername(text(body.username)).slice(0, 80)
  const ip = clientIp(request)
  // Per address and name first, so a stranger cannot lock someone out of their own account.
  const pairKey = `login:${ip}:${username}`
  await limitRate(pairKey, 10, 15)
  await limitRate(`login:${ip}`, 100, 15)
  await limitRate(`login-name:${username}`, 200, 60)
  const { profile } = logInWithProfile(await readProfileByUsername(username), {
    username,
    password: text(body.password),
  })
  await clearRate(pairKey)
  const sessionToken = await startSession(profile)
  return json({ profile: publicProfile(profile), sessionToken })
})
