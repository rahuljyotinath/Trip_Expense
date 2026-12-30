import { readGroupById, readProfilesByIds, readTripMeta } from "@/lib/db"
import { linkedProfilesForGroup } from "@/lib/linked-trip-profiles"
import {
  canViewGroup,
  groupForViewer,
  normalizeJoinCode,
  tripPreview,
} from "@/lib/trip-access"
import { isTripAdmin, joinRequestForProfile, profileMatchesInvite } from "@/lib/trip-invites"
import type { Group, JoinRequest, LinkedTripProfile, Profile, TripInvite } from "@/lib/types"

export type TripGetPayload = {
  group: Group
  /** True when `group` is only a preview, because this person has not been let in yet. */
  preview?: boolean
  joinRequest: JoinRequest | null
  pendingJoinRequests?: Array<
    JoinRequest & { profileName?: string; profileUsername?: string | null }
  >
  pendingTripInvites?: Array<TripInvite & { invitedName?: string | null }>
  linkedProfiles: LinkedTripProfile[]
  viewerTripInvite: TripInvite | null
}

export async function loadTripGetPayload(
  groupId: string,
  viewer: Profile,
  joinCode: string | null
): Promise<TripGetPayload | { error: "not_found" | "forbidden" }> {
  const [group, meta] = await Promise.all([readGroupById(groupId), readTripMeta(groupId)])
  if (!group) return { error: "not_found" }
  const { joinRequests, tripInvites } = meta

  const joinRequest = joinRequestForProfile(
    { profiles: [], groups: [], joinRequests },
    group.id,
    viewer.id
  )
  const viewerTripInvite =
    tripInvites.find((item) => item.status === "pending" && profileMatchesInvite(viewer, item)) ??
    null

  if (!canViewGroup(viewer.id, group, { joinCode, joinRequests })) {
    const hasCode = normalizeJoinCode(joinCode) === normalizeJoinCode(group.code)
    if (!hasCode && !viewerTripInvite && !joinRequest) return { error: "forbidden" }
    const preview = tripPreview(group)
    return {
      group: hasCode ? preview : { ...preview, code: "" },
      preview: true,
      joinRequest,
      linkedProfiles: [],
      viewerTripInvite,
    }
  }

  const admin = isTripAdmin(group, viewer.id)
  const pendingRequests = joinRequests.filter((item) => item.status === "pending")
  const pendingInvites = tripInvites.filter((item) => item.status === "pending")
  const profiles = await readProfilesByIds(
    [
      ...group.members.map((item) => item.profileId),
      ...(admin ? pendingRequests.map((item) => item.profileId) : []),
      ...(admin ? pendingInvites.map((item) => item.invitedProfileId) : []),
    ].filter((id): id is string => Boolean(id))
  )
  const byId = new Map(profiles.map((item) => [item.id, item]))

  return {
    group: groupForViewer(group, viewer.id),
    joinRequest,
    pendingJoinRequests: admin
      ? pendingRequests.map((item) => ({
          ...item,
          profileName: byId.get(item.profileId)?.name ?? "Traveler",
          profileUsername: byId.get(item.profileId)?.username ?? null,
        }))
      : undefined,
    pendingTripInvites: admin
      ? pendingInvites.map((item) => ({
          ...item,
          invitedName: item.invitedProfileId
            ? (byId.get(item.invitedProfileId)?.name ?? null)
            : null,
        }))
      : undefined,
    linkedProfiles: linkedProfilesForGroup({ profiles, groups: [] }, group),
    viewerTripInvite,
  }
}
