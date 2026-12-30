import { json, route } from "@/lib/http"
import { currentProfile } from "@/lib/session"
import { publicProfile } from "@/lib/types"

export const GET = route(async () => {
  const profile = await currentProfile()
  return json({ profile: profile ? publicProfile(profile) : null })
})
