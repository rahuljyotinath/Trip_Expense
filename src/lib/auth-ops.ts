import { MIN_PASSWORD } from "@/lib/profile-setup"
import { hashPassword, verifyPassword } from "@/lib/auth-crypto"
import { validateUpiId } from "@/lib/upi"
import { nowIso, uid } from "@/lib/ids"
import type { Profile, Store } from "@/lib/types"


const USERNAME_RE = /^[a-zA-Z0-9._-]{2,40}$/

export function normalizeUsername(raw: string) {
  return raw.trim().toLowerCase()
}

export function validateUsername(raw: string) {
  const username = normalizeUsername(raw)
  if (!USERNAME_RE.test(username)) {
    throw new Error("Username: 2–40 characters, letters, numbers, . _ - only.")
  }
  return username
}

function validatePassword(raw: string) {
  if (raw.length < MIN_PASSWORD) {
    throw new Error(`Password must be at least ${MIN_PASSWORD} characters.`)
  }
  if (raw.length > 200) throw new Error("Password is too long.")
  return raw
}

function cleanDisplayName(raw: string | undefined, fallback: string) {
  const name = (raw ?? "").replace(/\s+/g, " ").trim()
  if (!name) return fallback
  if (name.length > 40) throw new Error("Display name: 1–40 characters.")
  return name
}

export function findProfileByUsername(store: Store, rawUsername: string) {
  const username = normalizeUsername(rawUsername)
  return (
    store.profiles.find((item) => normalizeUsername(item.username) === username) ??
    null
  )
}

export function signUp(
  store: Store,
  input: { username: string; password: string; name?: string }
) {
  const username = validateUsername(input.username)
  validatePassword(input.password)
  if (findProfileByUsername(store, username)) {
    throw new Error("That username is taken.")
  }
  const name = cleanDisplayName(input.name, username)
  const profile: Profile = {
    id: uid("p"),
    username,
    passwordHash: hashPassword(input.password),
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

export function logIn(
  store: Store,
  input: { username: string; password: string }
) {
  const username = normalizeUsername(input.username)
  const profile = findProfileByUsername(store, username)
  return { store, profile: assertProfilePassword(profile, input.password) }
}

/** Login when the profile row is already loaded (indexed DB lookup). */
export function logInWithProfile(
  profile: Profile | null,
  input: { username: string; password: string }
) {
  normalizeUsername(input.username)
  return { profile: assertProfilePassword(profile, input.password) }
}

function assertProfilePassword(profile: Profile | null, password: string) {
  if (!profile || !profile.passwordHash) {
    // Take as long as a real check, so timing does not reveal which usernames exist.
    hashPassword(password)
    throw new Error("Unknown username or wrong password.")
  }
  if (!verifyPassword(password, profile.passwordHash)) {
    throw new Error("Unknown username or wrong password.")
  }
  return profile
}

export function profileFromId(store: Store, profileId: string): Profile | null {
  const profile = store.profiles.find((item) => item.id === profileId)
  return profile ?? null
}

function cleanOptionalContact(raw: string | undefined | null) {
  const value = (raw ?? "").trim()
  return value ? value : null
}

export function validateContactEmail(raw: string) {
  const email = raw.trim()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error("Enter a valid email address.")
  }
  if (email.length > 120) throw new Error("Email is too long.")
  return email
}

export function validateContactPhone(raw: string) {
  const phone = raw.trim()
  const digits = phone.replace(/\D/g, "")
  if (digits.length < 10) {
    throw new Error("Enter a valid phone number (at least 10 digits).")
  }
  if (phone.length > 20) throw new Error("Phone number is too long.")
  return phone
}

export function updateProfile(
  store: Store,
  input: {
    profileId: string
    name?: string
    email?: string | null
    phone?: string | null
    upiId?: string | null
  }
) {
  const index = store.profiles.findIndex((item) => item.id === input.profileId)
  if (index === -1) throw new Error("Profile not found.")
  const current = store.profiles[index]!
  const name =
    input.name !== undefined
      ? cleanDisplayName(input.name, current.username)
      : current.name
  let email = input.email !== undefined ? cleanOptionalContact(input.email) : current.email
  let phone = input.phone !== undefined ? cleanOptionalContact(input.phone) : current.phone
  if (input.email !== undefined && email) {
    email = validateContactEmail(email)
  }
  if (input.phone !== undefined && phone) {
    phone = validateContactPhone(phone)
  }
  if (input.email !== undefined && !email) {
    throw new Error("Email is required.")
  }
  const upiId =
    input.upiId !== undefined
      ? validateUpiId(input.upiId)
      : current.upiId ?? null
  const sameEmail = email?.toLowerCase() === current.email?.toLowerCase()
  const emailVerifiedAt = sameEmail ? current.emailVerifiedAt : null
  const profile: Profile = { ...current, name, email, phone, upiId, emailVerifiedAt }
  const profiles = store.profiles.slice()
  profiles[index] = profile
  return { store: { ...store, profiles }, profile }
}

export function changePassword(
  store: Store,
  input: { profileId: string; currentPassword: string; newPassword: string }
) {
  const current = store.profiles.find((item) => item.id === input.profileId)
  if (!current) throw new Error("Profile not found.")
  if (!verifyPassword(input.currentPassword, current.passwordHash)) {
    throw new Error("Your current password is not right.")
  }
  return setPassword(store, current.id, input.newPassword)
}

/** Sets a password and signs out every device that was using the old one. */
export function setPassword(store: Store, profileId: string, password: string) {
  validatePassword(password)
  return replaceProfile(store, profileId, (current) => ({
    ...current,
    passwordHash: hashPassword(password),
    sessionEpoch: (current.sessionEpoch ?? 0) + 1,
  }))
}

/** Marks the email as proven, unless it was changed after the link was sent. */
export function confirmEmail(store: Store, profileId: string, email: string) {
  return replaceProfile(store, profileId, (current) => {
    if (current.email?.trim().toLowerCase() !== email.trim().toLowerCase()) {
      throw new Error("That link was for an older email address. Send a new one.")
    }
    return { ...current, emailVerifiedAt: current.emailVerifiedAt ?? nowIso() }
  })
}

function replaceProfile(store: Store, profileId: string, change: (current: Profile) => Profile) {
  const current = store.profiles.find((item) => item.id === profileId)
  if (!current) throw new Error("Profile not found.")
  const profile = change(current)
  return {
    store: {
      ...store,
      profiles: store.profiles.map((item) => (item.id === profileId ? profile : item)),
    },
    profile,
  }
}
