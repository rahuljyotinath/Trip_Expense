import { ApiError, errorText, isNetworkError, isServerTrouble, NetworkError } from "@/lib/api-error"
import { groupChange } from "@/lib/group-changes"
import { nowIso, uid } from "@/lib/ids"
import {
  browserOutbox,
  withClientPatchIds,
  type DrainResult,
  type PauseReason,
  type RefusedOp,
} from "@/lib/offline-outbox"
import {
  ensureProfileForPatch,
  preparePatchStore,
  storeWithTrip,
  upsertProfileInStore,
} from "@/lib/store-session"
import {
  emptyStore,
  normalizeStore,
  type Group,
  type JoinRequest,
  type LinkedTripProfile,
  type PublicProfile,
  type PublicProfileView,
  type StorageMode,
  type Store,
  type TripInvite,
} from "@/lib/types"

const PROFILE_KEY = "waybill.profile"
const LOCAL_STORE_KEY = "waybill.store"
/** Whose trips are cached on this device. */
const OWNER_KEY = "waybill.owner"

const REQUEST_TIMEOUT_MS = 25_000

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  try {
    const response = await fetch(url, {
      credentials: "include",
      ...init,
      signal: controller.signal,
      headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
    })
    const data = (await response.json().catch(() => null)) as
      | (T & { error?: string; code?: string })
      | null
    if (!response.ok) {
      throw new ApiError(
        data?.error || "Tripzy is having trouble right now. Please try again.",
        response.status,
        data?.code
      )
    }
    // A captive portal or proxy can answer 200 with a web page.
    if (!data) throw new NetworkError()
    return data
  } catch (error) {
    if (error instanceof ApiError || error instanceof NetworkError) throw error
    throw new NetworkError()
  } finally {
    clearTimeout(timeout)
  }
}

function send<T>(method: "POST" | "PATCH" | "DELETE", url: string, body: unknown = {}) {
  return request<T>(url, { method, body: JSON.stringify(body) })
}

// ---- What this device remembers

function readLocalStore(): Store {
  if (typeof window === "undefined") return emptyStore()
  try {
    const parsed = JSON.parse(window.localStorage.getItem(LOCAL_STORE_KEY) ?? "{}") as Partial<Store>
    return normalizeStore({
      profiles: Array.isArray(parsed.profiles) ? parsed.profiles : [],
      groups: Array.isArray(parsed.groups) ? parsed.groups : [],
    })
  } catch {
    return emptyStore()
  }
}

function writeLocalStore(store: Store) {
  if (typeof window === "undefined") return
  try {
    window.localStorage.setItem(LOCAL_STORE_KEY, JSON.stringify(store))
  } catch {
    /* quota / private mode */
  }
}

const memoryGroupById = new Map<string, Group>()

function forgetTrips() {
  memoryGroupById.clear()
  writeLocalStore(emptyStore())
}

export function cachedGroupById(id: string): Group | null {
  if (typeof window === "undefined" || !id.trim()) return null
  return (
    memoryGroupById.get(id) ?? readLocalStore().groups.find((item) => item.id === id) ?? null
  )
}

export function persistGroupSnapshot(group: Group) {
  if (typeof window === "undefined") return
  memoryGroupById.set(group.id, group)
  writeLocalStore(storeWithTrip(readLocalStore(), group))
}

function dropGroupSnapshot(id: string) {
  memoryGroupById.delete(id)
  const store = readLocalStore()
  writeLocalStore({ ...store, groups: store.groups.filter((item) => item.id !== id) })
}

export function loadSavedProfile(): PublicProfile | null {
  if (typeof window === "undefined") return null
  try {
    const raw = window.localStorage.getItem(PROFILE_KEY)
    return raw ? (JSON.parse(raw) as PublicProfile) : null
  } catch {
    return null
  }
}

