import assert from "node:assert/strict"
import test from "node:test"
import {
  logIn,
  logInWithProfile,
  signUp,
  updateProfile,
  changePassword,
  confirmEmail,
} from "./auth-ops"
import { profileNeedsSetup } from "./profile-setup"
import { emptyStore, publicProfile } from "./types"

test("signUp and logIn", () => {
  let store = emptyStore()
  const created = signUp(store, {
    username: "Alex",
    password: "password123",
    name: "Alex M",
  })
  store = created.store
  assert.equal(created.profile.username, "alex")
  assert.ok(created.profile.passwordHash.startsWith("scrypt$"))
  assert.equal("passwordHash" in publicProfile(created.profile), false)

  const session = logIn(store, {
    username: "alex",
    password: "password123",
  })
  assert.equal(session.profile.id, created.profile.id)
})

test("signUp rejects duplicate username", () => {
  const first = signUp(emptyStore(), { username: "sam", password: "password123" })
  assert.throws(() =>
    signUp(first.store, { username: "Sam", password: "otherpass99" })
  )
})

test("updateProfile changes display and contact fields", () => {
  const created = signUp(emptyStore(), { username: "lee", password: "password123" })
  const updated = updateProfile(created.store, {
    profileId: created.profile.id,
    name: "Lee Park",
    email: "lee@example.com",
    phone: "+91 9876543210",
  })
  assert.equal(updated.profile.name, "Lee Park")
  assert.equal(updated.profile.email, "lee@example.com")
  assert.equal(profileNeedsSetup(updated.profile), false)
})

test("an account needs setup until it has an email", () => {
  const { store, profile } = signUp(emptyStore(), { username: "sam", password: "password123" })
  assert.equal(profileNeedsSetup(profile), true)
  const { profile: withEmail } = updateProfile(store, {
    profileId: profile.id,
    email: "sam@example.com",
  })
  assert.equal(profileNeedsSetup(withEmail), false)
})

test("a new email has to be confirmed again", () => {
  const created = signUp(emptyStore(), { username: "sam", password: "password123" })
  const id = created.profile.id
  const saved = updateProfile(created.store, { profileId: id, email: "sam@example.com" })
  const confirmed = confirmEmail(saved.store, id, "sam@example.com")
  assert.ok(confirmed.store.profiles[0]?.emailVerifiedAt)
  const same = updateProfile(confirmed.store, { profileId: id, name: "Sam", email: "sam@example.com" })
  assert.ok(same.profile.emailVerifiedAt)
  const changed = updateProfile(same.store, { profileId: id, email: "other@example.com" })
  assert.equal(changed.profile.emailVerifiedAt ?? null, null)
  assert.throws(() => confirmEmail(changed.store, id, "sam@example.com"))
})

test("changing the password needs the old one and ends other sessions", () => {
  const { store, profile } = signUp(emptyStore(), { username: "sam", password: "password123" })
  const input = { profileId: profile.id, newPassword: "a-new-password" }
  assert.throws(() => changePassword(store, { ...input, currentPassword: "wrong" }))
  const changed = changePassword(store, { ...input, currentPassword: "password123" })
  assert.equal(changed.profile.sessionEpoch, (profile.sessionEpoch ?? 0) + 1)
  assert.throws(() => logIn(changed.store, { username: "sam", password: "password123" }))
})

test("logIn rejects wrong password", () => {
  const created = signUp(emptyStore(), { username: "jane", password: "password123" })
  assert.throws(() =>
    logIn(created.store, { username: "jane", password: "wrongpass" })
  )
})

test("logInWithProfile matches logIn for loaded row", () => {
  const created = signUp(emptyStore(), { username: "jane", password: "password123" })
  const session = logInWithProfile(created.profile, {
    username: "jane",
    password: "password123",
  })
  assert.equal(session.profile.id, created.profile.id)
})

test("logIn works with profiles-only store shape", () => {
  const created = signUp(emptyStore(), { username: "pat", password: "password123" })
  const profilesOnly = { profiles: created.store.profiles, groups: [] }
  const session = logIn(profilesOnly, {
    username: "pat",
    password: "password123",
  })
  assert.equal(session.profile.id, created.profile.id)
})
