import assert from "node:assert/strict"
import test from "node:test"
import {
  addExpense,
  addPayment,
  approveJoinRequest,
  canSetCover,
  claimMember,
  createGroup,
  createProfile,
  deleteAccount,
  deleteGroup,
  importTripCsv,
  leaveTrip,
  rejectJoinRequest,
  removeMember,
  requestJoin,
  setMemberCover,
  updatePayment,
} from "./operations"
import { settlementBalances } from "./settle"
import { groupForViewer, tripPreview } from "./trip-access"
import { exportTripCsv } from "./trip-csv"
import { emptyStore, type Group, type Store } from "./types"

/** Asha opened the trip, Bala is seated, Chitra is a name nobody claimed. */
function trip() {
  const a = createProfile(emptyStore(), "Asha")
  const b = createProfile(a.store, "Bala")
  const made = createGroup(b.store, {
    name: "Goa",
    memberNames: ["Asha", "Bala", "Chitra"],
    createdByProfileId: a.profile.id,
  })
  const seat = (name: string, group: Group = made.group) =>
    group.members.find((item) => item.name === name)!
  let store = made.store
  for (const [name, profileId] of [
    ["Asha", a.profile.id],
    ["Bala", b.profile.id],
  ] as const) {
    if (seat(name).profileId) continue
    store = claimMember(store, { groupId: made.group.id, memberId: seat(name).id, profileId }).store
  }
  const group = store.groups[0]!
  return { store, group, groupId: group.id, asha: a.profile, bala: b.profile, seat }
}

function spend(store: Store, groupId: string, by: string, input: Partial<Parameters<typeof addExpense>[1]>) {
  return addExpense(store, {
    groupId,
    date: "2026-03-02",
    amount: 300,
    reason: "Dinner",
    paidByMemberId: "",
    participantIds: [],
    createdByProfileId: by,
    ...input,
  })
}

test("exact amounts settle to the paisa, and have to add up", () => {
  const { store, groupId, asha, seat } = trip()
  const people = [seat("Asha").id, seat("Bala").id]
  const input = {
    amount: 100,
    paidByMemberId: people[0]!,
    participantIds: people,
    split: "exact" as const,
  }
  const { group } = spend(store, groupId, asha.id, {
    ...input,
    shares: { [people[0]!]: 33.33, [people[1]!]: 66.67 },
  })
  assert.equal(settlementBalances(group)[people[1]!], -66.67)
  assert.throws(() =>
    spend(store, groupId, asha.id, { ...input, shares: { [people[0]!]: 10, [people[1]!]: 20 } })
  )
})

test("someone who leaves loses access, and what they owe stays", () => {
  const { store, groupId, asha, bala, seat } = trip()
  const spent = spend(store, groupId, asha.id, {
    paidByMemberId: seat("Asha").id,
    participantIds: [seat("Asha").id, seat("Bala").id],
  })
  assert.throws(() => leaveTrip(spent.store, { groupId, profileId: asha.id }), /opened this trip/)
  const { group } = leaveTrip(spent.store, { groupId, profileId: bala.id })
  assert.equal(seat("Bala", group).profileId, null)
  assert.equal(settlementBalances(group)[seat("Bala").id], -150)
})

test("only admins remove people, and names on spends stay", () => {
  const { store, groupId, asha, bala, seat } = trip()
  const chitra = seat("Chitra").id
  assert.throws(() => removeMember(store, { groupId, profileId: bala.id, memberId: chitra }))
  assert.equal(
    removeMember(store, { groupId, profileId: asha.id, memberId: chitra }).group.members.length,
    2
  )
  const spent = spend(store, groupId, asha.id, {
    paidByMemberId: seat("Asha").id,
    participantIds: [seat("Asha").id, chitra],
  })
  assert.throws(
    () => removeMember(spent.store, { groupId, profileId: asha.id, memberId: chitra }),
    /1 entry/
  )
})

test("only the person who opened a trip can delete it", () => {
  const { store, groupId, asha, bala } = trip()
  assert.throws(() => deleteGroup(store, { groupId, profileId: bala.id }))
  assert.equal(deleteGroup(store, { groupId, profileId: asha.id }).store.groups.length, 0)
})

