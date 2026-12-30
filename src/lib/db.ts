import { promises as fs } from "node:fs"
import path from "node:path"
import postgres from "postgres"
import { normalizeUsername } from "./auth-ops"
import {
  loadContacts,
  loadGroups,
  loadInvite,
  loadJoinRequests,
  loadPendingInvitesFor,
  loadProfileByUsername,
  loadProfiles,
  loadProfilesByEmail,
  loadScope,
  loadTripIdByCode,
  loadTripIdsForProfile,
  loadTripInvites,
  persistDiff,
  type MutationScope,
  type Sql,
} from "./ledger-repository"
import { cloudflare } from "./cloudflare"
import { hyperdriveOptions, postgresJsOptions } from "./postgres-connect"
import { postgresConfig, storageMode } from "./storage-mode"
import { storesEqual } from "./store-compare"
import { normalizeInviteEmail, normalizeInvitePhone, profileMatchesInvite } from "./trip-invites"
import {
  emptyStore,
  normalizeStore,
  type Group,
  type JoinRequest,
  type Profile,
  type Store,
  type TripInvite,
} from "./types"

export { storageMode } from "./storage-mode"
export type { MutationScope } from "./ledger-repository"

const LOCAL_PATH = path.join(process.cwd(), "data", "store.json")

let postgresClient: Sql | null = null
const requestClients = new WeakMap<object, Sql>()

/** A Worker may not reuse a connection from another request. Hyperdrive keeps the real ones open. */
function requestSql(ctx: object, url: string): Sql {
  const known = requestClients.get(ctx)
  if (known) return known
  const client = postgres(url, hyperdriveOptions)
  requestClients.set(ctx, client)
  return client
}

export function getSql(): Sql {
  const worker = cloudflare()
  if (worker?.env.HYPERDRIVE) return requestSql(worker.ctx, worker.env.HYPERDRIVE.connectionString)
  const url = postgresConfig()
  if (!url) throw new Error("Postgres is not configured.")
  postgresClient ??= postgres(url, postgresJsOptions(url))
  return postgresClient
}

export async function closeSql() {
  const client = postgresClient
  postgresClient = null
  await client?.end({ timeout: 5 })
}

export async function probePostgres(): Promise<{ connected: boolean }> {
  try {
    await getSql()`SELECT session_epoch FROM profiles LIMIT 1`
    return { connected: true }
  } catch (error) {
    console.error("[db] health check failed", error)
    return { connected: false }
  }
}

/* Local development keeps everything in one JSON file. */

async function readLocal(): Promise<Store> {
  try {
    return normalizeStore(JSON.parse(await fs.readFile(LOCAL_PATH, "utf8")) as Store)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return normalizeStore(emptyStore())
    throw error
  }
}

async function writeLocal(store: Store) {
  await fs.mkdir(path.dirname(LOCAL_PATH), { recursive: true })
  await fs.writeFile(LOCAL_PATH, `${JSON.stringify(store, null, 2)}\n`, "utf8")
}

let localQueue: Promise<unknown> = Promise.resolve()

function onPostgres() {
  return storageMode() === "postgres"
}

export async function readProfileById(id: string): Promise<Profile | null> {
  if (onPostgres()) return (await loadProfiles(getSql(), [id]))[0] ?? null
  return (await readLocal()).profiles.find((item) => item.id === id) ?? null
}

export async function readProfilesByIds(ids: string[]): Promise<Profile[]> {
  if (onPostgres()) return loadProfiles(getSql(), ids)
  const wanted = new Set(ids)
  return (await readLocal()).profiles.filter((item) => wanted.has(item.id))
}

export async function readProfileByUsername(raw: string): Promise<Profile | null> {
  const username = normalizeUsername(raw)
  if (!username) return null
  if (onPostgres()) return loadProfileByUsername(getSql(), username)
  return (
    (await readLocal()).profiles.find((item) => normalizeUsername(item.username) === username) ??
    null
  )
}

/** Every account that typed this email, the verified one first. */
export async function readProfilesByEmail(raw: string): Promise<Profile[]> {
  const email = normalizeInviteEmail(raw)
  if (!email) return []
  if (onPostgres()) return loadProfilesByEmail(getSql(), email)
  return (await readLocal()).profiles
    .filter((item) => normalizeInviteEmail(item.email) === email)
    .sort((a, b) => Number(Boolean(b.emailVerifiedAt)) - Number(Boolean(a.emailVerifiedAt)))
}

/** Finds a person by @username or by an email they have verified. */
export async function readProfileForSearch(raw: string): Promise<Profile | null> {
  const query = raw.trim()
  if (!query) return null
  if (query.includes("@") && !query.startsWith("@")) {
    return (await readProfilesByEmail(query)).find((item) => item.emailVerifiedAt) ?? null
  }
  return readProfileByUsername(query.replace(/^@/, ""))
}

