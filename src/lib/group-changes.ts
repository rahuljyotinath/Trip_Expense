/** Every change a trip accepts, by action name. The API runs these, and the client runs the same ones to preview. */
import {
  addExpense,
  addMember,
  addPayment,
  approveJoinRequest,
  claimMemberWithJoinApproval,
  deleteExpense,
  importTripCsv,
  leaveTrip,
  rejectJoinRequest,
  removeMember,
  reorderLedgerDay,
  requestJoin,
  revokeTripInvite,
  sendTripInvite,
  setMemberCover,
  setTripAdmin,
  updateExpense,
  updateGroup,
  updatePayment,
  voidExpense,
  voidPayment,
} from "@/lib/operations"
import { text } from "@/lib/text"
import { normalizeSplit, type Group, type Store } from "@/lib/types"

type Body = Record<string, unknown>
type Change = (store: Store, groupId: string, profileId: string, body: Body) => {
  store: Store
  group: Group
}

function expenseFields(body: Body) {
  return {
    date: text(body.date),
    amount: Number(body.amount),
    reason: text(body.reason),
    paidByMemberId: text(body.paidByMemberId),
    participantIds: Array.isArray(body.participantIds) ? body.participantIds.map(text) : [],
    split: normalizeSplit(body.split),
    shares: (body.shares && typeof body.shares === "object" ? body.shares : {}) as Record<
      string,
      number
    >,
  }
}

function paymentFields(body: Body) {
  return {
    date: text(body.date),
    amount: Number(body.amount),
    fromMemberId: text(body.fromMemberId),
    toMemberId: text(body.toMemberId),
  }
}

/** undefined leaves the date alone; null or "" clears it. */
function dateField(value: unknown) {
  return value === undefined ? undefined : text(value) || null
}

const CHANGES: Record<string, Change> = {
  claim: (store, groupId, profileId, body) =>
    claimMemberWithJoinApproval(store, {
      groupId,
      profileId,
      memberId: text(body.memberId),
      code: text(body.code),
    }),
  "request-join": (store, groupId, profileId, body) =>
    requestJoin(store, { groupId, profileId, code: text(body.code) }),
  "approve-join-request": (store, groupId, profileId, body) =>
    approveJoinRequest(store, { groupId, profileId, requestId: text(body.requestId) }),
  "reject-join-request": (store, groupId, profileId, body) =>
    rejectJoinRequest(store, { groupId, profileId, requestId: text(body.requestId) }),
  "send-trip-invite": (store, groupId, profileId, body) =>
    sendTripInvite(store, {
      groupId,
      profileId,
      email: text(body.email),
      phone: text(body.phone),
      targetProfileId: text(body.targetProfileId),
    }),
  "revoke-trip-invite": (store, groupId, profileId, body) =>
    revokeTripInvite(store, { groupId, profileId, inviteId: text(body.inviteId) }),
  "add-member": (store, groupId, profileId, body) =>
    addMember(store, groupId, text(body.name), profileId),
  "remove-member": (store, groupId, profileId, body) =>
    removeMember(store, { groupId, profileId, memberId: text(body.memberId) }),
  "leave-trip": (store, groupId, profileId) => leaveTrip(store, { groupId, profileId }),
  "set-trip-admin": (store, groupId, profileId, body) =>
    setTripAdmin(store, {
      groupId,
      actorProfileId: profileId,
      targetProfileId: text(body.targetProfileId),
      isAdmin: body.isAdmin === true,
    }),
  "update-group": (store, groupId, profileId, body) =>
    updateGroup(store, {
      groupId,
      profileId,
      name: body.name === undefined ? undefined : text(body.name),
      startDate: dateField(body.startDate),
      endDate: dateField(body.endDate),
      joinApprovalRequired:
        typeof body.joinApprovalRequired === "boolean" ? body.joinApprovalRequired : undefined,
    }),
  "add-expense": (store, groupId, profileId, body) =>
    addExpense(store, {
      groupId,
      ...expenseFields(body),
      createdByProfileId: profileId,
      expenseId: text(body.expenseId),
    }),
  "update-expense": (store, groupId, profileId, body) =>
    updateExpense(store, {
      groupId,
      profileId,
      ...expenseFields(body),
      expenseId: text(body.expenseId),
    }),
  "delete-expense": (store, groupId, profileId, body) =>
    deleteExpense(store, { groupId, profileId, expenseId: text(body.expenseId) }),
  "void-expense": (store, groupId, profileId, body) =>
    voidExpense(store, {
      groupId,
      profileId,
      expenseId: text(body.expenseId),
      restore: body.restore === true,
    }),
  "add-payment": (store, groupId, profileId, body) =>
    addPayment(store, {
      groupId,
      ...paymentFields(body),
      createdByProfileId: profileId,
      paymentId: text(body.paymentId),
    }),
  "update-payment": (store, groupId, profileId, body) =>
    updatePayment(store, {
      groupId,
      profileId,
      ...paymentFields(body),
      paymentId: text(body.paymentId),
    }),
  "void-payment": (store, groupId, profileId, body) =>
    voidPayment(store, {
      groupId,
      profileId,
      paymentId: text(body.paymentId),
      restore: body.restore === true,
    }),
  "import-trip-csv": (store, groupId, profileId, body) =>
    importTripCsv(store, { groupId, profileId, csv: text(body.csv) }),
  "cover-member": (store, groupId, profileId, body) =>
    setMemberCover(store, {
      groupId,
      profileId,
      memberId: text(body.memberId),
      coveredByMemberId: text(body.coveredByMemberId) || null,
    }),
  "reorder-ledger-day": (store, groupId, profileId, body) =>
    reorderLedgerDay(store, {
      groupId,
      profileId,
      date: text(body.date),
      orderedIds: Array.isArray(body.orderedIds) ? body.orderedIds.map(text) : [],
    }),
}

export function groupChange(action: string): Change {
  const change = Object.hasOwn(CHANGES, action) ? CHANGES[action] : undefined
  if (!change) throw new Error("Unknown action.")
  return change
}
