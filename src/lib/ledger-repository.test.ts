import assert from "node:assert/strict"
import test from "node:test"
import { profileIdsForTrips } from "./ledger-repository"
import { normalizeGroup } from "./types"

test("profileIdsForTrips includes the actor, the creator and everyone seated", () => {
  const group = normalizeGroup({
    id: "t1",
    name: "Trip",
    code: "ABCD",
    currency: "INR",
    startDate: null,
    endDate: null,
    createdByProfileId: "p_creator",
    createdAt: "2026-01-01",
    members: [
      { id: "m1", name: "Alex", profileId: "p_seated", coveredByMemberId: null },
    ],
    expenses: [],
    payments: [],
  })
  const ids = profileIdsForTrips([group], [], [], ["p_viewer"])
  assert.ok(ids.includes("p_viewer"))
  assert.ok(ids.includes("p_creator"))
  assert.ok(ids.includes("p_seated"))
})

test("profileIdsForTrips without a trip still includes the actor", () => {
  const ids = profileIdsForTrips([], [], [], ["p_session"])
  assert.deepEqual(ids, ["p_session"])
})
