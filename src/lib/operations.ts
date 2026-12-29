import { isSoloSelfExpense, ledgerDaysForViewer } from "@/lib/ledger-display"
import { coverRoot } from "@/lib/settle"
import { canViewGroup, isGroupMember } from "@/lib/trip-access"
import {
  appendLedgerDayOrder,
  expectedLedgerDayIds,
  moveIdBetweenLedgerDays,
  removeIdFromLedgerDayOrder,
  setLedgerDayOrder,
} from "@/lib/ledger-day-order"
import { isClientId, joinCode, nowIso, uid } from "@/lib/ids"
import { exactComplete, sharesComplete } from "@/lib/shares"
import { parseTripCsv } from "@/lib/trip-csv"
import {
  normalizeInviteEmail,
  normalizeInvitePhone,
  inviteProvesIdentity,
  isTripAdmin,
  profileMatchesInvite,
  joinRequestForProfile,
} from "@/lib/trip-invites"
import {
  findProfileForContactSearch,
  listContactsForProfile,
  removeContactFromStore,
  syncTripContacts,
  upsertContactInStore,
} from "@/lib/trip-contacts"
import {
  normalizeGroup,
  normalizeSplit,
  type Expense,
  type Group,
  type JoinRequest,
  type Member,
  type Payment,
  type Profile,
  type SplitMode,
  type ContactSource,
  type Store,
  type TripInvite,
} from "@/lib/types"

function cleanName(raw: string, max: number) {
  const name = raw.replace(/\s+/g, " ").trim()
  if (name.length < 1 || name.length > max) return null
  return name
}

/** Trip files separate names with these characters, so a nickname cannot contain them. */
function cleanMemberName(raw: string) {
  const name = cleanName(raw, 40)
  if (name && /[;|]/.test(name)) throw new Error("A nickname cannot contain ; or |")
  return name
}

function requireGroup(store: Store, groupId: string) {
  const group = store.groups.find((item) => item.id === groupId)
  if (!group) throw new Error("Trip not found.")
  return group
}

function replaceGroup(store: Store, group: Group): Store {
  return {
    ...store,
    groups: store.groups.map((item) => (item.id === group.id ? group : item)),
  }
}

export function createProfile(store: Store, rawName: string) {
  const name = cleanName(rawName, 40)
  if (!name) throw new Error("Give a real name. 1–40 characters.")
  const profile: Profile = {
    id: uid("p"),
    username: "",
    passwordHash: "",
    name,
    email: null,
    phone: null,
    upiId: null,
    createdAt: nowIso(),
  }
  return {
    store: { ...store, profiles: [...store.profiles, profile] },
    profile,
  }
}

export type RosterEntry = { name: string; profileId?: string | null }

function buildCreateGroupMembers(
  store: Store,
  profile: Profile,
  input: { roster?: RosterEntry[]; memberNames?: string[] }
): Array<{ name: string; profileId: string | null }> {
  type Draft = { name: string; profileId: string | null }
  let drafts: Draft[] = []

  if (input.roster && input.roster.length > 0) {
    for (const row of input.roster) {
      const rowName = cleanMemberName(row.name)
      if (!rowName) continue
      let profileId = row.profileId?.trim() || null
      if (profileId) {
        const linked = store.profiles.find((item) => item.id === profileId)
        if (!linked) profileId = null
      }
      drafts.push({ name: rowName, profileId })
    }
  } else {
    drafts = (input.memberNames ?? [])
      .map((item) => cleanMemberName(item))
      .filter((item): item is string => Boolean(item))
      .map((name) => ({ name, profileId: null as string | null }))
  }

  const hasCreator = drafts.some(
    (item) =>
      item.profileId === profile.id ||
      item.name.toLowerCase() === profile.name.toLowerCase()
  )
  if (!hasCreator) {
    drafts.unshift({ name: profile.name, profileId: profile.id })
  } else {
    drafts = drafts.map((item) =>
      item.name.toLowerCase() === profile.name.toLowerCase()
        ? { ...item, profileId: profile.id }
        : item
    )
  }

  const seenProfileIds = new Set<string>()
  const seenNames = new Set<string>()
  const unique: Draft[] = []
  for (const item of drafts) {
    if (item.profileId) {
      if (item.profileId === profile.id) {
        if (!seenNames.has(item.name.toLowerCase())) {
          seenNames.add(item.name.toLowerCase())
          seenProfileIds.add(profile.id)
          unique.push(item)
        }
        continue
      }
      if (seenProfileIds.has(item.profileId)) continue
      seenProfileIds.add(item.profileId)
      // Two friends can share a name. Seats need different ones.
      let name = item.name
      for (let n = 2; seenNames.has(name.toLowerCase()); n += 1) name = `${item.name} ${n}`
      seenNames.add(name.toLowerCase())
      unique.push({ ...item, name })
      continue
    }
    if (seenNames.has(item.name.toLowerCase())) continue
    seenNames.add(item.name.toLowerCase())
    unique.push(item)
  }
  return unique
}

