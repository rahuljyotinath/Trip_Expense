import { ApiError, errorText, isNetworkError } from "@/lib/api-error"
import { uid } from "@/lib/ids"

/** Changes waiting to reach the server. */
export const OUTBOX_KEY = "waybill.outbox"
/** Changes the server refused. They stay here until the person retries or discards them. */
export const REFUSED_KEY = "waybill.outbox.refused"

export type OutboxOp = {
  opId: string
  groupId: string
  /** Whose change this is. It is only ever sent while they are signed in. */
  actorId?: string
  body: Record<string, unknown>
  createdAt: string
  attempts?: number
}

export type RefusedOp = OutboxOp & { reason: string }

export type OutboxStorage = {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

/** Why a drain stopped with changes still waiting. */
export type PauseReason = "offline" | "server" | "signed-out"

export type DrainResult = {
  sent: number
  remaining: number
  refused: RefusedOp[]
  paused: PauseReason | null
}

export type DrainHooks = {
  actorId: string
  isOnline: () => boolean
  send: (op: OutboxOp) => Promise<unknown>
}

const MAX_ATTEMPTS = 8

function readList<T extends OutboxOp>(storage: OutboxStorage, key: string): T[] {
  try {
    const parsed = JSON.parse(storage.getItem(key) ?? "[]") as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter((item): item is T => {
      const row = item as Partial<OutboxOp> | null
      return Boolean(row?.opId && row.groupId && row.body && typeof row.body === "object")
    })
  } catch {
    return []
  }
}

export function memoryStorage(): OutboxStorage {
  const data = new Map<string, string>()
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value)
    },
  }
}

/** Gives new rows their id up front, so sending the same change twice saves it once. */
export function withClientPatchIds(
  body: Record<string, unknown>,
  mint: (prefix: string) => string = uid
): Record<string, unknown> {
  const next = { ...body }
  if (next.action === "add-expense" && !String(next.expenseId ?? "").trim()) {
    next.expenseId = mint("e")
  }
  if (next.action === "add-payment" && !String(next.paymentId ?? "").trim()) {
    next.paymentId = mint("pay")
  }
  return next
}

/**
 * wait: keep it and stop, the connection or server is down.
 * count: keep it and stop, but give up after a few tries.
 * signed-out: keep it until they sign in again.
 * refuse: the server will never accept it as it is.
 */
export function syncFailure(error: unknown): "wait" | "count" | "signed-out" | "refuse" {
  if (isNetworkError(error)) return "wait"
  if (!(error instanceof ApiError)) return "count"
  if (error.status === 401) return "signed-out"
  if ([408, 429, 502, 503, 504].includes(error.status)) return "wait"
  if (error.status === 409 || error.status >= 500) return "count"
  return "refuse"
}

export function createOutbox(storage: OutboxStorage) {
  const listeners = new Set<() => void>()

  const notify = () => listeners.forEach((listener) => listener())
  const list = () => readList<OutboxOp>(storage, OUTBOX_KEY)
  const refused = () => readList<RefusedOp>(storage, REFUSED_KEY)

  // Each write re-reads first: a new change can be queued while an older one is being sent.
  function update(change: (ops: OutboxOp[]) => OutboxOp[]) {
    storage.setItem(OUTBOX_KEY, JSON.stringify(change(list())))
  }
  function updateRefused(change: (ops: RefusedOp[]) => RefusedOp[]) {
    storage.setItem(REFUSED_KEY, JSON.stringify(change(refused())))
  }
  const belongsTo = (actorId: string) => (op: OutboxOp) => !op.actorId || op.actorId === actorId

  return {
    list,
    refused,
    pendingFor(actorId: string, groupId?: string) {
      return list().filter(
        (op) => belongsTo(actorId)(op) && (!groupId || op.groupId === groupId)
      )
    },
    refusedFor(actorId: string, groupId?: string) {
      return refused().filter(
        (op) => belongsTo(actorId)(op) && (!groupId || op.groupId === groupId)
      )
    },
    enqueue(op: OutboxOp) {
      update((ops) => (ops.some((item) => item.opId === op.opId) ? ops : [...ops, op]))
      notify()
    },
    /** Puts a refused change back in the queue. */
    retry(opId: string) {
      const op = refused().find((item) => item.opId === opId)
      if (!op) return
      const { opId: id, groupId, actorId, body, createdAt } = op
      update((ops) => [...ops, { opId: id, groupId, actorId, body, createdAt }])
      updateRefused((ops) => ops.filter((item) => item.opId !== opId))
      notify()
    },
    discard(opId: string) {
      updateRefused((ops) => ops.filter((item) => item.opId !== opId))
      notify()
    },
    /** Forgets everything one person has waiting, for when their account is deleted. */
    clearFor(actorId: string) {
      update((ops) => ops.filter((op) => !belongsTo(actorId)(op)))
      updateRefused((ops) => ops.filter((op) => !belongsTo(actorId)(op)))
      notify()
    },
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    async drain(hooks: DrainHooks): Promise<DrainResult> {
      const mine = () => list().filter(belongsTo(hooks.actorId))
      const result: DrainResult = { sent: 0, remaining: 0, refused: [], paused: null }
      const stop = (paused: PauseReason | null) => {
        notify()
        return { ...result, remaining: mine().length, paused }
      }
      if (!hooks.isOnline()) return stop("offline")

      while (true) {
        const op = mine()[0]
        if (!op) return stop(null)
        try {
          await hooks.send(op)
          update((ops) => ops.filter((item) => item.opId !== op.opId))
          result.sent += 1
        } catch (error) {
          const failure = syncFailure(error)
          if (failure === "signed-out") return stop("signed-out")
          if (failure === "wait") return stop(isNetworkError(error) ? "offline" : "server")
          const attempts = (op.attempts ?? 0) + 1
          if (failure === "count" && attempts < MAX_ATTEMPTS) {
            update((ops) =>
              ops.map((item) => (item.opId === op.opId ? { ...item, attempts } : item))
            )
            return stop("server")
          }
          const row: RefusedOp = { ...op, attempts, reason: errorText(error) }
          updateRefused((ops) => [...ops, row])
          update((ops) => ops.filter((item) => item.opId !== op.opId))
          result.refused.push(row)
        }
      }
    },
  }
}

export type Outbox = ReturnType<typeof createOutbox>

let singleton: Outbox | null = null

export function browserOutbox(): Outbox {
  singleton ??= createOutbox(
    typeof window !== "undefined" ? window.localStorage : memoryStorage()
  )
  return singleton
}
