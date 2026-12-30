import assert from "node:assert/strict"
import test from "node:test"
import { hashPasswordNow } from "./auth-crypto"
import {
  logIn,
  signUp,
  updateProfile,
  changePassword,
  confirmEmail,
} from "./auth-ops"
import { profileNeedsSetup } from "./profile-setup"
import { emptyStore, publicProfile } from "./types"

test("signUp and logIn", async () => {
  const { profile } = signUp(emptyStore(), {
    username: "Alex",
    passwordHash: hashPasswordNow("password123"),
    name: "Alex M",
  })
  assert.equal(profile.username, "alex")
  assert.equal("passwordHash" in publicProfile(profile), false)
  assert.equal((await logIn(profile, "password123")).id, profile.id)
  await assert.rejects(logIn(profile, "wrongpass"), /wrong password/)
  await assert.rejects(logIn(null, "password123"), /wrong password/)
})

test("signUp rejects duplicate username", () => {
  const first = signUp(emptyStore(), { username: "sam", passwordHash: hashPasswordNow("password123") })
  assert.throws(() =>
    signUp(first.store, { username: "Sam", passwordHash: hashPasswordNow("otherpass99") })
  )
})

test("updateProfile changes display and contact fields", () => {
  const created = signUp(emptyStore(), { username: "lee", passwordHash: hashPasswordNow("password123") })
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
  const { store, profile } = signUp(emptyStore(), { username: "sam", passwordHash: hashPasswordNow("password123") })
  assert.equal(profileNeedsSetup(profile), true)
  const { profile: withEmail } = updateProfile(store, {
    profileId: profile.id,
    email: "sam@example.com",
  })
  assert.equal(profileNeedsSetup(withEmail), false)
})

test("a new email has to be confirmed again", () => {
  const created = signUp(emptyStore(), { username: "sam", passwordHash: hashPasswordNow("password123") })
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

test("changing the password needs the hash that was checked, and ends other sessions", async () => {
  const { store, profile } = signUp(emptyStore(), {
    username: "sam",
    passwordHash: hashPasswordNow("password123"),
  })
  const input = { profileId: profile.id, passwordHash: hashPasswordNow("a-new-password") }
  assert.throws(() => changePassword(store, { ...input, checkedHash: "older" }), /just changed/)
  const changed = changePassword(store, { ...input, checkedHash: profile.passwordHash })
  assert.equal(changed.profile.sessionEpoch, (profile.sessionEpoch ?? 0) + 1)
  await assert.rejects(logIn(changed.profile, "password123"))
})
