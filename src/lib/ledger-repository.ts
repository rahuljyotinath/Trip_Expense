import postgres from "postgres"
import {
  normalizeGroup,
  normalizeProfile,
  normalizeSplit,
  normalizeStore,
  type Contact,
  type Expense,
  type Group,
  type JoinRequest,
  type Member,
  type Payment,
  type Profile,
  type Store,
  type TripInvite,
} from "./types"

export type Sql = ReturnType<typeof postgres>

/** The rows one change needs. Trips and named profiles are locked until it commits. */
export type MutationScope = {
  tripIds?: string[]
  profileIds?: string[]
  usernames?: string[]
}

type ProfileRow = {
  id: string
  username: string
  password_hash: string
  name: string
  email: string | null
  phone: string | null
  upi_id: string | null
  email_verified_at: string | null
  session_epoch: number
  created_at: string
}

function rowToProfile(row: ProfileRow): Profile {
  return normalizeProfile({
    id: row.id,
    username: row.username,
    passwordHash: row.password_hash,
    name: row.name,
    email: row.email,
    phone: row.phone,
    upiId: row.upi_id,
    emailVerifiedAt: row.email_verified_at,
    sessionEpoch: row.session_epoch,
    createdAt: row.created_at,
  })
}

function profileRow(profile: Profile) {
  const p = normalizeProfile(profile)
  const slug = p.id.replace(/[^a-zA-Z0-9]/g, "").slice(0, 24) || "legacy"
  return {
    id: p.id,
    username: p.username.trim() || `legacy_${slug}`,
    password_hash: p.passwordHash,
    name: p.name,
    email: p.email,
    phone: p.phone,
    upi_id: p.upiId,
    email_verified_at: p.emailVerifiedAt ?? null,
    session_epoch: p.sessionEpoch ?? 0,
    created_at: p.createdAt,
  }
}

function uniqueIds(ids: Iterable<string | null | undefined>) {
  return [...new Set([...ids].map((id) => id?.trim()).filter((id): id is string => Boolean(id)))].sort()
}

function bucket<T extends { trip_id: string }>(rows: Iterable<T>) {
  const out = new Map<string, T[]>()
  for (const row of rows) {
    const list = out.get(row.trip_id)
    if (list) list.push(row)
    else out.set(row.trip_id, [row])
  }
  return out
}

export async function loadGroups(sql: Sql, tripIds: string[]): Promise<Group[]> {
  const ids = uniqueIds(tripIds)
  if (ids.length === 0) return []
  const [trips, members, expenses, payments, admins] = await Promise.all([
    sql`SELECT * FROM trips WHERE id IN ${sql(ids)} ORDER BY created_at DESC, id`,
    sql`SELECT * FROM members WHERE trip_id IN ${sql(ids)} ORDER BY position, id`,
    sql`SELECT * FROM expenses WHERE trip_id IN ${sql(ids)} ORDER BY created_at, id`,
    sql`SELECT * FROM payments WHERE trip_id IN ${sql(ids)} ORDER BY created_at, id`,
    sql`SELECT * FROM trip_admin_profiles WHERE trip_id IN ${sql(ids)} ORDER BY profile_id`,
  ])
  type Row = postgres.Row & { trip_id: string }
  const membersBy = bucket(members as Iterable<Row>)
  const expensesBy = bucket(expenses as Iterable<Row>)
  const paymentsBy = bucket(payments as Iterable<Row>)
  const adminsBy = bucket(admins as Iterable<Row>)
  return trips.map((trip) =>
    normalizeGroup({
      id: trip.id,
      name: trip.name,
      code: trip.code,
      currency: trip.currency,
      startDate: trip.start_date,
      endDate: trip.end_date,
      createdByProfileId: trip.created_by_profile_id,
      createdAt: trip.created_at,
      joinApprovalRequired: trip.join_approval_required,
      ledgerDayOrder: trip.ledger_day_order ?? undefined,
      adminProfileIds: (adminsBy.get(trip.id) ?? []).map((row) => row.profile_id),
      members: (membersBy.get(trip.id) ?? []).map(
        (row): Member => ({
          id: row.id,
          name: row.name,
          profileId: row.profile_id,
          coveredByMemberId: row.covered_by_member_id,
        })
      ),
      expenses: (expensesBy.get(trip.id) ?? []).map(
        (row): Expense => ({
          id: row.id,
          date: row.date,
          amount: row.amount,
          reason: row.reason,
          paidByMemberId: row.paid_by_member_id,
          participantIds: Array.isArray(row.participant_ids) ? row.participant_ids : [],
          split: normalizeSplit(row.split),
          shares: row.shares ?? {},
          createdByProfileId: row.created_by_profile_id,
          createdAt: row.created_at,
          voidedAt: row.voided_at,
          voidedByProfileId: row.voided_by_profile_id,
        })
      ),
      payments: (paymentsBy.get(trip.id) ?? []).map(
        (row): Payment => ({
          id: row.id,
          date: row.date,
          amount: row.amount,
          fromMemberId: row.from_member_id,
          toMemberId: row.to_member_id,
          createdByProfileId: row.created_by_profile_id,
          createdAt: row.created_at,
          voidedAt: row.voided_at,
          voidedByProfileId: row.voided_by_profile_id,
        })
      ),
    })
  )
}

