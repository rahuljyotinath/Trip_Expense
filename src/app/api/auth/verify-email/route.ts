import { confirmEmail } from "@/lib/auth-ops"
import { clientIp, consumeAuthToken, issueAuthToken, limitRate } from "@/lib/auth-store"
import { updateStore } from "@/lib/db"
import { HttpError, json, readBody, route, text } from "@/lib/http"
import { requireMail, sendVerifyEmail } from "@/lib/mailer"
import { requireProfile } from "@/lib/session"

/** With a token: confirms the email. Without one: sends a new link to the signed-in person. */
export const POST = route(async (request) => {
  const body = await readBody<{ token?: unknown }>(request)
  if (body.token !== undefined) {
    await limitRate(`verify:${clientIp(request)}`, 30, 60)
    const token = await consumeAuthToken(text(body.token), "verify_email")
    if (!token) throw new Error("That link has expired or was already used. Send a new one.")
    try {
      await updateStore({ profileIds: [token.profileId] }, (store) =>
        confirmEmail(store, token.profileId, token.email)
      )
    } catch (error) {
      if ((error as { constraint_name?: string }).constraint_name === "profiles_verified_email_idx") {
        throw new HttpError(400, "Another account has already confirmed this email.")
      }
      throw error
    }
    return json({ ok: true })
  }

  const profile = await requireProfile()
  requireMail()
  if (!profile.email) throw new Error("Add an email first.")
  if (profile.emailVerifiedAt) return json({ ok: true, alreadyVerified: true })
  await limitRate(`verify-send:${profile.id}`, 5, 60)
  await sendVerifyEmail(
    profile.email,
    await issueAuthToken(profile.id, "verify_email", profile.email)
  )
  return json({ ok: true })
})