export function createGroup(
  store: Store,
  input: {
    name: string
    currency?: string
    startDate?: string | null
    endDate?: string | null
    memberNames?: string[]
    roster?: RosterEntry[]
    createdByProfileId: string
  }
) {
  const profile = store.profiles.find((item) => item.id === input.createdByProfileId)
  if (!profile) throw new Error("Set up your profile first.")

  const name = cleanName(input.name, 60)
  if (!name) throw new Error("Trip needs a name.")

  const currency = (input.currency ?? "INR").toUpperCase()
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error("Currency must be a 3-letter code.")

  const unique = buildCreateGroupMembers(store, profile, {
    roster: input.roster,
    memberNames: input.memberNames,
  })
  if (unique.length < 2) throw new Error("A trip needs at least two names.")

  let code = joinCode()
  while (store.groups.some((group) => group.code === code)) {
    code = joinCode()
  }

  const startDate = parseOptionalDate(input.startDate)
  const endDate = parseOptionalDate(input.endDate)
  if (startDate && endDate && startDate > endDate) {
    throw new Error("End date must be on or after the start date.")
  }

  const group: Group = {
    id: uid("g"),
    name,
    code,
    currency,
    startDate,
    endDate,
    createdByProfileId: profile.id,
    createdAt: nowIso(),
    members: unique.map((member) => ({
      id: uid("m"),
      name: member.name,
      profileId: member.profileId,
      coveredByMemberId: null,
    })),
    expenses: [],
    payments: [],
    joinApprovalRequired: true,
  }

  return {
    store: { ...store, groups: [group, ...store.groups] },
    group,
  }
}

export function updateGroup(
  store: Store,
  input: {
    groupId: string
    profileId: string
    name?: string
    startDate?: string | null
    endDate?: string | null
    joinApprovalRequired?: boolean
  }
) {
  const group = requireGroup(store, input.groupId)
  if (!isTripAdmin(group, input.profileId)) {
    throw new Error("Only a trip admin can edit trip details.")
  }
  requireSeated(group, input.profileId)

  const name =
    input.name === undefined ? group.name : cleanName(input.name, 60)
  if (!name) throw new Error("Trip needs a name.")

  const startDate =
    input.startDate === undefined
      ? group.startDate
      : parseOptionalDate(input.startDate)
  const endDate =
    input.endDate === undefined ? group.endDate : parseOptionalDate(input.endDate)
  if (startDate && endDate && startDate > endDate) {
    throw new Error("End date must be on or after the start date.")
  }

  const next: Group = {
    ...group,
    name,
    startDate,
    endDate,
    joinApprovalRequired: input.joinApprovalRequired ?? group.joinApprovalRequired,
  }
  return { store: replaceGroup(store, next), group: next }
}

export function addMember(
  store: Store,
  groupId: string,
  rawName: string,
  actorProfileId: string
) {
  const group = requireGroup(store, groupId)
  if (!isTripAdmin(group, actorProfileId)) {
    throw new Error("Only a trip admin can add roster nicknames.")
  }
  requireSeated(group, actorProfileId)
  const name = cleanMemberName(rawName)
  if (!name) throw new Error("Member needs a name.")
  if (group.members.some((member) => member.name.toLowerCase() === name.toLowerCase())) {
    throw new Error("That nickname is already on this trip.")
  }
  const next: Group = {
    ...group,
    members: [
      ...group.members,
      { id: uid("m"), name, profileId: null, coveredByMemberId: null },
    ],
  }
  return { store: replaceGroup(store, next), group: next }
}

export function setTripAdmin(
  store: Store,
  input: {
    groupId: string
    actorProfileId: string
    targetProfileId: string
    isAdmin: boolean
  }
) {
  const group = requireGroup(store, input.groupId)
  if (!isTripAdmin(group, input.actorProfileId)) {
    throw new Error("Only a trip admin can change admin access.")
  }
  requireSeated(group, input.actorProfileId)
  if (input.targetProfileId === group.createdByProfileId) {
    throw new Error("The trip creator always stays an admin.")
  }
  if (!group.members.some((member) => member.profileId === input.targetProfileId)) {
    throw new Error("Admin access requires a linked profile on this trip roster.")
  }
  const current = group.adminProfileIds ?? []
  const nextIds = input.isAdmin
    ? [...new Set([...current, input.targetProfileId])]
    : current.filter((id) => id !== input.targetProfileId)
  const next: Group = { ...group, adminProfileIds: nextIds }
  return { store: replaceGroup(store, next), group: next }
}

export function claimMember(
  store: Store,
  input: { groupId: string; memberId: string; profileId: string }
) {
  const profile = store.profiles.find((item) => item.id === input.profileId)
  if (!profile) throw new Error("Set up your profile first.")
  const group = requireGroup(store, input.groupId)
  const member = group.members.find((item) => item.id === input.memberId)
  if (!member) throw new Error("That seat is not on this trip.")
  if (member.profileId && member.profileId !== profile.id) {
    throw new Error("Someone already claimed that name.")
  }
  if (
    group.members.some(
      (item) => item.profileId === profile.id && item.id !== member.id
    )
  ) {
    throw new Error("You already claimed a name on this trip.")
  }

  const next: Group = {
    ...group,
    members: group.members.map((item) =>
      item.id === member.id ? { ...item, profileId: profile.id } : item
    ),
  }
  const withGroup = replaceGroup(store, next)
  const withContacts = syncTripContacts(withGroup, next.id)
  return { store: withContacts, group: next }
}

function requireDate(date: string) {
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(`${date}T00:00:00Z`) : null
  if (!parsed || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    throw new Error("Pick a real date (YYYY-MM-DD).")
  }
}

const MAX_AMOUNT = 1_000_000_000

function requireAmount(amount: number) {
  const rounded = Math.round(amount * 100) / 100
  if (!Number.isFinite(rounded) || rounded <= 0) throw new Error("Amount must be more than zero.")
  if (rounded > MAX_AMOUNT) throw new Error("That amount is too large.")
  return rounded
}

/** Accepts an id the browser made for a new row, and refuses anything else. */
function requestedRowId(prefix: string, raw: string | undefined) {
  const id = (raw ?? "").trim()
  if (id && !isClientId(prefix, id)) throw new Error("That entry id is not valid.")
  return id
}

function parseOptionalDate(raw: string | null | undefined) {
  const date = (raw ?? "").trim()
  if (!date) return null
  requireDate(date)
  return date
}

