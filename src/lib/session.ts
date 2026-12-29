import { cookies, headers } from "next/headers"
import { createSessionToken, readSession, sessionCookie } from "@/lib/auth-crypto"
import { readProfileById } from "@/lib/db"
import { HttpError } from "@/lib/http"
import type { Profile } from "@/lib/types"

/** Signs this device in and returns the token native clients keep. */
export async function startSession(profile: Profile) {
  const token = createSessionToken(profile.id, profile.sessionEpoch ?? 0)
  const jar = await cookies()
  jar.set(sessionCookie.name, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: sessionCookie.maxAge,
  })
  return token
}

export async function clearSession() {
  const jar = await cookies()
  jar.delete(sessionCookie.name)
}

/** The signed-in account, or null when signed out, deleted, or signed out everywhere. */
export async function currentProfile(): Promise<Profile | null> {
  const authorization = (await headers()).get("authorization")
  const bearer = authorization?.startsWith("Bearer ")
    ? readSession(authorization.slice("Bearer ".length).trim())
    : null
  const session = bearer ?? readSession((await cookies()).get(sessionCookie.name)?.value)
  if (!session) return null
  const profile = await readProfileById(session.profileId)
  if (!profile?.passwordHash) return null
  return (profile.sessionEpoch ?? 0) === session.epoch ? profile : null
}

export async function requireProfile(): Promise<Profile> {
  const profile = await currentProfile()
  if (!profile) throw new HttpError(401, "Sign in again.", "signed_out")
  return profile
}