function saveProfile(profile: PublicProfile) {
  try {
    if (window.localStorage.getItem(OWNER_KEY) !== profile.id) forgetTrips()
    window.localStorage.setItem(OWNER_KEY, profile.id)
    window.localStorage.setItem(PROFILE_KEY, JSON.stringify(profile))
  } catch {
    /* quota / private mode */
  }
  writeLocalStore(upsertProfileInStore(readLocalStore(), profile))
}

function clearSavedProfile() {
  window.localStorage.removeItem(PROFILE_KEY)
}

// ---- Account

/** The signed-in person. When the server is out of reach, whoever was last signed in here. */
export async function fetchSessionProfile() {
  try {
    const { profile } = await request<{ profile: PublicProfile | null }>("/api/auth/session")
    if (profile) saveProfile(profile)
    else clearSavedProfile()
    return profile
  } catch (error) {
    if (isServerTrouble(error)) return loadSavedProfile()
    throw error
  }
}

async function signInWith(path: string, body: unknown) {
  const { profile } = await send<{ profile: PublicProfile }>("POST", path, body)
  saveProfile(profile)
  setPause(null)
  void drainGroupOutbox()
  return profile
}

export function signUpUser(input: { username: string; password: string; name?: string }) {
  return signInWith("/api/auth/signup", input)
}

export function logInUser(input: { username: string; password: string }) {
  return signInWith("/api/auth/login", input)
}

export function resetPassword(input: { token: string; password: string }) {
  return signInWith("/api/auth/reset-password", input)
}

export function changePassword(input: { currentPassword: string; newPassword: string }) {
  return signInWith("/api/auth/change-password", input)
}

export async function requestPasswordReset(identifier: string) {
  await send("POST", "/api/auth/forgot-password", { identifier })
}

export async function sendEmailVerification() {
  await send("POST", "/api/auth/verify-email")
}

export async function confirmEmail(token: string) {
  await send("POST", "/api/auth/verify-email", { token })
}

export async function updateProfileUser(input: {
  name?: string
  email?: string | null
  phone?: string | null
  upiId?: string | null
}) {
  const body = Object.fromEntries(
    Object.entries(input).map(([key, value]) => [key, value ?? ""])
  )
  const { profile } = await send<{ profile: PublicProfile }>("PATCH", "/api/profile", body)
  saveProfile(profile)
  return profile
}

export async function deleteAccount(password: string) {
  const id = loadSavedProfile()?.id
  await send("DELETE", "/api/profile", { password })
  if (id) browserOutbox().clearFor(id)
  clearSavedProfile()
  forgetTrips()
}

/**
 * Signs out. Returns false when the person chose to stay because changes are still waiting.
 * Waiting changes are kept, and sent the next time the same person signs in here.
 */
export async function logoutUser() {
  await drainGroupOutbox()
  const waiting = outboxStatus().pending
  if (
    waiting > 0 &&
    !window.confirm(
      `${waiting} ${waiting === 1 ? "change has" : "changes have"} not been saved to Tripzy yet. ` +
        "If you sign out, they stay on this device and are sent when you sign in here again. Sign out?"
    )
  ) {
    return false
  }
  await send("POST", "/api/auth/logout")
  clearSavedProfile()
  forgetTrips()
  return true
}

// ---- Health

export type Health = {
  mode: StorageMode
  connected: boolean
  warning: string | null
  sessionReady?: boolean
  mailReady?: boolean
}

const HEALTH_CACHE_MS = 5 * 60_000
let healthCache: { health: Health; at: number } | null = null

/** What the server says about itself, or null when it cannot be reached. */
export async function loadHealth(): Promise<Health | null> {
  if (healthCache && Date.now() - healthCache.at < HEALTH_CACHE_MS) return healthCache.health
  try {
    const health = await request<Health>("/api/health")
    if (health.connected) healthCache = { health, at: Date.now() }
    return health
  } catch {
    return null
  }
}

// ---- People

export async function fetchPublicProfileByUsername(username: string) {
  const data = await request<{ profile: PublicProfileView }>(
    `/api/profiles/view?username=${encodeURIComponent(username)}`
  )
  return data.profile
}

