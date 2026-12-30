import { isSoloSelfExpense } from "@/lib/ledger-display"
import type { Group, JoinRequest } from "@/lib/types"

export function isGroupMember(profileId: string, group: Group): boolean {
  return group.members.some((member) => member.profileId === profileId)
}

export function normalizeJoinCode(raw: string | null | undefined): string {
  return (raw ?? "").trim().toUpperCase()
}

export function isApprovedToJoin(
  profileId: string,
  groupId: string,
  joinRequests: JoinRequest[] = []
) {
  return joinRequests.some(
    (item) =>
      item.groupId === groupId && item.profileId === profileId && item.status === "approved"
  )
}

/** Enough to recognise a trip and ask to join: no people, no money. */
export function tripPreview(group: Group): Group {
  return {
    id: group.id,
    name: group.name,
    code: group.code,
    currency: group.currency,
    startDate: group.startDate,
    endDate: group.endDate,
    createdByProfileId: "",
    createdAt: group.createdAt,
    joinApprovalRequired: group.joinApprovalRequired,
    members: [],
    expenses: [],
    payments: [],
  }
}

/** The trip as one person may see it. Someone else's solo spends are left out. */
export function groupForViewer(group: Group, profileId: string): Group {
  const seats = new Set(
    group.members.filter((item) => item.profileId === profileId).map((item) => item.id)
  )
  return {
    ...group,
    expenses: group.expenses.filter(
      (item) =>
        !isSoloSelfExpense(item) ||
        seats.has(item.paidByMemberId) ||
        item.createdByProfileId === profileId
    ),
  }
}

export function canViewGroup(
  profileId: string,
  group: Group,
  opts?: { joinCode?: string | null; joinRequests?: JoinRequest[] }
): boolean {
  if (group.createdByProfileId === profileId) return true
  if (isGroupMember(profileId, group)) return true
  if (isApprovedToJoin(profileId, group.id, opts?.joinRequests)) return true
  if (group.joinApprovalRequired) return false
  const code = normalizeJoinCode(opts?.joinCode)
  if (code && normalizeJoinCode(group.code) === code) return true
  return false
}