export async function readGroupById(id: string): Promise<Group | null> {
  if (onPostgres()) return (await loadGroups(getSql(), [id]))[0] ?? null
  return (await readLocal()).groups.find((item) => item.id === id) ?? null
}

export async function readGroupByCode(raw: string): Promise<Group | null> {
  const code = raw.replace(/\s+/g, "").toUpperCase()
  if (!code) return null
  if (onPostgres()) {
    const id = await loadTripIdByCode(getSql(), code)
    return id ? readGroupById(id) : null
  }
  return (await readLocal()).groups.find((item) => item.code === code) ?? null
}

/** Trips where this person has a seat, or that they created. */
export async function readGroupsForProfile(profileId: string): Promise<Group[]> {
  if (onPostgres()) {
    const sql = getSql()
    return loadGroups(sql, await loadTripIdsForProfile(sql, profileId))
  }
  return (await readLocal()).groups.filter(
    (group) =>
      group.createdByProfileId === profileId ||
      group.members.some((member) => member.profileId === profileId)
  )
}

export async function readTripMeta(
  tripId: string
): Promise<{ joinRequests: JoinRequest[]; tripInvites: TripInvite[] }> {
  if (onPostgres()) {
    const sql = getSql()
    const [joinRequests, tripInvites] = await Promise.all([
      loadJoinRequests(sql, [tripId]),
      loadTripInvites(sql, [tripId]),
    ])
    return { joinRequests, tripInvites }
  }
  const store = await readLocal()
  return {
    joinRequests: (store.joinRequests ?? []).filter((item) => item.groupId === tripId),
    tripInvites: (store.tripInvites ?? []).filter((item) => item.groupId === tripId),
  }
}

export async function readInvite(inviteId: string): Promise<TripInvite | null> {
  if (onPostgres()) return loadInvite(getSql(), inviteId)
  return ((await readLocal()).tripInvites ?? []).find((item) => item.id === inviteId) ?? null
}

export async function readPendingInvites(profile: Profile) {
  if (onPostgres()) {
    return loadPendingInvitesFor(getSql(), {
      profileId: profile.id,
      email: normalizeInviteEmail(profile.email),
      phone: normalizeInvitePhone(profile.phone),
    })
  }
  const store = await readLocal()
  return (store.tripInvites ?? [])
    .filter((item) => item.status === "pending" && profileMatchesInvite(profile, item))
    .map((item) => ({
      ...item,
      tripName: store.groups.find((group) => group.id === item.groupId)?.name ?? "Trip",
    }))
}

/** One person's saved friends, with the profiles they point to. */
export async function readContactStore(ownerId: string): Promise<Store> {
  if (!onPostgres()) return readLocal()
  const sql = getSql()
  const contacts = await loadContacts(sql, [ownerId])
  const profiles = await loadProfiles(sql, [ownerId, ...contacts.map((item) => item.targetProfileId)])
  return normalizeStore({ profiles, groups: [], contacts })
}

function nextStore(result: unknown, before: Store): Store {
  return result && typeof result === "object" && "store" in result
    ? (result as { store: Store }).store
    : before
}

/** Safe to run again: a deadlock, a serialization failure, or a join code already in use. */
function isRepeatable(error: unknown) {
  const { code, constraint_name } = error as { code?: string; constraint_name?: string }
  return (
    code === "40P01" ||
    code === "40001" ||
    (code === "23505" && constraint_name === "trips_code_idx")
  )
}

/**
 * Runs one change against the rows named in `scope` and saves what differs. Trips are
 * locked for the whole transaction, so changes to one trip queue up and never conflict.
 */
export async function updateStore<T>(
  scope: MutationScope,
  mutator: (store: Store) => T
): Promise<T> {
  if (!onPostgres()) {
    const run = localQueue.then(async () => {
      const before = await readLocal()
      const result = mutator(before)
      const next = nextStore(result, before)
      if (!storesEqual(next, before)) await writeLocal(next)
      return result
    })
    localQueue = run.catch(() => undefined)
    return run
  }
  for (let attempt = 1; ; attempt += 1) {
    try {
      let result: T | undefined
      await getSql().begin(async (raw) => {
        const tx = raw as unknown as Sql
        const before = await loadScope(tx, scope)
        result = mutator(before)
        const next = nextStore(result, before)
        if (next !== before) await persistDiff(tx, before, next)
      })
      return result as T
    } catch (error) {
      if (attempt >= 4 || !isRepeatable(error)) throw error
    }
  }
}