function requireSeated(group: Group, profileId: string) {
  if (!group.members.some((member) => member.profileId === profileId)) {
    throw new Error("Claim your nickname on this trip first.")
  }
}

function canVoid(group: Group, profileId: string, authorId: string) {
  return authorId === profileId || isTripAdmin(group, profileId)
}

export function addExpense(
  store: Store,
  input: {
    groupId: string
    date: string
    amount: number
    reason: string
    paidByMemberId: string
    participantIds: string[]
    split?: SplitMode
    shares?: Record<string, number>
    createdByProfileId: string
    expenseId?: string
  }
) {
  const profile = store.profiles.find((item) => item.id === input.createdByProfileId)
  if (!profile) throw new Error("Set up your profile first.")
  const group = requireGroup(store, input.groupId)
  requireSeated(group, profile.id)
  const fields = validateExpenseInput(group, input)
  const requestedId = requestedRowId("e", input.expenseId)
  if (requestedId) {
    const existing = group.expenses.find((item) => item.id === requestedId)
    if (existing) return { store, group }
  }

  const expense: Expense = {
    id: requestedId || uid("e"),
    ...fields,
    createdByProfileId: profile.id,
    createdAt: nowIso(),
    voidedAt: null,
    voidedByProfileId: null,
  }
  let next: Group = { ...group, expenses: [expense, ...group.expenses] }
  next = appendLedgerDayOrder(next, expense.date, expense.id)
  return { store: replaceGroup(store, next), group: next }
}

function validateExpenseInput(
  group: Group,
  input: {
    date: string
    amount: number
    reason: string
    paidByMemberId: string
    participantIds: string[]
    split?: SplitMode
    shares?: Record<string, number>
  }
) {
  requireDate(input.date)
  const amount = requireAmount(input.amount)
  const reason = cleanName(input.reason, 120)
  if (!reason) throw new Error("What was this for?")
  if (!group.members.some((member) => member.id === input.paidByMemberId)) {
    throw new Error("Payer is not on this trip.")
  }
  const participantIds = [...new Set(input.participantIds)]
  if (participantIds.length < 1) throw new Error("Pick at least one person on the bill.")
  if (participantIds.some((id) => !group.members.some((member) => member.id === id))) {
    throw new Error("A selected person is not on this trip.")
  }

  const split = normalizeSplit(input.split)
  let shares: Record<string, number> = {}
  if (split !== "equal") {
    shares = Object.fromEntries(
      participantIds.map((id) => [id, Math.round((Number(input.shares?.[id]) || 0) * 100) / 100])
    )
  }
  if (split === "percent" && !sharesComplete(participantIds, shares)) {
    throw new Error("Percents must be over zero and add to 100.")
  }
  if (split === "exact" && !exactComplete(participantIds, shares, amount)) {
    throw new Error("The amounts must add up to the bill.")
  }

  return {
    date: input.date,
    amount,
    reason,
    paidByMemberId: input.paidByMemberId,
    participantIds,
    split,
    shares,
  }
}

export function updateExpense(
  store: Store,
  input: {
    groupId: string
    expenseId: string
    profileId: string
    date: string
    amount: number
    reason: string
    paidByMemberId: string
    participantIds: string[]
    split?: SplitMode
    shares?: Record<string, number>
  }
) {
  const profile = store.profiles.find((item) => item.id === input.profileId)
  if (!profile) throw new Error("Set up your profile first.")
  const group = requireGroup(store, input.groupId)
  requireSeated(group, profile.id)
  const expense = group.expenses.find((item) => item.id === input.expenseId)
  if (!expense) throw new Error("Expense not found.")
  if (!canVoid(group, input.profileId, expense.createdByProfileId)) {
    throw new Error("Only the author or a trip admin can edit this spend.")
  }

  const fields = validateExpenseInput(group, input)
  let next: Group = {
    ...group,
    expenses: group.expenses.map((item) =>
      item.id === expense.id
        ? {
            ...item,
            ...fields,
          }
        : item
    ),
  }
  if (fields.date !== expense.date) {
    next = moveIdBetweenLedgerDays(next, expense.id, expense.date, fields.date)
  }
  return { store: replaceGroup(store, next), group: next }
}

export function deleteExpense(
  store: Store,
  input: { groupId: string; expenseId: string; profileId: string }
) {
  const group = requireGroup(store, input.groupId)
  const expense = group.expenses.find((item) => item.id === input.expenseId)
  if (!expense) throw new Error("Expense not found.")
  if (!canVoid(group, input.profileId, expense.createdByProfileId)) {
    throw new Error("Only the author or a trip admin can delete this spend.")
  }
  let next: Group = {
    ...group,
    expenses: group.expenses.filter((item) => item.id !== expense.id),
  }
  next = removeIdFromLedgerDayOrder(next, expense.id)
  return { store: replaceGroup(store, next), group: next }
}

export function voidExpense(
  store: Store,
  input: { groupId: string; expenseId: string; profileId: string; restore?: boolean }
) {
  const group = requireGroup(store, input.groupId)
  const expense = group.expenses.find((item) => item.id === input.expenseId)
  if (!expense) throw new Error("Expense not found.")
  if (!canVoid(group, input.profileId, expense.createdByProfileId)) {
    throw new Error("Only the author or a trip admin can cross this out.")
  }
  const next: Group = {
    ...group,
    expenses: group.expenses.map((item) =>
      item.id === expense.id
        ? {
            ...item,
            voidedAt: input.restore ? null : nowIso(),
            voidedByProfileId: input.restore ? null : input.profileId,
          }
        : item
    ),
  }
  return { store: replaceGroup(store, next), group: next }
}

