import { limitRate } from "@/lib/auth-store"
import { readProfileByUsername } from "@/lib/db"
import { json, route } from "@/lib/http"
import { requireProfile } from "@/lib/session"
import { publicProfileView } from "@/lib/types"

export const GET = route(async (request) => {
  const viewer = await requireProfile()
  const username = new URL(request.url).searchParams.get("username")?.trim() ?? ""
  if (!username) return json({ error: "Username required." }, 400)
  await limitRate(`search:${viewer.id}`, 120, 10)
  const profile = await readProfileByUsername(username)
  if (!profile?.passwordHash) return json({ error: "Profile not found." }, 404)
  return json({ profile: publicProfileView(profile) })
})