export async function loadTripIdsForProfile(sql: Sql, profileId: string) {
  const rows = await sql<{ id: string }[]>`
    SELECT trip_id AS id FROM members WHERE profile_id = ${profileId}
    UNION
    SELECT id FROM trips WHERE created_by_profile_id = ${profileId}
  `
  return rows.map((row) => row.id)
}

export async function loadTripIdByCode(sql: Sql, code: string) {
  const rows = await sql<{ id: string }[]>`SELECT id FROM trips WHERE code = ${code} LIMIT 1`
  return rows[0]?.id ?? null
}

export async function loadProfiles(sql: Sql, ids: string[]): Promise<Profile[]> {
  const wanted = uniqueIds(ids)
  if (wanted.length === 0) return []
  const rows = await sql<ProfileRow[]>`SELECT * FROM profiles WHERE id IN ${sql(wanted)}`
  return rows.map(rowToProfile)
}

export async function loadProfileByUsername(sql: Sql, username: string) {
  const rows = await sql<ProfileRow[]>`
    SELECT * FROM profiles WHERE lower(username) = ${username} LIMIT 1
  `
  return rows[0] ? rowToProfile(rows[0]) : null
}

/** Accounts using this email, the verified one first. */
export async function loadProfilesByEmail(sql: Sql, email: string) {
  const rows = await sql<ProfileRow[]>`
    SELECT * FROM profiles WHERE lower(email) = ${email}
    ORDER BY (email_verified_at IS NULL), created_at LIMIT 5
  `
  return rows.map(rowToProfile)
}

function rowToJoinRequest(row: postgres.Row): JoinRequest {
  return {
    id: row.id,
    groupId: row.group_id,
    profileId: row.profile_id,
    status: row.status,
    createdAt: row.created_at,
    decidedAt: row.decided_at,
    decidedByProfileId: row.decided_by_profile_id,
  }
}

export async function loadJoinRequests(sql: Sql, tripIds: string[]): Promise<JoinRequest[]> {
  if (tripIds.length === 0) return []
  const rows = await sql`
    SELECT * FROM join_requests WHERE group_id IN ${sql(tripIds)} ORDER BY created_at, id
  `
  return rows.map(rowToJoinRequest)
}

function rowToInvite(row: postgres.Row): TripInvite {
  return {
    id: row.id,
    groupId: row.group_id,
    invitedEmail: row.invited_email,
    invitedPhone: row.invited_phone,
    invitedProfileId: row.invited_profile_id,
    status: row.status,
    createdByProfileId: row.created_by_profile_id,
    createdAt: row.created_at,
    respondedAt: row.responded_at,
    respondedByProfileId: row.responded_by_profile_id,
  }
}

export async function loadTripInvites(sql: Sql, tripIds: string[]): Promise<TripInvite[]> {
  if (tripIds.length === 0) return []
  const rows = await sql`
    SELECT * FROM trip_invites WHERE group_id IN ${sql(tripIds)} ORDER BY created_at, id
  `
  return rows.map(rowToInvite)
}