export function addPayment(
  store: Store,
  input: {
    groupId: string
    date: string
    amount: number
    fromMemberId: string
    toMemberId: string
    createdByProfileId: string
    paymentId?: string
  }
) {
  const profile = store.profiles.find((item) => item.id === input.createdByProfileId)
  if (!profile) throw new Error("Set up your profile first.")
  const group = requireGroup(store, input.groupId)
  requireSeated(group, profile.id)
  requireDate(input.date)
  const amount = requireAmount(input.amount)
  if (input.fromMemberId === input.toMemberId) {
    throw new Error("Paid-back needs two different people.")
  }
  if (!group.members.some((member) => member.id === input.fromMemberId)) {
    throw new Error("Payer is not on this trip.")
  }
  if (!group.members.some((member) => member.id === input.toMemberId)) {
    throw new Error("Receiver is not on this trip.")
  }
  const requestedId = requestedRowId("pay", input.paymentId)
  if (requestedId) {
    const existing = (group.payments ?? []).find((item) => item.id === requestedId)
    if (existing) return { store, group }
  }
  const payment: Payment = {
    id: requestedId || uid("pay"),
    date: input.date,
    amount,
    fromMemberId: input.fromMemberId,
    toMemberId: input.toMemberId,
    createdByProfileId: profile.id,
    createdAt: nowIso(),
    voidedAt: null,
    voidedByProfileId: null,
  }
  let next: Group = { ...group, payments: [payment, ...(group.payments ?? [])] }
  next = appendLedgerDayOrder(next, payment.date, payment.id)
  return { store: replaceGroup(store, next), group: next }
}

export function updatePayment(
  store: Store,
  input: {
    groupId: string
    paymentId: string
    profileId: string
    date: string
    amount: number
    fromMemberId: string
    toMemberId: string
  }
) {
  const group = requireGroup(store, input.groupId)
  requireSeated(group, input.profileId)
  const payment = group.payments.find((item) => item.id === input.paymentId)
  if (!payment) throw new Error("Payment not found.")
  if (!canVoid(group, input.profileId, payment.createdByProfileId)) {
    throw new Error("Only the author or a trip admin can edit this.")
  }
  requireDate(input.date)
  const amount = requireAmount(input.amount)
  if (input.fromMemberId === input.toMemberId) {
    throw new Error("Paid-back needs two different people.")
  }
  for (const id of [input.fromMemberId, input.toMemberId]) {
    if (!group.members.some((member) => member.id === id)) {
      throw new Error("That person is not on this trip.")
    }
  }
  let next: Group = {
    ...group,
    payments: group.payments.map((item) =>
      item.id === payment.id
        ? {
            ...item,
            date: input.date,
            amount,
            fromMemberId: input.fromMemberId,
            toMemberId: input.toMemberId,
          }
        : item
    ),
  }
  next = moveIdBetweenLedgerDays(next, payment.id, payment.date, input.date)
  return { store: replaceGroup(store, next), group: next }
}

export function reorderLedgerDay(
  store: Store,
  input: {
    groupId: string
    profileId: string
    date: string
    orderedIds: string[]
  }
) {
  const profile = store.profiles.find((item) => item.id === input.profileId)
  if (!profile) throw new Error("Set up your profile first.")
  const group = requireGroup(store, input.groupId)
  requireSeated(group, profile.id)
  requireDate(input.date)
  const day = ledgerDaysForViewer(group, null).find((item) => item.date === input.date)
  if (!day) throw new Error("No ledger rows for that date.")
  const expected = expectedLedgerDayIds(day)
  const ordered = [...new Set(input.orderedIds)]
  if (ordered.length !== expected.length) {
    throw new Error("Order must include every row for that day.")
  }
  const expectedSet = new Set(expected)
  if (!ordered.every((id) => expectedSet.has(id))) {
    throw new Error("Order includes unknown or duplicate rows.")
  }
  const next = setLedgerDayOrder(group, input.date, ordered)
  return { store: replaceGroup(store, next), group: next }
}

export function voidPayment(
  store: Store,
  input: { groupId: string; paymentId: string; profileId: string; restore?: boolean }
) {
  const group = requireGroup(store, input.groupId)
  const payment = (group.payments ?? []).find((item) => item.id === input.paymentId)
  if (!payment) throw new Error("Payment not found.")
  if (!canVoid(group, input.profileId, payment.createdByProfileId)) {
    throw new Error("Only the author or a trip admin can cross this out.")
  }
  const next: Group = {
    ...group,
    payments: (group.payments ?? []).map((item) =>
      item.id === payment.id
        ? {
            ...item,
            voidedAt: input.restore ? null : nowIso(),
            voidedByProfileId: input.restore ? null : input.profileId,
          }
        : item
    ),
  }
  return { store: replaceGroup(store, next), group: next }
}

/**
 * Replaces the ledger from a file. People keep their seats: a name already on the roster
 * keeps its linked account, and a linked person the file leaves out stays on the trip.
 * Other people's solo spends stay too, because the importer cannot see them.
 */
