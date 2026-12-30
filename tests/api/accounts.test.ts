import assert from "node:assert/strict"
import test, { after, before } from "node:test"
import { openTrip, seatOf, startApp, type App } from "./harness"

let app: App
before(async () => {
  app = await startApp()
})
after(() => app.stop())

test("signing up twice with one username gives a clear answer", async () => {
  await app.person("dupe")
  const again = await app.visitor().post("/api/auth/signup", {
    username: "DUPE",
    password: "password123",
  })
  assert.equal(again.status, 400)
  assert.match(again.body.error!, /taken/)
})

test("two people racing for one username: one wins, one is told", async () => {
  const answers = await Promise.all(
    [0, 1, 2].map(() =>
      app.visitor().post("/api/auth/signup", { username: "racer", password: "password123" })
    )
  )
  assert.deepEqual(answers.map((item) => item.status).sort(), [200, 400, 400])
})

test("signed-out requests get 401, and answers never carry the password hash", async () => {
  const stranger = app.visitor()
  for (const path of ["/api/groups?code=ABCDEF", "/api/contacts", "/api/trip-invites"]) {
    assert.equal((await stranger.get(path)).status, 401, path)
  }
  const ana = await app.person("ana")
  const session = await ana.get("/api/auth/session")
  assert.equal(session.body.profile.username, "ana")
  assert.equal(JSON.stringify(session.body).includes("scrypt"), false)
})

test("guessing a password is cut off, without locking the owner out", async () => {
  const owner = await app.person("target")
  const guesser = app.visitor()
  const statuses: number[] = []
  for (let i = 0; i < 12; i += 1) {
    const { status } = await guesser.post("/api/auth/login", {
      username: "target",
      password: `guess-${i}`,
    })
    statuses.push(status)
  }
  assert.equal(statuses.at(-1), 429)
  const login = await owner.post("/api/auth/login", {
    username: "target",
    password: "password123",
  })
  assert.equal(login.status, 200)
})

test("a forgotten password is reset by email, once, and signs out other devices", async () => {
  const lee = await app.person("lee")
  await lee.patch("/api/profile", { email: "lee@example.com" })
  const device = app.visitor()
  assert.equal(
    (await device.post("/api/auth/forgot-password", { identifier: "lee" })).status,
    200
  )
  const token = await app.mailToken("lee@example.com", /reset/i)

  const short = await device.post("/api/auth/reset-password", { token, password: "short" })
  assert.equal(short.status, 400)
  const reset = await device.post("/api/auth/reset-password", { token, password: "brand-new-1" })
  assert.equal(reset.status, 200)
  assert.equal((await device.get("/api/auth/session")).body.profile.username, "lee")
  assert.equal((await lee.get("/api/auth/session")).body.profile, null)

  const again = await device.post("/api/auth/reset-password", { token, password: "brand-new-2" })
  assert.equal(again.status, 400)
  const old = await app.visitor().post("/api/auth/login", {
    username: "lee",
    password: "password123",
  })
  assert.notEqual(old.status, 200)
})

test("asking for a reset does not say whether an account exists", async () => {
  const known = await app.person("known")
  await known.patch("/api/profile", { email: "known@example.com" })
  const a = await app.visitor().post("/api/auth/forgot-password", { identifier: "known" })
  const b = await app.visitor().post("/api/auth/forgot-password", { identifier: "nobody" })
  assert.deepEqual([a.status, a.body], [b.status, b.body])
})

test("changing the password keeps this device in and signs the others out", async () => {
  const kim = await app.person("kim")
  const phone = app.visitor()
  await phone.post("/api/auth/login", { username: "kim", password: "password123" })
  const changed = await kim.post("/api/auth/change-password", {
    currentPassword: "password123",
    newPassword: "another-pass-1",
  })
  assert.equal(changed.status, 200)
  assert.ok((await kim.get("/api/auth/session")).body.profile)
  assert.equal((await phone.get("/api/auth/session")).body.profile, null)
})

test("only one account can confirm an email", async () => {
  const first = await app.person("first")
  const second = await app.person("second")
  assert.equal((await app.confirmEmail(first, "shared@example.com")).status, 200)
  app.mails.length = 0
  const clash = await app.confirmEmail(second, "shared@example.com")
  assert.equal(clash.status, 400)
  assert.match(clash.body.error!, /already confirmed/)
})

test("deleting an account needs the password, wipes it, and leaves shared trips working", async () => {
  const gone = await app.person("gone")
  await gone.patch("/api/profile", { email: "gone@example.com", phone: "9876543210" })
  const friend = await app.person("staying")
  await gone.post("/api/contacts", { query: "@staying" })
  const group = await openTrip(gone, [{ name: "Stay", profileId: friend.id }])

  const wrong = await gone.call("DELETE", "/api/profile", { password: "nope" })
  assert.equal(wrong.status, 400)
  const done = await gone.call("DELETE", "/api/profile", { password: "password123" })
  assert.equal(done.status, 200)

  const [row] = await app.sql`SELECT name, email, phone, password_hash FROM profiles WHERE id = ${gone.id}`
  assert.deepEqual({ ...row }, { name: "Deleted account", email: null, phone: null, password_hash: "" })
  const left = await friend.get(`/api/groups/${group.id}`)
  assert.equal(left.status, 200)
  assert.equal(left.body.group.createdByProfileId, friend.id)
  assert.equal(seatOf(left.body.group, "Stay").profileId, friend.id)
})
