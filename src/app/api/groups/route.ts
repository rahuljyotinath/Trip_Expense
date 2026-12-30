import { limitRate } from "@/lib/auth-store"
import {
  readContactStore,
  readGroupByCode,
  readGroupsForProfile,
  readTripMeta,
  updateStore,
} from "@/lib/db"
import { json, readBody, route, text } from "@/lib/http"
import { createGroup, type RosterEntry } from "@/lib/operations"
import { requireProfile } from "@/lib/session"
import { canViewGroup, groupForViewer, tripPreview } from "@/lib/trip-access"
import { assertRosterProfileIdsAreFriends } from "@/lib/trip-contacts"

export const GET = route(async (request) => {
  const { id } = await requireProfile()
  const params = new URL(request.url).searchParams
  const code = params.get("code")
  if (code) {
    await limitRate(`code:${id}`, 30, 10)
    const group = await readGroupByCode(code)
    if (!group) return json({ error: "No trip uses that code." }, 404)
    const { joinRequests } = await readTripMeta(group.id)
    const joinRequest = joinRequests.find((item) => item.profileId === id) ?? null
    const allowed = canViewGroup(id, group, { joinCode: code, joinRequests })
    return json({
      group: allowed ? groupForViewer(group, id) : tripPreview(group),
      preview: !allowed,
      joinRequest,
    })
  }
  const profileId = params.get("profileId")
  if (!profileId) return json({ error: "profileId or code required." }, 400)
  if (profileId !== id) return json({ error: "Forbidden." }, 403)
  const groups = await readGroupsForProfile(id)
  return json({ groups: groups.map((group) => groupForViewer(group, id)) })
})

const MAX_PEOPLE = 200

function readRoster(value: unknown): RosterEntry[] {
  if (!Array.isArray(value)) return []
  if (value.length > MAX_PEOPLE) throw new Error(`A trip can have up to ${MAX_PEOPLE} people.`)
  return value.map((row) => {
    if (typeof row === "string") return { name: row }
    const entry = (row ?? {}) as { name?: unknown; profileId?: unknown }
    return { name: text(entry.name), profileId: text(entry.profileId).trim() || null }
  })
}

export const POST = route(async (request) => {
  const { id } = await requireProfile()
  const body = await readBody<Record<string, unknown>>(request)
  const roster = readRoster(body.roster ?? body.memberNames)
  if (roster.some((row) => row.profileId)) {
    assertRosterProfileIdsAreFriends(await readContactStore(id), id, roster)
  }
  const friendIds = roster.map((row) => row.profileId).filter((item): item is string => Boolean(item))
  const result = await updateStore({ profileIds: [id, ...friendIds] }, (store) =>
    createGroup(store, {
      name: text(body.name),
      currency: text(body.currency) || undefined,
      startDate: text(body.startDate) || null,
      endDate: text(body.endDate) || null,
      roster,
      createdByProfileId: id,
    })
  )
  return json({ group: result.group })
})