export async function loadInvite(sql: Sql, inviteId: string) {
  const rows = await sql`SELECT * FROM trip_invites WHERE id = ${inviteId}`
  return rows[0] ? rowToInvite(rows[0]) : null
}

export async function loadPendingInvitesFor(
  sql: Sql,
  who: { profileId: string; email: string | null; phone: string | null }
) {
  const rows = await sql`
    SELECT i.*, t.name AS trip_name
    FROM trip_invites i JOIN trips t ON t.id = i.group_id
    WHERE i.status = 'pending' AND (
      i.invited_profile_id = ${who.profileId}
      OR (i.invited_profile_id IS NULL AND lower(i.invited_email) = ${who.email})
      OR (i.invited_profile_id IS NULL AND i.invited_phone = ${who.phone})
    )
    ORDER BY i.created_at, i.id
  `
  return rows.map((row) => ({ ...rowToInvite(row), tripName: row.trip_name as string }))
}

export async function loadContacts(sql: Sql, ownerIds: string[]): Promise<Contact[]> {
  const owners = uniqueIds(ownerIds)
  if (owners.length === 0) return []
  const rows = await sql`
    SELECT * FROM contacts WHERE owner_profile_id IN ${sql(owners)} ORDER BY created_at, id
  `
  return rows.map((row) => ({
    id: row.id,
    ownerProfileId: row.owner_profile_id,
    targetProfileId: row.target_profile_id,
    source: row.source,
    createdAt: row.created_at,
  }))
}

export function profileIdsForTrips(
  groups: Group[],
  joinRequests: JoinRequest[],
  tripInvites: TripInvite[],
  extra: Iterable<string | null | undefined> = []
) {
  return uniqueIds([
    ...extra,
    ...groups.flatMap((group) => [
      group.createdByProfileId,
      ...(group.adminProfileIds ?? []),
      ...group.members.map((member) => member.profileId),
    ]),
    ...joinRequests.flatMap((item) => [item.profileId, item.decidedByProfileId]),
    ...tripInvites.flatMap((item) => [item.createdByProfileId, item.invitedProfileId]),
  ])
}

/** Loads the scope inside a transaction. Locks are taken in one fixed order. */
export async function loadScope(tx: Sql, scope: MutationScope): Promise<Store> {
  const tripIds = uniqueIds(scope.tripIds ?? [])
  if (tripIds.length > 0) {
    await tx`SELECT id FROM trips WHERE id IN ${tx(tripIds)} ORDER BY id FOR UPDATE`
  }
  const named = uniqueIds(scope.profileIds ?? [])
  if (named.length > 0) {
    await tx`SELECT id FROM profiles WHERE id IN ${tx(named)} ORDER BY id FOR NO KEY UPDATE`
  }
  const [groups, joinRequests, tripInvites] = await Promise.all([
    loadGroups(tx, tripIds),
    loadJoinRequests(tx, tripIds),
    loadTripInvites(tx, tripIds),
  ])
  const profiles = await loadProfiles(tx, profileIdsForTrips(groups, joinRequests, tripInvites, named))
  for (const username of scope.usernames ?? []) {
    const found = await loadProfileByUsername(tx, username)
    if (found && !profiles.some((item) => item.id === found.id)) profiles.push(found)
  }
  const contacts = await loadContacts(tx, profiles.map((item) => item.id))
  return normalizeStore({ profiles, groups, joinRequests, tripInvites, contacts })
}

type Identified = { id: string }

function diff<T extends Identified>(before: T[], after: T[]) {
  const old = new Map(before.map((item) => [item.id, JSON.stringify(item)]))
  const kept = new Set(after.map((item) => item.id))
  return {
    added: after.filter((item) => !old.has(item.id)),
    changed: after.filter((item) => old.has(item.id) && old.get(item.id) !== JSON.stringify(item)),
    removed: before.filter((item) => !kept.has(item.id)).map((item) => item.id),
  }
}

/** Rows per INSERT, so an import stays under the bind parameter limit. */
const CHUNK = 500