export function importTripCsv(
  store: Store,
  input: { groupId: string; profileId: string; csv: string }
) {
  const group = requireGroup(store, input.groupId)
  if (!isTripAdmin(group, input.profileId)) {
    throw new Error("Only a trip admin can import a CSV into this trip.")
  }
  requireSeated(group, input.profileId)
  const parsed = parseTripCsv(input.csv)
  const currency = parsed.trip.currency ?? group.currency
  if (!/^[A-Z]{3}$/.test(currency)) {
    throw new Error("Currency must be a 3-letter code.")
  }
  const startDate =
    parsed.trip.startDate === undefined
      ? group.startDate
      : parseOptionalDate(parsed.trip.startDate)
  const endDate =
    parsed.trip.endDate === undefined ? group.endDate : parseOptionalDate(parsed.trip.endDate)
  if (startDate && endDate && startDate > endDate) {
    throw new Error("End date must be on or after the start date.")
  }
  const name =
    parsed.trip.name === undefined ? group.name : cleanName(parsed.trip.name, 60)
  if (!name) throw new Error("Trip needs a name.")

  const seatByName = new Map(group.members.map((item) => [item.name.toLowerCase(), item]))
  const newId = new Map(
    parsed.members.map((item) => [
      item.id,
      seatByName.get(item.name.toLowerCase())?.id ?? uid("m"),
    ])
  )
  const seat = (id: string) => newId.get(id) ?? id
  const members: Member[] = parsed.members.map((item) => {
    const memberName = cleanMemberName(item.name)
    if (!memberName) throw new Error("Member needs a name.")
    return {
      id: seat(item.id),
      name: memberName,
      profileId: seatByName.get(item.name.toLowerCase())?.profileId ?? null,
      coveredByMemberId: item.coveredByMemberId ? seat(item.coveredByMemberId) : null,
    }
  })
  const imported = new Set(members.map((item) => item.id))
  for (const item of group.members) {
    if (item.profileId && !imported.has(item.id)) {
      members.push({ ...item, coveredByMemberId: null })
      imported.add(item.id)
    }
  }
  const roster: Group = { ...group, members }
  for (const item of members) {
    if (!item.coveredByMemberId) continue
    // Throws on a loop.
    coverRoot(roster, item.id)
    const before = group.members.find((old) => old.id === item.id)
    if (
      before?.coveredByMemberId !== item.coveredByMemberId &&
      !canSetCover(roster, input.profileId, item.id, item.coveredByMemberId)
    ) {
      item.coveredByMemberId = null
    }
  }

  const start = Date.now()
  const expenses: Expense[] = parsed.expenses.map((item, index) => ({
    id: uid("e"),
    ...validateExpenseInput(roster, {
      ...item,
      reason: item.reason || "Imported spend",
      paidByMemberId: seat(item.paidByMemberId),
      participantIds: item.participantIds.map(seat),
      shares: Object.fromEntries(
        Object.entries(item.shares).map(([id, share]) => [seat(id), share])
      ),
    }),
    createdByProfileId: input.profileId,
    createdAt: new Date(start + index).toISOString(),
    voidedAt: item.voidedAt ? nowIso() : null,
    voidedByProfileId: item.voidedAt ? input.profileId : null,
  }))
  const hidden = group.expenses.filter((item) => {
    if (!isSoloSelfExpense(item) || item.createdByProfileId === input.profileId) return false
    const payer = group.members.find((member) => member.id === item.paidByMemberId)
    return payer?.profileId !== input.profileId && imported.has(item.paidByMemberId)
  })
  const payments: Payment[] = parsed.payments.map((item, index) => {
    requireDate(item.date)
    return {
      ...item,
      id: uid("pay"),
      amount: requireAmount(item.amount),
      fromMemberId: seat(item.fromMemberId),
      toMemberId: seat(item.toMemberId),
      createdByProfileId: input.profileId,
      createdAt: new Date(start + index).toISOString(),
      voidedAt: item.voidedAt ? nowIso() : null,
      voidedByProfileId: item.voidedAt ? input.profileId : null,
    }
  })

  const next = normalizeGroup({
    ...roster,
    name,
    currency,
    startDate,
    endDate,
    expenses: [...hidden, ...expenses],
    payments,
    ledgerDayOrder: undefined,
  })
  return { store: replaceGroup(store, next), group: next }
}

/**
 * Cover moves a debt, so the person who ends up paying has to be the one who agrees.
 * An admin can decide for a nickname nobody has claimed.
 */
export function canSetCover(
  group: Group,
  actorProfileId: string,
  memberId: string,
  coverId: string | null
) {
  const isAdmin = isTripAdmin(group, actorProfileId)
  const owner = (id: string | null | undefined) =>
    group.members.find((item) => item.id === id)?.profileId ?? null
  if (coverId === null) {
    const current = group.members.find((item) => item.id === memberId)?.coveredByMemberId
    return isAdmin || owner(memberId) === actorProfileId || owner(current) === actorProfileId
  }
  const payer = owner(coverRoot(group, coverId))
  return payer ? payer === actorProfileId : isAdmin
}

export function setMemberCover(
  store: Store,
  input: {
    groupId: string
    memberId: string
    coveredByMemberId: string | null
    profileId: string
  }
) {
  const group = requireGroup(store, input.groupId)
  requireSeated(group, input.profileId)
  const member = group.members.find((item) => item.id === input.memberId)
  if (!member) throw new Error("Member not on this trip.")
  const coverId = input.coveredByMemberId
  if (coverId === member.id) throw new Error("A seat cannot cover itself.")
  if (coverId && !group.members.some((item) => item.id === coverId)) {
    throw new Error("Cover is not on this trip.")
  }
  let walk: string | null = coverId
  const seen = new Set<string>()
  while (walk && !seen.has(walk)) {
    if (walk === member.id) throw new Error("That cover would create a loop.")
    seen.add(walk)
    const current: string = walk
    walk = group.members.find((item) => item.id === current)?.coveredByMemberId ?? null
  }
  if (!canSetCover(group, input.profileId, member.id, coverId)) {
    throw new Error("Only the person who will pay can agree to cover someone.")
  }
  const next: Group = {
    ...group,
    members: group.members.map((item) =>
      item.id === member.id ? { ...item, coveredByMemberId: coverId } : item
    ),
  }
  return { store: replaceGroup(store, next), group: next }
}

/** How many live entries on the ledger name this seat. */
export function memberEntryCount(group: Group, memberId: string) {
  return (
    group.expenses.filter(
      (item) => item.paidByMemberId === memberId || item.participantIds.includes(memberId)
    ).length +
    group.payments.filter(
      (item) => item.fromMemberId === memberId || item.toMemberId === memberId
    ).length
  )
}

