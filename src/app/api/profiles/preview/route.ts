import { limitRate } from "@/lib/auth-store"
import { readProfileForSearch } from "@/lib/db"
import { json, route } from "@/lib/http"
import { requireProfile } from "@/lib/session"
import { publicProfileView } from "@/lib/types"

export const GET = route(async (request) => {
  const viewer = await requireProfile()
  const q = new URL(request.url).searchParams.get("q")?.trim() ?? ""
  if (!q) return json({ profile: null })
  await limitRate(`search:${viewer.id}`, 120, 10)
  const match = await readProfileForSearch(q)
  return json({ profile: match?.passwordHash ? publicProfileView(match) : null })
})