async function insertRows(tx: Sql, table: string, rows: Record<string, unknown>[]) {
  for (let i = 0; i < rows.length; i += CHUNK) {
    await tx`INSERT INTO ${tx(table)} ${tx(rows.slice(i, i + CHUNK) as never)}`
  }
}

function tripRow(tx: Sql, g: Group) {
  return {
    name: g.name,
    code: g.code,
    currency: g.currency,
    start_date: g.startDate,
    end_date: g.endDate,
    created_by_profile_id: g.createdByProfileId,
    created_at: g.createdAt,
    join_approval_required: g.joinApprovalRequired ?? false,
    ledger_day_order: g.ledgerDayOrder ? tx.json(g.ledgerDayOrder) : null,
  }
}

function expenseRow(tx: Sql, e: Expense) {
  return {
    date: e.date,
    amount: e.amount,
    reason: e.reason,
    paid_by_member_id: e.paidByMemberId,
    participant_ids: tx.json(e.participantIds),
    split: e.split,
    shares: tx.json(e.shares),
    created_by_profile_id: e.createdByProfileId,
    created_at: e.createdAt,
    voided_at: e.voidedAt,
    voided_by_profile_id: e.voidedByProfileId,
  }
}

function paymentRow(p: Payment) {
  return {
    date: p.date,
    amount: p.amount,
    from_member_id: p.fromMemberId,
    to_member_id: p.toMemberId,
    created_by_profile_id: p.createdByProfileId,
    created_at: p.createdAt,
    voided_at: p.voidedAt,
    voided_by_profile_id: p.voidedByProfileId,
  }
}

type PlacedMember = Member & { position: number }

function placed(members: Member[]): PlacedMember[] {
  return members.map((member, position) => ({ ...member, position }))
}

async function persistGroup(tx: Sql, before: Group | null, g: Group) {
  if (!before) {
    await insertRows(tx, "trips", [{ id: g.id, version: 1, ...tripRow(tx, g) }])
  } else {
    await tx`UPDATE trips SET ${tx(tripRow(tx, g) as never)}, version = version + 1 WHERE id = ${g.id}`
  }

  const members = diff(placed(before?.members ?? []), placed(g.members))
  await insertRows(
    tx,
    "members",
    members.added.map((m) => ({
      id: m.id,
      trip_id: g.id,
      name: m.name,
      profile_id: m.profileId,
      position: m.position,
    }))
  )
  for (const m of [...members.changed, ...members.added.filter((item) => item.coveredByMemberId)]) {
    const row = {
      name: m.name,
      profile_id: m.profileId,
      covered_by_member_id: m.coveredByMemberId,
      position: m.position,
    }
    await tx`UPDATE members SET ${tx(row)} WHERE id = ${m.id} AND trip_id = ${g.id}`
  }
  if (members.removed.length > 0) {
    await tx`DELETE FROM members WHERE trip_id = ${g.id} AND id IN ${tx(members.removed)}`
  }

  const expenses = diff(before?.expenses ?? [], g.expenses)
  await insertRows(
    tx,
    "expenses",
    expenses.added.map((e) => ({ id: e.id, trip_id: g.id, ...expenseRow(tx, e) }))
  )
  for (const e of expenses.changed) {
    await tx`UPDATE expenses SET ${tx(expenseRow(tx, e) as never)} WHERE id = ${e.id} AND trip_id = ${g.id}`
  }
  if (expenses.removed.length > 0) {
    await tx`DELETE FROM expenses WHERE trip_id = ${g.id} AND id IN ${tx(expenses.removed)}`
  }

  const payments = diff(before?.payments ?? [], g.payments)
  await insertRows(
    tx,
    "payments",
    payments.added.map((p) => ({ id: p.id, trip_id: g.id, ...paymentRow(p) }))
  )
  for (const p of payments.changed) {
    await tx`UPDATE payments SET ${tx(paymentRow(p))} WHERE id = ${p.id} AND trip_id = ${g.id}`
  }
  if (payments.removed.length > 0) {
    await tx`DELETE FROM payments WHERE trip_id = ${g.id} AND id IN ${tx(payments.removed)}`
  }

  const oldAdmins = before?.adminProfileIds ?? []
  const newAdmins = g.adminProfileIds ?? []
  const lost = oldAdmins.filter((id) => !newAdmins.includes(id))
  const gained = newAdmins.filter((id) => !oldAdmins.includes(id))
  if (lost.length > 0) {
    await tx`DELETE FROM trip_admin_profiles WHERE trip_id = ${g.id} AND profile_id IN ${tx(lost)}`
  }
  await insertRows(tx, "trip_admin_profiles", gained.map((id) => ({ trip_id: g.id, profile_id: id })))
}

