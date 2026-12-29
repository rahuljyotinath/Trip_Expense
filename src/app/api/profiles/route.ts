import { json, route } from "@/lib/http"
import { requireProfile } from "@/lib/session"
import { publicProfile } from "@/lib/types"

export const GET = route(async (request) => {
  const profile = await requireProfile()
  const id = new URL(request.url).searchParams.get("id")
  if (!id) return json({ error: "Profile id required." }, 400)
  if (id !== profile.id) return json({ error: "Forbidden." }, 403)
  return json({ profile: publicProfile(profile) })
})