/** Detaches an account from its seat. The nickname and its shared history stay. */
function unlinkSeat(store: Store, group: Group, profileId: string) {
  const seat = group.members.find((item) => item.profileId === profileId)
  if (!seat) throw new Error("They do not have a seat on this trip.")
  let next: Group = {
    ...group,
    members: group.members.map((item) =>
      item.id === seat.id ? { ...item, profileId: null } : item
    ),
    adminProfileIds: (group.adminProfileIds ?? []).filter((id) => id !== profileId),
  }
  // Their solo spends are private, so they go too instead of passing to whoever sits here next.
  const own = next.expenses.filter(
    (item) => isSoloSelfExpense(item) && item.paidByMemberId === seat.id
  )
  for (const item of own) next = removeIdFromLedgerDayOrder(next, item.id)
  next = { ...next, expenses: next.expenses.filter((item) => !own.includes(item)) }
  const withRequests = replaceStoreMeta(store, {
    joinRequests: joinRequests(store).filter(
      (item) => !(item.groupId === group.id && item.profileId === profileId)
    ),
  })
  return { store: replaceGroup(withRequests, next), group: next }
}

export function leaveTrip(store: Store, input: { groupId: string; profileId: string }) {
  const group = requireGroup(store, input.groupId)
  if (group.createdByProfileId === input.profileId) {
    throw new Error("You opened this trip, so you cannot leave it. You can delete it in settings.")
  }
  return unlinkSeat(store, group, input.profileId)
}

/**
 * Takes a person off the trip. A seat with entries keeps its nickname so the books
 * still add up; a seat with none disappears.
 */
export function removeMember(
  store: Store,
  input: { groupId: string; memberId: string; profileId: string }
) {
  const group = requireGroup(store, input.groupId)
  if (!isTripAdmin(group, input.profileId)) {
    throw new Error("Only a trip admin can remove people.")
  }
  const member = group.members.find((item) => item.id === input.memberId)
  if (!member) throw new Error("Member not on this trip.")
  if (member.profileId === group.createdByProfileId) {
    throw new Error("The person who opened the trip cannot be removed.")
  }
  if (member.profileId && member.profileId === input.profileId) {
    throw new Error("Use Leave trip to take yourself off.")
  }
  const unlinked = member.profileId
    ? unlinkSeat(store, group, member.profileId)
    : { store, group }
  const entries = memberEntryCount(unlinked.group, member.id)
  if (entries > 0) {
    if (member.profileId) return unlinked
    throw new Error(
      `${member.name} is on ${entries} ${entries === 1 ? "entry" : "entries"}. Change or delete those first.`
    )
  }
  const next: Group = {
    ...unlinked.group,
    members: unlinked.group.members
      .filter((item) => item.id !== member.id)
      .map((item) =>
        item.coveredByMemberId === member.id ? { ...item, coveredByMemberId: null } : item
      ),
  }
  return { store: replaceGroup(unlinked.store, next), group: next }
}

function dropGroup(store: Store, groupId: string): Store {
  return {
    ...store,
    groups: store.groups.filter((item) => item.id !== groupId),
    joinRequests: joinRequests(store).filter((item) => item.groupId !== groupId),
    tripInvites: tripInvites(store).filter((item) => item.groupId !== groupId),
  }
}

export function deleteGroup(store: Store, input: { groupId: string; profileId: string }) {
  const group = requireGroup(store, input.groupId)
  if (group.createdByProfileId !== input.profileId) {
    throw new Error("Only the person who opened this trip can delete it.")
  }
  return { store: dropGroup(store, group.id) }
}

/**
 * Deletes an account. Trips other people use pass to an admin or the next linked person,
 * and the rest are deleted. The row stays as an empty shell so old entries keep an author id.
 */
export function deleteAccount(store: Store, profileId: string) {
  const profile = store.profiles.find((item) => item.id === profileId)
  if (!profile) throw new Error("Profile not found.")
  let next = store
  for (const group of store.groups) {
    const others = group.members
      .map((item) => item.profileId)
      .filter((id): id is string => Boolean(id) && id !== profileId)
    let current = group
    if (group.createdByProfileId === profileId) {
      const heir = others.find((id) => (group.adminProfileIds ?? []).includes(id)) ?? others[0]
      if (!heir) {
        next = dropGroup(next, group.id)
        continue
      }
      current = normalizeGroup({ ...group, createdByProfileId: heir })
      next = replaceGroup(next, current)
    }
    if (isGroupMember(profileId, current)) next = unlinkSeat(next, current, profileId).store
  }
  return {
    store: {
      ...next,
      joinRequests: joinRequests(next).filter((item) => item.profileId !== profileId),
      tripInvites: tripInvites(next).filter((item) => item.invitedProfileId !== profileId),
      contacts: (next.contacts ?? []).filter(
        (item) => item.ownerProfileId !== profileId && item.targetProfileId !== profileId
      ),
      profiles: next.profiles.map((item) =>
        item.id === profileId
          ? {
              ...item,
              username: `deleted_${profileId.replace(/[^a-zA-Z0-9]/g, "")}`,
              passwordHash: "",
              name: "Deleted account",
              email: null,
              phone: null,
              upiId: null,
              emailVerifiedAt: null,
              sessionEpoch: (item.sessionEpoch ?? 0) + 1,
            }
          : item
      ),
    },
  }
}

export function groupsForProfile(store: Store, profileId: string) {
  return store.groups.filter((group) =>
    group.members.some((member) => member.profileId === profileId)
  )
}

export function groupByCode(store: Store, rawCode: string) {
  const code = rawCode.replace(/\s+/g, "").toUpperCase()
  return store.groups.find((group) => group.code === code) ?? null
}