function joinRequestRow(item: JoinRequest) {
  return {
    group_id: item.groupId,
    profile_id: item.profileId,
    status: item.status,
    created_at: item.createdAt,
    decided_at: item.decidedAt,
    decided_by_profile_id: item.decidedByProfileId,
  }
}

function inviteRow(item: TripInvite) {
  return {
    group_id: item.groupId,
    invited_email: item.invitedEmail,
    invited_phone: item.invitedPhone,
    invited_profile_id: item.invitedProfileId ?? null,
    status: item.status,
    created_by_profile_id: item.createdByProfileId,
    created_at: item.createdAt,
    responded_at: item.respondedAt,
    responded_by_profile_id: item.respondedByProfileId,
  }
}

async function persistRows<T extends Identified>(
  tx: Sql,
  table: string,
  before: T[],
  after: T[],
  toRow: (item: T) => Record<string, unknown>
) {
  const rows = diff(before, after)
  if (rows.removed.length > 0) {
    await tx`DELETE FROM ${tx(table)} WHERE id IN ${tx(rows.removed)}`
  }
  await insertRows(tx, table, rows.added.map((item) => ({ id: item.id, ...toRow(item) })))
  for (const item of rows.changed) {
    await tx`UPDATE ${tx(table)} SET ${tx(toRow(item) as never)} WHERE id = ${item.id}`
  }
}

/** Writes only the rows that differ. Both stores must hold the same loaded scope. */
export async function persistDiff(tx: Sql, beforeRaw: Store, afterRaw: Store) {
  const before = normalizeStore(beforeRaw)
  const after = normalizeStore(afterRaw)

  await persistRows(tx, "profiles", before.profiles, after.profiles, (item) => {
    const row: Record<string, unknown> = profileRow(item)
    delete row.id
    return row
  })

  const keptTrips = new Set(after.groups.map((item) => item.id))
  const goneTrips = before.groups.filter((item) => !keptTrips.has(item.id)).map((item) => item.id)
  if (goneTrips.length > 0) await tx`DELETE FROM trips WHERE id IN ${tx(goneTrips)}`
  const still = <T extends { groupId: string }>(items: T[] = []) =>
    items.filter((item) => !goneTrips.includes(item.groupId))

  for (const group of after.groups) {
    const old = before.groups.find((item) => item.id === group.id) ?? null
    if (old && JSON.stringify(old) === JSON.stringify(group)) continue
    await persistGroup(tx, old, group)
  }

  await persistRows(tx, "join_requests", still(before.joinRequests), still(after.joinRequests), joinRequestRow)
  await persistRows(tx, "trip_invites", still(before.tripInvites), still(after.tripInvites), inviteRow)

  // Two trips can save the same pair of people at once, so an existing pair is not an error.
  const contacts = diff(before.contacts ?? [], after.contacts ?? [])
  if (contacts.removed.length > 0) {
    await tx`DELETE FROM contacts WHERE id IN ${tx(contacts.removed)}`
  }
  for (const item of contacts.added) {
    await tx`
      INSERT INTO contacts (id, owner_profile_id, target_profile_id, source, created_at)
      VALUES (${item.id}, ${item.ownerProfileId}, ${item.targetProfileId}, ${item.source}, ${item.createdAt})
      ON CONFLICT (owner_profile_id, target_profile_id) DO NOTHING
    `
  }
}

/** Loads a whole saved ledger into an empty database. */
/** Writes a whole store into empty tables. Call it inside a transaction. */
export async function importStore(tx: Sql, store: Store) {
  await persistDiff(tx, { profiles: [], groups: [] }, store)
}