export async function previewProfileForContactQuery(query: string) {
  const q = query.trim()
  if (!q) return null
  const data = await request<{ profile: PublicProfileView | null }>(
    `/api/profiles/preview?q=${encodeURIComponent(q)}`
  )
  return data.profile
}

export type Friend = {
  id: string
  name: string
  username: string
  contactId: string
  source: "search" | "friend" | "trip" | "invite"
  createdAt: string
}

type FriendsAnswer = { contacts: Friend[] }

export async function fetchFriends() {
  return (await request<FriendsAnswer>("/api/contacts")).contacts
}

export async function addFriend(input: { query?: string; targetProfileId?: string }) {
  return (await send<FriendsAnswer>("POST", "/api/contacts", input)).contacts
}

export async function removeFriend(targetProfileId: string) {
  return (await send<FriendsAnswer>("POST", "/api/contacts", { action: "remove", targetProfileId }))
    .contacts
}

// ---- Trips

/** My trips. Falls back to the copies on this device when the server is out of reach. */
export async function fetchMyGroups(profileId: string) {
  try {
    const { groups } = await request<{ groups: Group[] }>(
      `/api/groups?profileId=${encodeURIComponent(profileId)}`
    )
    const merged = groups.map(applyPendingOutbox)
    memoryGroupById.clear()
    merged.forEach((group) => memoryGroupById.set(group.id, group))
    writeLocalStore({ ...readLocalStore(), groups: merged })
    return { groups: merged, fromCache: false }
  } catch (error) {
    if (!isServerTrouble(error)) throw error
    return { groups: readLocalStore().groups, fromCache: true }
  }
}

export type GroupCodeLookup = {
  group: Group
  preview?: boolean
  joinRequest: JoinRequest | null
}

export function fetchGroupByCode(code: string) {
  return request<GroupCodeLookup>(`/api/groups?code=${encodeURIComponent(code)}`)
}

export type PendingTripInvite = {
  id: string
  groupId: string
  invitedEmail: string | null
  invitedPhone: string | null
  status: string
  tripName: string
}

export async function fetchPendingTripInvites() {
  return (await request<{ invites: PendingTripInvite[] }>("/api/trip-invites")).invites
}

export async function respondTripInvite(action: "accept" | "decline", inviteId: string) {
  return send<{ group: Group | null; preview?: boolean; joinRequest: JoinRequest | null }>(
    "POST",
    "/api/trip-invites",
    { action, inviteId }
  )
}

export type PendingJoinRequestRow = JoinRequest & {
  profileName?: string
  profileUsername?: string | null
}
export type PendingInviteRow = TripInvite & { invitedName?: string | null }

export type GroupFetchDetail = {
  group: Group
  /** True when this person has not been let in, so `group` is only a name and dates. */
  preview: boolean
  joinRequest: JoinRequest | null
  pendingJoinRequests: PendingJoinRequestRow[]
  pendingTripInvites: PendingInviteRow[]
  linkedProfiles: LinkedTripProfile[]
  viewerTripInvite: TripInvite | null
}

export async function fetchGroupDetail(
  id: string,
  options?: { joinCode?: string | null }
): Promise<GroupFetchDetail> {
  const joinCode = options?.joinCode?.trim().toUpperCase()
  const query = joinCode ? `?join=${encodeURIComponent(joinCode)}` : ""
  try {
    const data = await request<Partial<GroupFetchDetail> & { group: Group }>(
      `/api/groups/${encodeURIComponent(id)}${query}`
    )
    const group = data.preview ? data.group : applyPendingOutbox(data.group)
    if (data.preview) dropGroupSnapshot(id)
    else persistGroupSnapshot(group)
    return {
      group,
      preview: data.preview ?? false,
      joinRequest: data.joinRequest ?? null,
      pendingJoinRequests: data.pendingJoinRequests ?? [],
      pendingTripInvites: data.pendingTripInvites ?? [],
      linkedProfiles: data.linkedProfiles ?? [],
      viewerTripInvite: data.viewerTripInvite ?? null,
    }
  } catch (error) {
    if (error instanceof ApiError && [403, 404].includes(error.status)) dropGroupSnapshot(id)
    throw error
  }
}

