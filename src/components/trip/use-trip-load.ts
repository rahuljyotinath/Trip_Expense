"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { ApiError, errorText, isServerTrouble } from "@/lib/api-error"
import {
  cachedGroupById,
  fetchGroupDetail,
  fetchSessionProfile,
  loadSavedProfile,
  startOfflineOutboxSync,
  type GroupFetchDetail,
} from "@/lib/client-api"
import { keepCodeOffline } from "@/lib/keep-offline"
import { profileNeedsSetup } from "@/lib/profile-setup"
import { tripAuthReturnPath } from "@/lib/trip-invite-url"
import type { Group, PublicProfile } from "@/lib/types"

type Loaded = {
  groupId: string
  profile: PublicProfile | null
  detail: GroupFetchDetail | null
  fromCache: boolean
  error: string | null
}

/** A trip kept on this device: enough to read and write the ledger, nothing about access. */
function cachedDetail(group: Group): GroupFetchDetail {
  return {
    group,
    preview: false,
    joinRequest: null,
    pendingJoinRequests: [],
    pendingTripInvites: [],
    linkedProfiles: [],
    viewerTripInvite: null,
  }
}

export function useTripLoad(groupId: string, tripPath: string) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const joinCode = (searchParams.get("join") ?? "").trim().toUpperCase() || null
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const latest = useRef(0)

  const load = useCallback(async () => {
    const turn = ++latest.current
    const current = () => latest.current === turn
    const signIn = () =>
      router.replace(
        `/login?next=${encodeURIComponent(tripAuthReturnPath(tripPath, joinCode))}`
      )
    try {
      const [profile, detail] = await Promise.all([
        fetchSessionProfile(),
        fetchGroupDetail(groupId, { joinCode }),
      ])
      if (!current()) return
      if (!profile) return signIn()
      if (profileNeedsSetup(profile)) {
        router.replace(
          `/profile/setup?next=${encodeURIComponent(tripAuthReturnPath(tripPath, joinCode))}`
        )
        return
      }
      setLoaded({ groupId, profile, detail, fromCache: false, error: null })
    } catch (error) {
      if (!current()) return
      if (error instanceof ApiError && error.status === 401) return signIn()
      const cached = isServerTrouble(error) ? cachedGroupById(groupId) : null
      setLoaded((previous) =>
        cached
          ? {
              groupId,
              profile: loadSavedProfile(),
              detail:
                previous?.groupId === groupId && previous.detail
                  ? { ...previous.detail, group: cached }
                  : cachedDetail(cached),
              fromCache: true,
              error: null,
            }
          : { groupId, profile: loadSavedProfile(), detail: null, fromCache: false, error: errorText(error) }
      )
    }
  }, [groupId, joinCode, router, tripPath])

  useEffect(() => {
    // Late enough that the spend form, which loads on its own, is included.
    const timer = window.setTimeout(() => void keepCodeOffline(), 3000)
    return () => window.clearTimeout(timer)
  }, [])

  useEffect(() => {
    startOfflineOutboxSync()
    void (async () => {
      // Show the copy on this device first, while the server answers.
      await Promise.resolve()
      const cached = cachedGroupById(groupId)
      const profile = loadSavedProfile()
      if (cached && profile) {
        setLoaded((previous) =>
          previous?.groupId === groupId
            ? previous
            : { groupId, profile, detail: cachedDetail(cached), fromCache: true, error: null }
        )
      }
      await load()
    })()

    // Pick up what the others added while this was in the background.
    const onReturn = () => {
      if (document.visibilityState === "visible") void load()
    }
    window.addEventListener("online", onReturn)
    document.addEventListener("visibilitychange", onReturn)
    return () => {
      latest.current += 1
      window.removeEventListener("online", onReturn)
      document.removeEventListener("visibilitychange", onReturn)
    }
  }, [groupId, load])

  const setGroup = useCallback((group: Group) => {
    // Anything still loading was asked for before this change, so it would undo it on screen.
    latest.current += 1
    setLoaded((previous) =>
      previous?.detail
        ? { ...previous, detail: { ...previous.detail, group, preview: false } }
        : previous
    )
  }, [])

  const view = loaded?.groupId === groupId ? loaded : null
  return {
    profile: view?.profile ?? null,
    group: view?.detail?.group ?? null,
    detail: view?.detail ?? null,
    setGroup,
    loading: !view,
    loadError: view?.error ?? null,
    fromCache: view?.fromCache ?? false,
    refreshGroup: load,
  }
}
