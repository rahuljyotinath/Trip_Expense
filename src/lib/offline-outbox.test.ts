import assert from "node:assert/strict"
import test from "node:test"
import { ApiError, NetworkError } from "./api-error"
import {
  createOutbox,
  memoryStorage,
  syncFailure,
  withClientPatchIds,
  type OutboxOp,
} from "./offline-outbox"

function op(opId: string, partial: Partial<OutboxOp> = {}): OutboxOp {
  return {
    opId,
    groupId: "g1",
    actorId: "p1",
    body: { action: "add-expense" },
    createdAt: "2026-01-02T12:00:00.000Z",
    ...partial,
  }
}

function boxWith(...ops: OutboxOp[]) {
  const box = createOutbox(memoryStorage())
  ops.forEach((item) => box.enqueue(item))
  return box
}

const ids = (ops: OutboxOp[]) => ops.map((item) => item.opId)
const online = { actorId: "p1", isOnline: () => true }

test("changes are sent in order, once each", async () => {
  const box = boxWith(op("a"), op("b"), op("a"))
  const sent: string[] = []
  const result = await box.drain({ ...online, send: async (item) => sent.push(item.opId) })
  assert.deepEqual(sent, ["a", "b"])
  assert.deepEqual(result, { sent: 2, remaining: 0, refused: [], paused: null })
})

test("nothing is sent while offline", async () => {
  const box = boxWith(op("a"))
  const result = await box.drain({
    actorId: "p1",
    isOnline: () => false,
    send: async () => assert.fail("should not send"),
  })
  assert.equal(result.paused, "offline")
  assert.deepEqual(ids(box.list()), ["a"])
})

test("an expired session, an outage and a clash all keep the change", async () => {
  for (const [error, paused] of [
    [new ApiError("Sign in again.", 401), "signed-out"],
    [new ApiError("Down", 503), "server"],
    [new ApiError("Oops", 500), "server"],
    [new ApiError("Clash", 409), "server"],
    [new NetworkError(), "offline"],
  ] as const) {
    const box = boxWith(op("a"), op("b"))
    const result = await box.drain({
      ...online,
      send: async () => {
        throw error
      },
    })
    assert.equal(result.paused, paused)
    assert.deepEqual(ids(box.list()), ["a", "b"])
    assert.equal(box.refused().length, 0)
  }
})

test("a refused change is set aside with its reason, and the rest still go", async () => {
  const box = boxWith(op("bad"), op("ok"))
  const result = await box.drain({
    ...online,
    send: async (item) => {
      if (item.opId === "bad") throw new ApiError("That person is not on this trip.", 400)
    },
  })
  assert.equal(result.sent, 1)
  assert.equal(box.list().length, 0)
  assert.equal(box.refusedFor("p1", "g1")[0]?.reason, "That person is not on this trip.")

  box.retry("bad")
  assert.deepEqual(ids(box.list()), ["bad"])
  assert.equal(box.refused().length, 0)
})

test("a server error that never clears stops blocking the queue", async () => {
  const box = boxWith(op("a"))
  const send = async () => {
    throw new ApiError("Oops", 500)
  }
  for (let i = 0; i < 8; i += 1) await box.drain({ ...online, send })
  assert.equal(box.list().length, 0)
  assert.deepEqual(ids(box.refused()), ["a"])
})

test("a change queued while another is being sent is not lost", async () => {
  const box = boxWith(op("a"))
  const sent: string[] = []
  await box.drain({
    ...online,
    send: async (item) => {
      if (item.opId === "a") box.enqueue(op("late"))
      sent.push(item.opId)
    },
  })
  assert.deepEqual(sent, ["a", "late"])
})

test("one person's changes are never sent as someone else", async () => {
  const box = boxWith(op("mine"), op("theirs", { actorId: "p2" }))
  const sent: string[] = []
  await box.drain({ ...online, send: async (item) => sent.push(item.opId) })
  assert.deepEqual(sent, ["mine"])
  assert.deepEqual(ids(box.pendingFor("p2")), ["theirs"])
})

test("new rows get their id once", () => {
  let n = 0
  const mint = (prefix: string) => `${prefix}_${n++}`
  const first = withClientPatchIds({ action: "add-expense" }, mint)
  assert.equal(first.expenseId, "e_0")
  assert.equal(withClientPatchIds(first, mint).expenseId, "e_0")
  assert.equal(withClientPatchIds({ action: "add-payment" }, mint).paymentId, "pay_1")
})

test("only a clear no from the server counts as refused", () => {
  assert.equal(syncFailure(new ApiError("No", 400)), "refuse")
  assert.equal(syncFailure(new ApiError("Gone", 404)), "refuse")
  assert.equal(syncFailure(new ApiError("Slow down", 429)), "wait")
  assert.equal(syncFailure(new TypeError("Failed to fetch")), "wait")
})