export function suggestedMember(group: Group, profileName: string) {
  const needle = profileName.trim().toLowerCase()
  return (
    group.members.find(
      (member) => !member.profileId && member.name.toLowerCase() === needle
    ) ??
    group.members.find((member) => !member.profileId && member.name.toLowerCase().includes(needle)) ??
    null
  )
}

function joinRequests(store: Store): JoinRequest[] {
  return store.joinRequests ?? []
}

function tripInvites(store: Store): TripInvite[] {
  return store.tripInvites ?? []
}

function replaceStoreMeta(
  store: Store,
  meta: { tripInvites?: TripInvite[]; joinRequests?: JoinRequest[] }
): Store {
  return {
    ...store,
    tripInvites: meta.tripInvites ?? store.tripInvites ?? [],
    joinRequests: meta.joinRequests ?? store.joinRequests ?? [],
  }
}

export function sendTripInvite(
  store: Store,
  input: {
    groupId: string
    profileId: string
    email?: string | null
    phone?: string | null
    targetProfileId?: string | null
  }
) {
  const group = requireGroup(store, input.groupId)
  if (!isTripAdmin(group, input.profileId)) {
    throw new Error("Only the trip admin can send invites.")
  }
  requireSeated(group, input.profileId)
  let target = input.targetProfileId?.trim()
    ? store.profiles.find((item) => item.id === input.targetProfileId?.trim())
    : null
  const typed = input.email?.trim() ?? ""
  if (!target && typed) target = findProfileForContactSearch(store, typed)
  const isEmail = typed.includes("@") && !typed.startsWith("@")
  if (!target && typed && !isEmail) {
    throw new Error("No one on Tripzy has that username.")
  }
  // A named account is enough. Its email and phone stay private from the trip admin.
  const invitedEmail = target ? null : normalizeInviteEmail(typed)
  const invitedPhone = target ? null : normalizeInvitePhone(input.phone)
  if (!target && !invitedEmail && !invitedPhone) {
    throw new Error("Enter an email, phone, or @username to invite.")
  }
  if (target && isGroupMember(target.id, group)) {
    throw new Error("They are already on this trip.")
  }
  const repeat = tripInvites(store).find(
    (item) =>
      item.groupId === group.id &&
      item.status === "pending" &&
      (target
        ? item.invitedProfileId === target.id
        : item.invitedEmail === invitedEmail && item.invitedPhone === invitedPhone)
  )
  if (repeat) return { store, group, invite: repeat }
  const invite: TripInvite = {
    id: uid("inv"),
    groupId: group.id,
    invitedEmail,
    invitedPhone,
    invitedProfileId: target?.id ?? null,
    status: "pending",
    createdByProfileId: input.profileId,
    createdAt: nowIso(),
    respondedAt: null,
    respondedByProfileId: null,
  }
  let next = replaceStoreMeta(store, {
    tripInvites: [...tripInvites(store), invite],
  })
  if (target) {
    next = upsertContactInStore(next, {
      ownerProfileId: input.profileId,
      targetProfileId: target.id,
      source: "invite",
    })
  }
  return { store: next, group, invite }
}

export function addContact(
  store: Store,
  input: {
    ownerProfileId: string
    targetProfileId?: string
    query?: string
    source?: ContactSource
  }
) {
  const ownerId = input.ownerProfileId.trim()
  if (!ownerId) throw new Error("Set up your profile first.")
  const owner = store.profiles.find((item) => item.id === ownerId)
  if (!owner && store.profiles.length > 0) {
    throw new Error("Set up your profile first.")
  }
  let targetId = input.targetProfileId?.trim()
  if (!targetId && input.query) {
    const found = findProfileForContactSearch(store, input.query)
    if (!found) throw new Error("No profile matches that username, email, or phone.")
    targetId = found.id
  }
  if (!targetId) throw new Error("Choose someone to add.")
  const target = store.profiles.find((item) => item.id === targetId)
  if (!target && store.profiles.length > 0) {
    throw new Error("Profile not found.")
  }
  const source = input.source ?? "friend"
  const next = upsertContactInStore(store, {
    ownerProfileId: ownerId,
    targetProfileId: targetId,
    source,
  })
  return {
    store: next,
    contacts: listContactsForProfile(next, ownerId),
  }
}

export function removeContact(
  store: Store,
  input: { ownerProfileId: string; targetProfileId: string }
) {
  const next = removeContactFromStore(
    store,
    input.ownerProfileId,
    input.targetProfileId
  )
  return {
    store: next,
    contacts: listContactsForProfile(next, input.ownerProfileId),
  }
}

export { findProfileForContactSearch, listContactsForProfile } from "@/lib/trip-contacts"

/** Records where someone stands with a trip. Each person has one row per trip. */
function putJoinRequest(
  store: Store,
  groupId: string,
  profileId: string,
  status: "pending" | "approved"
) {
  const existing = joinRequestForProfile(store, groupId, profileId)
  if (existing && (existing.status === "approved" || existing.status === status)) {
    return { store, joinRequest: existing }
  }
  const joinRequest: JoinRequest = {
    id: existing?.id ?? uid("jr"),
    groupId,
    profileId,
    status,
    createdAt: existing?.createdAt ?? nowIso(),
    decidedAt: status === "approved" ? nowIso() : null,
    decidedByProfileId: null,
  }
  const list = existing
    ? joinRequests(store).map((item) => (item.id === existing.id ? joinRequest : item))
    : [...joinRequests(store), joinRequest]
  return { store: replaceStoreMeta(store, { joinRequests: list }), joinRequest }
}

