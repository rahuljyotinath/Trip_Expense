import { after } from "next/server"
import { clientIp, issueAuthToken, limitRate } from "@/lib/auth-store"
import { readProfileByUsername, readProfilesByEmail } from "@/lib/db"
import { json, readBody, route, text } from "@/lib/http"
import { requireMail, sendPasswordReset } from "@/lib/mailer"

/** Always answers the same way, so it does not reveal who has an account. */
export const POST = route(async (request) => {
  requireMail()
  const body = await readBody<{ identifier?: unknown }>(request)
  const identifier = text(body.identifier).trim().toLowerCase().slice(0, 200)
  if (!identifier) throw new Error("Enter your username or email.")
  await limitRate(`forgot:${clientIp(request)}`, 20, 60)
  await limitRate(`forgot-id:${identifier}`, 5, 60)
  // Runs once the answer is out, so how long it takes says nothing either.
  after(() => sendLinks(identifier))
  return json({ ok: true })
})

async function sendLinks(identifier: string) {
  const isEmail = identifier.includes("@") && !identifier.startsWith("@")
  const single = isEmail ? null : await readProfileByUsername(identifier.replace(/^@/, ""))
  const matches = isEmail ? await readProfilesByEmail(identifier) : single ? [single] : []
  // Once someone has proven an email is theirs, only their account can be reset through it.
  const verified = matches.filter((item) => item.emailVerifiedAt)
  for (const profile of verified.length > 0 ? verified : matches) {
    if (!profile.email || !profile.passwordHash) continue
    try {
      const token = await issueAuthToken(profile.id, "reset_password", profile.email)
      await sendPasswordReset(profile.email, profile.username, token)
    } catch (error) {
      console.error("[auth] reset email failed", error)
    }
  }
}
