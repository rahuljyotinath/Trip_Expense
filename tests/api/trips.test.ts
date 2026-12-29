import assert from "node:assert/strict"
import test, { after, before } from "node:test"
import { openTrip, seatOf, spendBody, startApp, type App, type Person } from "./harness"

let app: App
before(async () => {
  app = await startApp({ servers: 3 })
})
after(() => app.stop())
const path = (group: { id: string }) => `/api/groups/${group.id}`

/** Lets someone in through the join code and an approval, and seats them. */
async function join(owner: Person, guest: Person, group: { id: string; code: string }, name: string) {
  await guest.patch(path(group), { action: "request-join", code: group.code })
  const { body } = await owner.get(path(group))
  const request = body.pendingJoinRequests.find(
    (item: { profileId: string }) => item.profileId === guest.id
  )
  await owner.patch(path(group), { action: "approve-join-request", requestId: request.id })
  return guest.patch(path(group), { action: "claim", memberId: seatOf(body.group, name).id })
}

test("a join code alone shows the trip's name and nothing else", async () => {
  const owner = await app.person("o1")
  const stranger = await app.person("s1")
  const group = await openTrip(owner)
  await owner.patch(path(group), spendBody(group, { reason: "Secret dinner" }))

  for (const url of [`/api/groups?code=${group.code}`, `${path(group)}?join=${group.code}`]) {
    const { status, body } = await stranger.get(url)
    assert.equal(status, 200, url)
    assert.equal(body.preview, true)
    assert.equal(body.group.name, "Goa")
    assert.equal(/Secret|Friend/.test(JSON.stringify(body)), false)
  }
  assert.equal((await stranger.get(path(group))).status, 403)

  const asked = await stranger.patch(path(group), { action: "request-join", code: group.code })
  assert.equal(asked.body.preview, true)
  assert.deepEqual(asked.body.group.members, [])
  const sneaky = await stranger.patch(path(group), spendBody(group))
  assert.equal(sneaky.status, 400)
})

test("the invite link works from asking to join to logging a spend", async () => {
  const owner = await app.person("o2")
  const guest = await app.person("g2")
  const group = await openTrip(owner)
  const seated = await join(owner, guest, group, "Friend")
  assert.equal(seated.status, 200, seated.body.error)
  assert.equal(seatOf(seated.body.group, "Friend").profileId, guest.id)
  assert.equal((await guest.patch(path(group), spendBody(group))).status, 200)
  assert.equal((await guest.get(`/api/groups?profileId=${guest.id}`)).body.groups.length, 1)
})

test("solo spends stay with the person who logged them", async () => {
  const owner = await app.person("o3")
  const guest = await app.person("g3")
  const group = await openTrip(owner)
  await join(owner, guest, group, "Friend")
  const mine = group.members[0]!.id
  await owner.patch(path(group), spendBody(group, { reason: "Gift", participantIds: [mine] }))
  assert.equal((await owner.get(path(group))).body.group.expenses.length, 1)
  assert.equal((await guest.get(path(group))).body.group.expenses.length, 0)

  // A change by someone who cannot see the solo spend must not remove it.
  const after = await guest.patch(path(group), spendBody(group))
  assert.equal(after.body.group.expenses.length, 1)
  assert.equal((await owner.get(path(group))).body.group.expenses.length, 2)
})

test("copying someone's email does not open their invite", async () => {
  const owner = await app.person("o4")
  const group = await openTrip(owner)
  const email = "priya@example.com"
  const sent = await owner.patch(path(group), { action: "send-trip-invite", email })
  assert.equal(sent.body.mailed, true)
  assert.ok(app.mails.some((mail) => mail.to === email && /invited you/.test(mail.subject)))

  const thief = await app.person("thief4")
  await thief.patch("/api/profile", { email })
  const [invite] = (await thief.get("/api/trip-invites")).body.invites
  const tried = await thief.post("/api/trip-invites", { action: "accept", inviteId: invite.id })
  assert.equal(tried.body.preview, true)
  const claim = await thief.patch(path(group), {
    action: "claim",
    memberId: seatOf(group, "Friend").id,
  })
  assert.equal(claim.status, 400)
  assert.equal((await thief.get(path(group))).body.preview, true)
})