export function acceptTripInvite(
  store: Store,
  input: { inviteId: string; profileId: string }
) {
  const profile = store.profiles.find((item) => item.id === input.profileId)
  if (!profile) throw new Error("Set up your profile first.")
  const invite = tripInvites(store).find((item) => item.id === input.inviteId)
  if (!invite) throw new Error("Invite not found.")
  if (invite.status !== "pending") throw new Error("That invite is no longer open.")
  if (!profileMatchesInvite(profile, invite)) {
    throw new Error("This invite is for a different email or phone.")
  }
  if (isGroupMember(input.profileId, requireGroup(store, invite.groupId))) {
    throw new Error("You are already on this trip.")
  }
  const updatedInvites = tripInvites(store).map((item) =>
    item.id === invite.id
      ? {
          ...item,
          status: "accepted" as const,
          respondedAt: nowIso(),
          respondedByProfileId: profile.id,
        }
      : item
  )
  const { store: next, joinRequest } = putJoinRequest(
    replaceStoreMeta(store, { tripInvites: updatedInvites }),
    invite.groupId,
    profile.id,
    inviteProvesIdentity(profile, invite) ? "approved" : "pending"
  )
  const group = requireGroup(next, invite.groupId)
  return { store: next, group, inviteId: invite.id, joinRequest }
}

export function declineTripInvite(
  store: Store,
  input: { inviteId: string; profileId: string }
) {
  const profile = store.profiles.find((item) => item.id === input.profileId)
  if (!profile) throw new Error("Set up your profile first.")
  const invite = tripInvites(store).find((item) => item.id === input.inviteId)
  if (!invite) throw new Error("Invite not found.")
  if (invite.status !== "pending") throw new Error("That invite is no longer open.")
  if (!profileMatchesInvite(profile, invite)) {
    throw new Error("This invite is for a different email or phone.")
  }
  const updatedInvites = tripInvites(store).map((item) =>
    item.id === invite.id
      ? {
          ...item,
          status: "declined" as const,
          respondedAt: nowIso(),
          respondedByProfileId: profile.id,
        }
      : item
  )
  const next = replaceStoreMeta(store, { tripInvites: updatedInvites })
  return { store: next }
}

export function revokeTripInvite(
  store: Store,
  input: { groupId: string; inviteId: string; profileId: string }
) {
  const group = requireGroup(store, input.groupId)
  if (!isTripAdmin(group, input.profileId)) {
    throw new Error("Only the trip admin can revoke invites.")
  }
  const invite = tripInvites(store).find((item) => item.id === input.inviteId)
  if (!invite || invite.groupId !== group.id) throw new Error("Invite not found.")
  if (invite.status !== "pending") throw new Error("That invite is no longer open.")
  const updatedInvites = tripInvites(store).map((item) =>
    item.id === invite.id
      ? { ...item, status: "revoked" as const, respondedAt: nowIso() }
      : item
  )
  const next = replaceStoreMeta(store, { tripInvites: updatedInvites })
  return { store: next, group: next.groups.find((g) => g.id === group.id)! }
}

export function requestJoin(
  store: Store,
  input: { groupId: string; profileId: string; code: string }
) {
  const profile = store.profiles.find((item) => item.id === input.profileId)
  if (!profile) throw new Error("Set up your profile first.")
  const group = requireGroup(store, input.groupId)
  if (normalizeJoinCode(input.code) !== normalizeJoinCode(group.code)) {
    throw new Error("Join code does not match this trip.")
  }
  if (isGroupMember(input.profileId, group)) {
    throw new Error("You are already on this trip.")
  }
  const { store: next, joinRequest } = putJoinRequest(
    store,
    group.id,
    profile.id,
    group.joinApprovalRequired ? "pending" : "approved"
  )
  return { store: next, group, joinRequest }
}

function normalizeJoinCode(raw: string) {
  return raw.trim().toUpperCase()
}

export function approveJoinRequest(
  store: Store,
  input: { groupId: string; requestId: string; profileId: string }
) {
  const group = requireGroup(store, input.groupId)
  if (!isTripAdmin(group, input.profileId)) {
    throw new Error("Only the trip admin can approve join requests.")
  }
  const request = joinRequests(store).find((item) => item.id === input.requestId)
  if (!request || request.groupId !== group.id) throw new Error("Join request not found.")
  if (request.status !== "pending") throw new Error("That request was already decided.")
  const updated = joinRequests(store).map((item) =>
    item.id === request.id
      ? {
          ...item,
          status: "approved" as const,
          decidedAt: nowIso(),
          decidedByProfileId: input.profileId,
        }
      : item
  )
  const next = replaceStoreMeta(store, { joinRequests: updated })
  return { store: next, group: requireGroup(next, group.id) }
}

export function rejectJoinRequest(
  store: Store,
  input: { groupId: string; requestId: string; profileId: string }
) {
  const group = requireGroup(store, input.groupId)
  if (!isTripAdmin(group, input.profileId)) {
    throw new Error("Only the trip admin can reject join requests.")
  }
  const request = joinRequests(store).find((item) => item.id === input.requestId)
  if (!request || request.groupId !== group.id) throw new Error("Join request not found.")
  if (request.status !== "pending") throw new Error("That request was already decided.")
  const updated = joinRequests(store).map((item) =>
    item.id === request.id
      ? {
          ...item,
          status: "rejected" as const,
          decidedAt: nowIso(),
          decidedByProfileId: input.profileId,
        }
      : item
  )
  const next = replaceStoreMeta(store, { joinRequests: updated })
  return { store: next, group: requireGroup(next, group.id) }
}

export function claimMemberWithJoinApproval(
  store: Store,
  input: { groupId: string; memberId: string; profileId: string; code?: string | null }
) {
  const group = requireGroup(store, input.groupId)
  const allowed = canViewGroup(input.profileId, group, {
    joinCode: input.code,
    joinRequests: joinRequests(store),
  })
  if (!allowed) {
    throw new Error("Trip admin must approve your join request before you claim a seat.")
  }
  return claimMember(store, input)
}