export type TripRosterEntry = { name: string; profileId?: string | null }

export async function openTrip(input: {
  name: string
  roster: TripRosterEntry[]
  currency?: string
  startDate?: string | null
  endDate?: string | null
}) {
  const { group } = await send<{ group: Group }>("POST", "/api/groups", input)
  persistGroupSnapshot(group)
  return group
}

export async function deleteTrip(groupId: string) {
  await send("DELETE", `/api/groups/${encodeURIComponent(groupId)}`)
  dropGroupSnapshot(groupId)
}

// ---- Changing a trip

/** What a change would do to the trip, worked out on this device. */
export function previewGroupPatch(
  group: Group,
  body: Record<string, unknown>,
  actor?: PublicProfile | null
): Group {
  const session = actor ?? loadSavedProfile()
  if (!session?.id) throw new Error("Sign in again.")
  const store = ensureProfileForPatch(
    preparePatchStore(emptyStore(), group, session),
    group,
    session.id
  )
  return groupChange(String(body.action ?? ""))(store, group.id, session.id, body).group
}

/** Lays changes that are still waiting on top of what the server knows. */
function applyPendingOutbox(group: Group): Group {
  const actor = loadSavedProfile()
  if (!actor) return group
  return browserOutbox()
    .pendingFor(actor.id, group.id)
    .reduce((current, op) => {
      try {
        return previewGroupPatch(current, op.body, actor)
      } catch {
        return current // It no longer applies. The server will say why.
      }
    }, group)
}

export type PatchAnswer = {
  group: Group
  preview: boolean
  joinRequest: JoinRequest | null
  /** For invites: whether an email went out. */
  mailed?: boolean
}

/** Sends one change now, and fails if it cannot. */
export async function patchGroup(id: string, body: Record<string, unknown>) {
  const answer = await send<PatchAnswer>("PATCH", `/api/groups/${encodeURIComponent(id)}`, body)
  if (answer.preview) {
    dropGroupSnapshot(id)
    return answer
  }
  const group = applyPendingOutbox(answer.group)
  persistGroupSnapshot(group)
  return { ...answer, group }
}

/** Day-to-day ledger entries work offline. Everything about people and access needs the server. */
const WORKS_OFFLINE = new Set([
  "add-expense",
  "update-expense",
  "delete-expense",
  "void-expense",
  "add-payment",
  "update-payment",
  "void-payment",
  "reorder-ledger-day",
])

export type OutboxStatus = {
  pending: number
  refused: RefusedOp[]
  paused: PauseReason | null
}

let paused: PauseReason | null = null
let statusCache: { key: string; status: OutboxStatus } | null = null
const pauseListeners = new Set<() => void>()

function setPause(next: PauseReason | null) {
  if (paused === next) return
  paused = next
  pauseListeners.forEach((listener) => listener())
}

const EMPTY_STATUS: OutboxStatus = { pending: 0, refused: [], paused: null }

/** Stable between changes, so it can back `useSyncExternalStore`. */
export function outboxStatus(groupId?: string): OutboxStatus {
  const actorId = typeof window === "undefined" ? undefined : loadSavedProfile()?.id
  if (!actorId) return EMPTY_STATUS
  const status = {
    pending: browserOutbox().pendingFor(actorId, groupId).length,
    refused: browserOutbox().refusedFor(actorId, groupId),
    paused,
  }
  const key = JSON.stringify([groupId, status])
  if (statusCache?.key !== key) statusCache = { key, status }
  return statusCache.status
}

export function emptyOutboxStatus() {
  return EMPTY_STATUS
}

export function subscribeOutbox(listener: () => void) {
  const stop = browserOutbox().subscribe(listener)
  pauseListeners.add(listener)
  // Another tab may be the one that queued or sent something.
  window.addEventListener("storage", listener)
  return () => {
    stop()
    pauseListeners.delete(listener)
    window.removeEventListener("storage", listener)
  }
}

