import { limitRate } from "@/lib/auth-store"
import { contactListFromEnriched } from "@/lib/contact-list"
import { readContactStore, readProfileById, readProfileForSearch, updateStore } from "@/lib/db"
import { json, readBody, route, text } from "@/lib/http"
import { addContact, removeContact } from "@/lib/operations"
import { requireProfile } from "@/lib/session"
import { listContactsForProfile } from "@/lib/trip-contacts"

async function friendsOf(profileId: string) {
  const store = await readContactStore(profileId)
  return contactListFromEnriched(listContactsForProfile(store, profileId))
}

export const GET = route(async () => {
  const { id } = await requireProfile()
  return json({ contacts: await friendsOf(id) })
})

export const POST = route(async (request) => {
  const { id } = await requireProfile()
  const body = await readBody<{ action?: unknown; query?: unknown; targetProfileId?: unknown }>(
    request
  )
  if (body.action === "remove") {
    const targetProfileId = text(body.targetProfileId)
    await updateStore({ profileIds: [id] }, (store) =>
      removeContact(store, { ownerProfileId: id, targetProfileId })
    )
    return json({ contacts: await friendsOf(id) })
  }
  await limitRate(`search:${id}`, 120, 10)
  const target = text(body.targetProfileId).trim()
    ? await readProfileById(text(body.targetProfileId).trim())
    : await readProfileForSearch(text(body.query))
  if (!target?.passwordHash) throw new Error("No one matches that username or email.")
  if (target.id === id) throw new Error("That is you.")
  await updateStore({ profileIds: [id, target.id] }, (store) =>
    addContact(store, { ownerProfileId: id, targetProfileId: target.id, source: "friend" })
  )
  return json({ contacts: await friendsOf(id) })
})
