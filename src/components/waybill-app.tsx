"use client"

import Link from "next/link"
import { ProfileLink } from "@/components/profile/profile-link"
import { useEffect, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { AlertCircle, Compass, KeyRound, Sparkles, Users, Plus } from "lucide-react"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Separator } from "@/components/ui/separator"
import {
  fetchGroupByCode,
  fetchPendingTripInvites,
  respondTripInvite,
  fetchFriends,
  addFriend,
  removeFriend,
  previewProfileForContactQuery,
  type Friend,
  fetchMyGroups,
  loadHealth,
  logoutUser,
  fetchSessionProfile,
  openTrip,
  startOfflineOutboxSync,
  type Health,
} from "@/lib/client-api"
import { parseJoinInput } from "@/lib/join"
import { errorText } from "@/lib/api-error"
import { profileNeedsSetup } from "@/lib/profile-setup"
import { tripJoinPath } from "@/lib/trip-invite-url"
import type { Group, PublicProfile } from "@/lib/types"
import { Shell } from "@/components/trip/trip-shell"


type Screen = "boot" | "home" | "create" | "join"
type CreateKind = "trip" | "group"

export function WaybillApp() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const joinFromUrl = (searchParams.get("join") ?? "").toUpperCase()
  const tripFromUrl = (searchParams.get("trip") ?? "").trim()

  const [screen, setScreen] = useState<Screen>("boot")
  const [health, setHealth] = useState<Health | null>(null)
  const [profile, setProfile] = useState<PublicProfile | null>(null)
  const [groups, setGroups] = useState<Group[] | null>(null)
  const [fromCache, setFromCache] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const [tripName, setTripName] = useState("")
  const [currency, setCurrency] = useState("INR")
  const [tripStartDate, setTripStartDate] = useState("")
  const [tripEndDate, setTripEndDate] = useState("")
  const [people, setPeople] = useState<string[]>([])
  const [personDraft, setPersonDraft] = useState("")
  const [code, setCode] = useState(joinFromUrl)
  const [pendingInvites, setPendingInvites] = useState<
    Awaited<ReturnType<typeof fetchPendingTripInvites>>
  >([])
  const [friends, setFriends] = useState<Friend[]>([])
  const [selectedFriendIds, setSelectedFriendIds] = useState<string[]>([])
  const [createKind, setCreateKind] = useState<CreateKind>("trip")

  useEffect(() => {
    let cancelled = false
    startOfflineOutboxSync()
    ;(async () => {
      try {
        void loadHealth().then((next) => {
          if (!cancelled) setHealth(next)
        })
        const session = await fetchSessionProfile()
        if (cancelled) return
        if (tripFromUrl) {
          router.replace(`/trip/${encodeURIComponent(tripFromUrl)}`)
          return
        }
        if (!session?.username) {
          router.replace(
            joinFromUrl
              ? `/login?join=${encodeURIComponent(joinFromUrl)}&next=${encodeURIComponent(`/?join=${encodeURIComponent(joinFromUrl)}`)}`
              : "/login"
          )
          return
        }
        if (joinFromUrl) {
          try {
            const { group } = await fetchGroupByCode(joinFromUrl)
            if (!cancelled) router.replace(tripJoinPath(group.id, joinFromUrl))
          } catch (err) {
            if (cancelled) return
            setProfile(session)
            setError(errorText(err))
            setScreen("join")
          }
          return
        }
        if (profileNeedsSetup(session)) {
          router.replace("/profile/setup")
          return
        }
        setProfile(session)
        setScreen("home")
        const [trips, invites, contacts] = await Promise.all([
          fetchMyGroups(session.id),
          fetchPendingTripInvites().catch(() => []),
          fetchFriends().catch(() => []),
        ])
        if (cancelled) return
        setGroups(trips.groups)
        setFromCache(trips.fromCache)
        setPendingInvites(invites)
        setFriends(contacts)
      } catch (err) {
        if (cancelled) return
        setGroups([])
        setError(errorText(err))
      }
    })()
    return () => {
      cancelled = true
    }
  }, [joinFromUrl, tripFromUrl, router])

  async function onLogout() {
    setBusy(true)
    setError(null)
    try {
      if (await logoutUser()) router.replace("/login")
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  function addPerson() {
    const value = personDraft.replace(/\s+/g, " ").trim()
    if (!value) return
    if (people.some((item) => item.toLowerCase() === value.toLowerCase())) {
      setPersonDraft("")
      return
    }
    setPeople((current) => [...current, value])
    setPersonDraft("")
  }

  function rosterNames() {
    const extra = personDraft.replace(/\s+/g, " ").trim()
    if (!extra) return people
    if (people.some((item) => item.toLowerCase() === extra.toLowerCase())) {
      return people
    }
    return [...people, extra]
  }

  async function onCreateTrip() {
    if (!profile) return
    const names = rosterNames()
    const manualOthers = names.filter(
      (item) => item.toLowerCase() !== profile.name.toLowerCase()
    )
    const friendRows = friends
      .filter((item) => selectedFriendIds.includes(item.id))
      .map((item) => ({ name: item.name, profileId: item.id }))
    const friendNameKeys = new Set(
      friendRows.map((item) => item.name.toLowerCase())
    )
    const manualRows = manualOthers
      .filter((item) => !friendNameKeys.has(item.toLowerCase()))
      .map((name) => ({ name }))
    const roster = [...friendRows, ...manualRows]
    if (roster.length < 1) {
      setError("Add at least one friend or nickname, then write the roster.")
      return
    }
    setBusy(true)
    setError(null)
    try {
      const next = await openTrip({
        name: tripName,
        roster,
        currency,
        startDate: tripStartDate.trim() || null,
        endDate: tripEndDate.trim() || null,
      })
      router.push(`/trip/${next.id}`)
      setTripName("")
      setTripStartDate("")
      setTripEndDate("")
      setPeople([])
      setPersonDraft("")
      setSelectedFriendIds([])
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  async function onFindTrip() {
    setBusy(true)
    setError(null)
    try {
      const joinCode = parseJoinInput(code)
      const { group } = await fetchGroupByCode(joinCode)
      router.push(tripJoinPath(group.id, joinCode))
    } catch (err) {
      setError(errorText(err))
      setBusy(false)
    }
  }

  function openExisting(id: string) {
    router.push(`/trip/${id}`)
  }

  if (screen === "boot") {
    return (
      <Shell health={health} profile={profile}>
        <BootLoader />
      </Shell>
    )
  }

  return (
    <Shell
      health={health}
      profile={profile}
      onLogout={profile ? onLogout : undefined}
      onHome={undefined}
    >
      {error ? (
        <Alert variant="destructive" className="mb-4 animate-in fade-in slide-in-from-top-2 duration-300">
          <AlertCircle />
          <AlertTitle>Hold on</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}

      <div key={screen} className="screen-enter">
      {screen === "home" && profile ? (
        <Home
          profile={profile}
          groups={groups}
          fromCache={fromCache}
          busy={busy}
          pendingInvites={pendingInvites}
          friends={friends}
          onAddFriend={async (query) => {
            setBusy(true)
            setError(null)
            try {
              setFriends(await addFriend({ query }))
            } catch (err) {
              setError(errorText(err))
            } finally {
              setBusy(false)
            }
          }}
          onRemoveFriend={async (targetProfileId) => {
            setBusy(true)
            setError(null)
            try {
              setFriends(await removeFriend(targetProfileId))
            } catch (err) {
              setError(errorText(err))
            } finally {
              setBusy(false)
            }
          }}
          onInviteAccept={async (inviteId) => {
            if (!profile) return
            setBusy(true)
            setError(null)
            try {
              const { group } = await respondTripInvite("accept", inviteId)
              if (group) router.push(`/trip/${group.id}`)
            } catch (err) {
              setError(errorText(err))
            } finally {
              setBusy(false)
            }
          }}
          onInviteDecline={async (inviteId) => {
            setBusy(true)
            try {
              await respondTripInvite("decline", inviteId)
              setPendingInvites(await fetchPendingTripInvites())
            } catch (err) {
              setError(errorText(err))
            } finally {
              setBusy(false)
            }
          }}
          onCreate={() => {
            setError(null)
            setPeople(profile.name ? [profile.name] : [])
            setSelectedFriendIds([])
            setCreateKind("trip")
            setScreen("create")
          }}
          onCreateGroup={() => {
            setError(null)
            setPeople(profile.name ? [profile.name] : [])
            setSelectedFriendIds([])
            setCreateKind("group")
            setTripStartDate("")
            setTripEndDate("")
            setScreen("create")
          }}
          onJoin={() => {
            setError(null)
            setScreen("join")
          }}
          onOpen={openExisting}
        />
      ) : null}

      {screen === "create" && profile ? (
        <CreateTrip
          profile={profile}
          createKind={createKind}
          onCreateKind={(kind) => {
            setCreateKind(kind)
            if (kind === "group") {
              setTripStartDate("")
              setTripEndDate("")
            }
          }}
          tripName={tripName}
          currency={currency}
          startDate={tripStartDate}
          endDate={tripEndDate}
          people={people}
          personDraft={personDraft}
          friends={friends}
          selectedFriendIds={selectedFriendIds}
          busy={busy}
          onTripName={setTripName}
          onCurrency={setCurrency}
          onStartDate={setTripStartDate}
          onEndDate={setTripEndDate}
          onDraft={setPersonDraft}
          onAddPerson={addPerson}
          onRemovePerson={(value) =>
            setPeople((current) => current.filter((item) => item !== value))
          }
          onToggleFriend={(friendId) => {
            setSelectedFriendIds((current) =>
              current.includes(friendId)
                ? current.filter((id) => id !== friendId)
                : [...current, friendId]
            )
          }}
          onBack={() => setScreen("home")}
          onSubmit={onCreateTrip}
        />
      ) : null}

      {screen === "join" && profile ? (
        <JoinTrip
          code={code}
          busy={busy}
          onCode={setCode}
          onFind={() => void onFindTrip()}
          onBack={() => setScreen("home")}
        />
      ) : null}

      </div>
    </Shell>
  )
}

function BootLoader() {
  return (
    <div className="flex min-h-[40vh] flex-col items-center justify-center gap-4 text-center">
      <div className="relative flex size-16 items-center justify-center rounded-2xl bg-card shadow-md ring-1 ring-foreground/10">
        <Sparkles className="size-7 text-primary motion-safe:animate-pulse" />
      </div>
      <div>
        <p className="font-heading text-xl">Opening the ledger</p>
        <p className="mt-1 text-sm text-muted-foreground">Syncing your trips…</p>
      </div>
      <div className="ledger-loader" aria-hidden>
        <span />
        <span />
        <span />
      </div>
    </div>
  )
}


function Home({
  profile,
  groups,
  fromCache,
  busy,
  pendingInvites,
  friends,
  onAddFriend,
  onRemoveFriend,
  onInviteAccept,
  onInviteDecline,
  onCreate,
  onCreateGroup,
  onJoin,
  onOpen,
}: {
  profile: PublicProfile
  groups: Group[] | null
  fromCache: boolean
  busy: boolean
  pendingInvites: Awaited<ReturnType<typeof fetchPendingTripInvites>>
  friends: Friend[]
  onAddFriend: (query: string) => void
  onRemoveFriend: (targetProfileId: string) => void
  onInviteAccept: (inviteId: string) => void
  onInviteDecline: (inviteId: string) => void
  onCreate: () => void
  onCreateGroup: () => void
  onJoin: () => void
  onOpen: (id: string) => void
}) {
  const [contactQuery, setContactQuery] = useState("")
  const [contactPreview, setContactPreview] = useState<
    Awaited<ReturnType<typeof previewProfileForContactQuery>>
  >(null)
  useEffect(() => {
    const q = contactQuery.trim()
    if (!q) return
    const timer = window.setTimeout(() => {
      void previewProfileForContactQuery(q)
        .then(setContactPreview)
        .catch(() => setContactPreview(null))
    }, 350)
    return () => window.clearTimeout(timer)
  }, [contactQuery])
  return (
    <div className="space-y-6">
      {pendingInvites.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>Trip invites</CardTitle>
            <CardDescription>
              Accept to open the trip and pick your name.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {pendingInvites.map((invite) => (
              <div
                key={invite.id}
                className="flex flex-col gap-2 rounded-lg border px-3 py-2 sm:flex-row sm:items-center sm:justify-between"
              >
                <p className="font-medium">{invite.tripName}</p>
                <span className="flex gap-2">
                  <Button
                    size="sm"
                    disabled={busy}
                    onClick={() => onInviteAccept(invite.id)}
                  >
                    Accept
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => onInviteDecline(invite.id)}
                  >
                    Decline
                  </Button>
                </span>
              </div>
            ))}
          </CardContent>
        </Card>
      ) : null}
      <div>
        <h2 className="font-heading text-3xl">Hey {profile.name}.</h2>
        <p className="mt-1 max-w-xl text-muted-foreground">
          Opening a trip writes the roster. Joining means you claim one of those
          names. Nobody floats unattached.
        </p>
        <p className="mt-2 max-w-xl text-sm text-muted-foreground/90">
          Goa, wedding, flat lunch club — hisaab clear. No app fee.{" "}
          <Link href="/vs-splitwise" className="underline underline-offset-4">
            vs Splitwise
          </Link>
        </p>
      </div>
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        <Button size="lg" onClick={onCreate}>
          <Compass className="size-4" />
          Open a trip
        </Button>
        <Button size="lg" variant="secondary" onClick={onCreateGroup}>
          <Users className="size-4" />
          Ongoing group
        </Button>
        <Button size="lg" variant="outline" onClick={onJoin}>
          <KeyRound className="size-4" />
          Join with a code
        </Button>
      </div>
      <Separator />
      <Card>
        <CardHeader>
          <CardTitle>Friends</CardTitle>
          <CardDescription>
            Add by @username — one-way, no accept needed. Trip mates also show up here.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              placeholder="@username"
              value={contactQuery}
              disabled={busy}
              onChange={(event) => setContactQuery(event.target.value)}
            />
            <Button
              variant="outline"
              disabled={busy || !contactQuery.trim()}
              onClick={() => {
                const q = contactQuery.trim()
                if (!q) return
                void onAddFriend(q)
                setContactQuery("")
                setContactPreview(null)
              }}
            >
              Add friend
            </Button>
          </div>
          {contactQuery.trim() && contactPreview?.username ? (
            <p className="text-sm">
              Found{" "}
              <ProfileLink username={contactPreview.username}>
                {contactPreview.name} (@{contactPreview.username})
              </ProfileLink>
            </p>
          ) : null}
          {friends.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Add friends by username, or share a trip — linked profiles appear here too.
            </p>
          ) : (
            <ul className="space-y-1">
              {friends.map((contact) => (
                <li
                  key={contact.contactId}
                  className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm"
                >
                  <span>
                    {contact.username ? (
                      <ProfileLink username={contact.username}>
                        {contact.name}
                        <span className="font-normal text-muted-foreground">
                          {" "}
                          @{contact.username}
                        </span>
                      </ProfileLink>
                    ) : (
                      <span className="font-medium">{contact.name}</span>
                    )}
                  </span>
                  <Button
                    size="xs"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => onRemoveFriend(contact.id)}
                  >
                    Remove
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
      <Separator />
      {fromCache ? (
        <p className="text-sm text-muted-foreground" role="status">
          Tripzy is out of reach. These are the trips saved on this device.
        </p>
      ) : null}
      {groups === null ? (
        <div className="flex flex-col items-center gap-3 py-10">
          <div className="ledger-loader" aria-hidden>
            <span />
            <span />
            <span />
          </div>
          <p className="text-sm text-muted-foreground">Loading your trips…</p>
        </div>
      ) : groups.length === 0 ? (
        <EmptyTrips />
      ) : (
        <div className="stagger-children grid gap-3 sm:grid-cols-2">
          {groups.map((item) => (
            <button
              key={item.id}
              type="button"
              disabled={busy}
              onClick={() => onOpen(item.id)}
              className="interactive-card group p-4"
            >
              <p className="font-heading text-2xl transition-colors group-hover:text-primary">
                {item.name}
              </p>
              <p className="mt-3 flex items-center gap-1.5 text-sm text-muted-foreground">
                <Users className="size-3.5 opacity-70" />
                {item.members.length} people · {item.expenses.filter((row) => !row.voidedAt).length} spends
              </p>
            </button>
          ))}
        </div>
      )}
      <nav className="flex flex-wrap gap-x-4 gap-y-1 pt-4 text-xs text-muted-foreground">
        <Link href="/for-operators" className="underline underline-offset-4">
          For operators
        </Link>
        <Link href="/privacy" className="underline underline-offset-4">
          Privacy
        </Link>
        <Link href="/terms" className="underline underline-offset-4">
          Terms
        </Link>
      </nav>
    </div>
  )
}

function EmptyTrips() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>No trips on this seat</CardTitle>
        <CardDescription>
          Open one and list every person who will spend. Or ask for the trip
          join code from whoever already did.
        </CardDescription>
      </CardHeader>
    </Card>
  )
}

function CreateTrip({
  profile,
  createKind,
  onCreateKind,
  tripName,
  currency,
  startDate,
  endDate,
  people,
  personDraft,
  friends,
  selectedFriendIds,
  busy,
  onTripName,
  onCurrency,
  onStartDate,
  onEndDate,
  onDraft,
  onAddPerson,
  onRemovePerson,
  onToggleFriend,
  onBack,
  onSubmit,
}: {
  profile: PublicProfile
  createKind: CreateKind
  onCreateKind: (kind: CreateKind) => void
  tripName: string
  currency: string
  startDate: string
  endDate: string
  people: string[]
  personDraft: string
  friends: Friend[]
  selectedFriendIds: string[]
  busy: boolean
  onTripName: (value: string) => void
  onCurrency: (value: string) => void
  onStartDate: (value: string) => void
  onEndDate: (value: string) => void
  onDraft: (value: string) => void
  onAddPerson: () => void
  onRemovePerson: (value: string) => void
  onToggleFriend: (friendId: string) => void
  onBack: () => void
  onSubmit: () => void
}) {
  const manualOthers = people.filter(
    (item) => item.toLowerCase() !== profile.name.toLowerCase()
  ).length
  const draftExtra =
    personDraft.trim() &&
    !people.some(
      (item) => item.toLowerCase() === personDraft.trim().toLowerCase()
    )
      ? 1
      : 0
  const rosterOthers = selectedFriendIds.length + manualOthers + draftExtra
  const canWrite = Boolean(tripName.trim()) && rosterOthers >= 1

  const isGroup = createKind === "group"

  return (
    <Card className="max-w-xl">
      <CardHeader>
        <CardTitle className="font-heading text-3xl">
          {isGroup ? "Name the group." : "Name the trip."}
        </CardTitle>
        <CardDescription>
          {isGroup
            ? "Flatmates, office lunch crew, standing IOUs — no end date. Same roster and settle as a trip."
            : "Be specific. “Goa Diwali 2026” settles. “Goa” fights with the next Goa. Nicknames on the roster — two Rahuls? Call one Rahul K."}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <form
          className="space-y-5"
          onSubmit={(event) => {
            event.preventDefault()
            if (canWrite && !busy) onSubmit()
          }}
        >
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            variant={createKind === "trip" ? "default" : "outline"}
            onClick={() => onCreateKind("trip")}
          >
            Trip
          </Button>
          <Button
            type="button"
            size="sm"
            variant={createKind === "group" ? "default" : "outline"}
            onClick={() => onCreateKind("group")}
          >
            Ongoing group
          </Button>
        </div>
        <div className="space-y-2">
          <Label htmlFor="trip-name">{isGroup ? "Group" : "Trip"}</Label>
          <Input
            id="trip-name"
            value={tripName}
            placeholder={isGroup ? "Flat 402 / Office lunch" : "Manali long weekend"}
            onChange={(event) => onTripName(event.target.value)}
          />
        </div>
        <div className="space-y-2">
          <Label>Currency</Label>
          <div className="flex flex-wrap gap-2">
            {["INR", "USD", "EUR", "GBP"].map((item) => (
              <Button
                key={item}
                type="button"
                variant={currency === item ? "default" : "outline"}
                onClick={() => onCurrency(item)}
              >
                {item}
              </Button>
            ))}
          </div>
        </div>
        {!isGroup ? (
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-2">
              <Label htmlFor="trip-start">Start (optional)</Label>
              <Input
                id="trip-start"
                type="date"
                value={startDate}
                onChange={(event) => onStartDate(event.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="trip-end">End (optional)</Label>
              <Input
                id="trip-end"
                type="date"
                value={endDate}
                onChange={(event) => onEndDate(event.target.value)}
              />
            </div>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">
            Ongoing groups skip dates — use this for flatmates, dinners, and long-running splits.
          </p>
        )}
        {friends.length > 0 ? (
          <div className="space-y-2">
            <Label>Friends on this trip</Label>
            <p className="text-xs text-muted-foreground">
              Selected friends join with their profile linked — no seat claim needed.
            </p>
            <ul className="max-h-48 space-y-1 overflow-y-auto rounded-lg border p-2">
              {friends.map((friend) => {
                const selected = selectedFriendIds.includes(friend.id)
                return (
                  <li key={friend.contactId}>
                    <label className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted/50">
                      <Checkbox
                        checked={selected}
                        disabled={busy}
                        onCheckedChange={() => onToggleFriend(friend.id)}
                      />
                      <span>
                        {friend.name}
                        {friend.username ? (
                          <span className="text-muted-foreground"> @{friend.username}</span>
                        ) : null}
                      </span>
                    </label>
                  </li>
                )
              })}
            </ul>
          </div>
        ) : null}
        <div className="space-y-2">
          <Label htmlFor="person">Other nicknames (no account)</Label>
          <div className="flex gap-2">
            <Input
              id="person"
              value={personDraft}
              placeholder="Add a nickname, press enter"
              onChange={(event) => onDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault()
                  onAddPerson()
                }
              }}
            />
            <Button type="button" variant="outline" onClick={onAddPerson}>
              <Plus />
            </Button>
          </div>
          <div className="flex flex-wrap gap-2">
            {people.map((item) => (
              <Badge
                key={item}
                variant={item === profile.name ? "default" : "secondary"}
              >
                {item}
                {item !== profile.name ? (
                  <button
                    type="button"
                    className="ml-1"
                    onClick={() => onRemovePerson(item)}
                  >
                    ×
                  </button>
                ) : null}
              </Badge>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">
            You are on the roster automatically. Pick friends above or add nicknames
            for people without accounts.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="ghost" onClick={onBack}>
            Back
          </Button>
          <Button type="submit" disabled={busy || !canWrite}>
            Write the roster
          </Button>
          {!canWrite ? (
            <span className="text-xs text-stamp">
              {!tripName.trim()
                ? "Name the trip first."
                : "Add a friend or one more nickname."}
            </span>
          ) : null}
        </div>
        </form>
      </CardContent>
    </Card>
  )
}

function JoinTrip({
  code,
  busy,
  onCode,
  onFind,
  onBack,
}: {
  code: string
  busy: boolean
  onCode: (value: string) => void
  onFind: () => void
  onBack: () => void
}) {
  return (
    <Card className="max-w-xl">
      <CardHeader>
        <CardTitle className="font-heading text-3xl">Join a trip</CardTitle>
        <CardDescription>
          Enter the six-letter join code, or paste the invite link.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <form
          className="flex gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            if (!busy && code.trim().length >= 4) onFind()
          }}
        >
          <Input
            aria-label="Join code or invite link"
            value={code}
            placeholder="ABCDEF"
            className="font-mono tracking-widest"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            onChange={(event) => onCode(event.target.value)}
          />
          <Button type="submit" disabled={busy || code.trim().length < 4}>
            Find
          </Button>
        </form>
        <Button variant="ghost" onClick={onBack}>
          Back
        </Button>
      </CardContent>
    </Card>
  )
}