test("deleting an account wipes the person and hands their trip on", () => {
  const { store, asha, bala } = trip()
  const next = deleteAccount(store, asha.id).store
  const gone = next.profiles.find((item) => item.id === asha.id)!
  assert.equal(gone.email, null)
  assert.equal(gone.passwordHash, "")
  assert.equal(next.groups[0]!.createdByProfileId, bala.id)
  assert.equal(deleteAccount(next, bala.id).store.groups.length, 0)
})

test("nobody can make someone else pay without their say", () => {
  const { store, group, groupId, asha, bala, seat } = trip()
  const [ashaSeat, balaSeat, chitra] = ["Asha", "Bala", "Chitra"].map((name) => seat(name).id)
  assert.equal(canSetCover(group, asha.id, chitra!, balaSeat!), false)
  assert.throws(() =>
    setMemberCover(store, {
      groupId,
      profileId: asha.id,
      memberId: chitra!,
      coveredByMemberId: balaSeat!,
    })
  )
  const { group: covered } = setMemberCover(store, {
    groupId,
    profileId: bala.id,
    memberId: ashaSeat!,
    coveredByMemberId: balaSeat!,
  })
  assert.equal(seat("Asha", covered).coveredByMemberId, balaSeat)
})

test("a payment is edited in place", () => {
  const { store, groupId, bala, seat } = trip()
  const base = {
    groupId,
    date: "2026-03-02",
    fromMemberId: seat("Bala").id,
    toMemberId: seat("Asha").id,
  }
  const paid = addPayment(store, { ...base, amount: 100, createdByProfileId: bala.id })
  const paymentId = paid.group.payments[0]!.id
  const { group } = updatePayment(paid.store, {
    ...base,
    paymentId,
    profileId: bala.id,
    amount: 120,
  })
  assert.deepEqual(
    group.payments.map((item) => [item.id, item.amount, item.voidedAt]),
    [[paymentId, 120, null]]
  )
})

test("someone who was declined can ask again", () => {
  const { store, group, groupId, asha } = trip()
  const d = createProfile(store, "Dev")
  const ask = (from: Store) =>
    requestJoin(from, { groupId, profileId: d.profile.id, code: group.code })
  const first = ask(d.store)
  const declined = rejectJoinRequest(first.store, {
    groupId,
    profileId: asha.id,
    requestId: first.joinRequest.id,
  })
  const second = ask(declined.store)
  assert.equal(second.joinRequest.status, "pending")
  const approved = approveJoinRequest(second.store, {
    groupId,
    profileId: asha.id,
    requestId: second.joinRequest.id,
  })
  assert.deepEqual(
    approved.store.joinRequests?.map((item) => item.status),
    ["approved"]
  )
})

test("solo spends are only sent to the person who made them", () => {
  const { store, groupId, asha, bala, seat } = trip()
  const { group } = spend(store, groupId, asha.id, {
    paidByMemberId: seat("Asha").id,
    participantIds: [seat("Asha").id],
  })
  assert.equal(groupForViewer(group, asha.id).expenses.length, 1)
  assert.equal(groupForViewer(group, bala.id).expenses.length, 0)
  assert.deepEqual(tripPreview(group).members, [])
})

test("a CSV round trip keeps seats and uneven splits", () => {
  const { store, group, groupId, asha, bala, seat } = trip()
  const people = [seat("Asha").id, seat("Bala").id]
  const spent = spend(store, groupId, asha.id, {
    amount: 100,
    paidByMemberId: people[0]!,
    participantIds: people,
    split: "percent",
    shares: { [people[0]!]: 25, [people[1]!]: 75 },
  })
  const { group: back } = importTripCsv(spent.store, {
    groupId,
    profileId: asha.id,
    csv: exportTripCsv(spent.group),
  })
  assert.equal(back.code, group.code)
  assert.equal(seat("Asha", back).profileId, asha.id)
  assert.equal(seat("Bala", back).profileId, bala.id)
  assert.equal(settlementBalances(back)[seat("Bala", back).id], -75)
})