export function retryRefused(opId: string) {
  browserOutbox().retry(opId)
  return drainGroupOutbox()
}

export function discardRefused(opId: string) {
  browserOutbox().discard(opId)
}

let drainInFlight: Promise<DrainResult> | null = null

/** Sends whatever is waiting. Never throws. */
export async function drainGroupOutbox(): Promise<DrainResult> {
  const nothing: DrainResult = { sent: 0, remaining: 0, refused: [], paused: null }
  const actorId = loadSavedProfile()?.id
  if (!actorId) return nothing
  if (drainInFlight) return drainInFlight

  const run = () =>
    browserOutbox().drain({
      actorId,
      isOnline: () => navigator.onLine !== false,
      send: (op) => patchGroup(op.groupId, op.body),
    })
  // One tab at a time, so changes arrive in order.
  drainInFlight = (
    navigator.locks ? navigator.locks.request("tripzy-outbox", run) : run()
  ) as Promise<DrainResult>
  try {
    const result = await drainInFlight
    setPause(result.paused)
    return result
  } catch (error) {
    console.error("[outbox]", error)
    return { ...nothing, paused: "server" }
  } finally {
    drainInFlight = null
  }
}

const RETRY_EVERY_MS = 30_000
let outboxSyncStarted = false

/** Keeps trying in the background: when the connection or the app comes back, and on a timer. */
export function startOfflineOutboxSync() {
  if (typeof window === "undefined" || outboxSyncStarted) return
  outboxSyncStarted = true
  const tick = () => {
    if (document.visibilityState === "visible" && outboxStatus().pending > 0) {
      void drainGroupOutbox()
    }
  }
  window.addEventListener("online", tick)
  document.addEventListener("visibilitychange", tick)
  window.setInterval(tick, RETRY_EVERY_MS)
  tick()
}

export type PatchHandlers = {
  /** The change is on screen. For ledger entries this is before the server has it. */
  onApplied: (next: Group, answer?: PatchAnswer) => void
  onError: (message: string) => void
  /** The server's version, once it differs or arrives. */
  onReconciled?: (next: Group) => void
}

/** Makes one change: ledger entries show at once and sync behind, the rest wait for the server. */
export async function commitGroupPatch(
  group: Group,
  body: Record<string, unknown>,
  handlers: PatchHandlers,
  actor?: PublicProfile | null
): Promise<void> {
  if (!WORKS_OFFLINE.has(String(body.action))) {
    try {
      const answer = await patchGroup(group.id, body)
      handlers.onApplied(answer.group, answer)
    } catch (error) {
      handlers.onError(
        isNetworkError(error) ? "You need to be online for this. Nothing was changed." : errorText(error)
      )
    }
    return
  }

  const session = actor ?? loadSavedProfile()
  const stamped = withClientPatchIds(body)
  let preview: Group
  try {
    if (!session) throw new Error("Sign in again.")
    preview = previewGroupPatch(group, stamped, session)
  } catch (error) {
    handlers.onError(errorText(error))
    return
  }
  const opId = uid("op")
  try {
    browserOutbox().enqueue({
      opId,
      groupId: group.id,
      actorId: session.id,
      body: stamped,
      createdAt: nowIso(),
    })
  } catch {
    handlers.onError("This device has no space left to save that. Free some space and try again.")
    return
  }
  persistGroupSnapshot(preview)
  handlers.onApplied(preview)

  const waiting = () => browserOutbox().list().some((op) => op.opId === opId)
  let result = await drainGroupOutbox()
  // A drain that was already running may have finished before this change was queued.
  if (!result.paused && waiting()) result = await drainGroupOutbox()
  if (waiting()) return // The trip page shows what is waiting and why.

  if (browserOutbox().refused().some((op) => op.opId === opId)) {
    try {
      handlers.onReconciled?.((await fetchGroupDetail(group.id)).group)
    } catch {
      /* Keep what is on screen. The refused change is listed on the trip page. */
    }
    return
  }
  handlers.onReconciled?.(cachedGroupById(group.id) ?? preview)
}