test("confirming the invited email opens the trip", async () => {
  const owner = await app.person("o5")
  const group = await openTrip(owner)
  const email = "real@example.com"
  await owner.patch(path(group), { action: "send-trip-invite", email })
  const real = await app.person("real5")
  assert.equal((await app.confirmEmail(real, email)).status, 200)
  const [invite] = (await real.get("/api/trip-invites")).body.invites
  const accepted = await real.post("/api/trip-invites", { action: "accept", inviteId: invite.id })
  assert.equal(accepted.status, 200)
  assert.equal(accepted.body.preview, false)
})

test("friends picked for a new trip are on it, and @username invites arrive", async () => {
  const owner = await app.person("o6")
  const friend = await app.person("f6", "Farah")
  const other = await app.person("x6")
  assert.equal((await owner.post("/api/contacts", { query: "@f6" })).status, 200)
  const group = await openTrip(owner, [{ name: "Farah", profileId: friend.id }, { name: "Open" }])
  assert.equal((await friend.get(`/api/groups?profileId=${friend.id}`)).body.groups.length, 1)

  const sent = await owner.patch(path(group), { action: "send-trip-invite", email: "@x6" })
  assert.equal(sent.status, 200, sent.body.error)
  const { invites } = (await other.get("/api/trip-invites")).body
  assert.equal(invites[0]?.tripName, "Goa")
})

test("a CSV import keeps everyone on the trip", async () => {
  const owner = await app.person("o7")
  const guest = await app.person("g7")
  const group = await openTrip(owner)
  await join(owner, guest, group, "Friend")
  await owner.patch(path(group), spendBody(group))
  const { exportTripCsv } = await import("../../src/lib/trip-csv")
  const current = (await owner.get(path(group))).body.group
  const answer = await owner.patch(path(group), {
    action: "import-trip-csv",
    csv: exportTripCsv(current),
  })
  assert.equal(answer.status, 200, answer.body.error)
  assert.equal((await guest.get(path(group))).status, 200)
  assert.equal((await guest.get(`/api/groups?profileId=${guest.id}`)).body.groups.length, 1)
})

test("removing someone closes the trip to them, and deleting removes it for all", async () => {
  const owner = await app.person("o8")
  const guest = await app.person("g8")
  const group = await openTrip(owner)
  await join(owner, guest, group, "Friend")
  await owner.patch(path(group), spendBody(group))
  assert.equal((await guest.call("DELETE", path(group))).status, 400)

  const memberId = seatOf(group, "Friend").id
  const removed = await owner.patch(path(group), { action: "remove-member", memberId })
  assert.equal(removed.status, 200, removed.body.error)
  assert.equal((await guest.get(path(group))).status, 403)

  assert.equal((await owner.call("DELETE", path(group))).status, 200)
  assert.equal((await owner.get(path(group))).status, 404)
})

test("spends logged at the same moment on different servers are all kept", async () => {
  const owner = await app.person("o9")
  const group = await openTrip(owner)
  const devices = [owner, owner.on(1), owner.on(2)]
  const answers = await Promise.all(
    Array.from({ length: 18 }, (_, i) =>
      devices[i % 3]!.patch(path(group), spendBody(group, { reason: `Spend ${i}` }))
    )
  )
  assert.deepEqual([...new Set(answers.map((item) => item.status))], [200])
  const { expenses } = (await owner.get(path(group))).body.group
  assert.equal(new Set(expenses.map((item) => item.reason)).size, 18)
})

test("sending one spend twice saves it once", async () => {
  const owner = await app.person("o10")
  const group = await openTrip(owner)
  const body = spendBody(group, { expenseId: "e_0123456789abcdef" })
  const answers = await Promise.all([
    owner.patch(path(group), body),
    owner.on(1).patch(path(group), body),
  ])
  assert.deepEqual(answers.map((item) => item.status), [200, 200])
  assert.equal((await owner.get(path(group))).body.group.expenses.length, 1)
})

test("a database fault is a retryable 500 that gives nothing away", async () => {
  const owner = await app.person("o11")
  const group = await openTrip(owner)
  await app.sql`ALTER TABLE expenses RENAME TO expenses_hidden`
  try {
    const { status, body } = await owner.patch(path(group), spendBody(group))
    assert.equal(status, 500)
    assert.equal(/expenses|relation/.test(body.error!), false)
  } finally {
    await app.sql`ALTER TABLE expenses_hidden RENAME TO expenses`
  }
  assert.equal((await owner.patch(path(group), spendBody(group))).status, 200)
})
