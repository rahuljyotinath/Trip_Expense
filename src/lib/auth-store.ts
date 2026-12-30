import { createHash, randomBytes } from "node:crypto"
import { getSql, storageMode } from "@/lib/db"
import { HttpError } from "@/lib/http"

export type AuthTokenKind = "verify_email" | "reset_password"

const TOKEN_MINUTES: Record<AuthTokenKind, number> = {
  verify_email: 60 * 24,
  reset_password: 60,
}

type StoredToken = { profileId: string; kind: AuthTokenKind; email: string; expiresAt: number }

/* Local development has no tables for these, so they live as long as the process. */
const localTokens = new Map<string, StoredToken>()
const localLimits = new Map<string, { start: number; count: number }>()

function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex")
}

/** Makes a one-use link token. Asking again cancels the earlier one. */
export async function issueAuthToken(profileId: string, kind: AuthTokenKind, email: string) {
  const token = randomBytes(32).toString("base64url")
  const expiresAt = Date.now() + TOKEN_MINUTES[kind] * 60_000
  if (storageMode() === "postgres") {
    const sql = getSql()
    await sql`DELETE FROM auth_tokens WHERE (profile_id = ${profileId} AND kind = ${kind}) OR expires_at < now()`
    await sql`
      INSERT INTO auth_tokens (token_hash, profile_id, kind, email, expires_at)
      VALUES (${hashToken(token)}, ${profileId}, ${kind}, ${email}, ${new Date(expiresAt)})
    `
  } else {
    for (const [key, row] of localTokens) {
      if (row.profileId === profileId && row.kind === kind) localTokens.delete(key)
    }
    localTokens.set(hashToken(token), { profileId, kind, email, expiresAt })
  }
  return token
}

/** Uses up a token. Returns null when it is unknown, used, or expired. */
export async function consumeAuthToken(token: string, kind: AuthTokenKind) {
  const hash = hashToken(token)
  if (storageMode() === "postgres") {
    const rows = await getSql()<{ profile_id: string; email: string }[]>`
      UPDATE auth_tokens SET used_at = now()
      WHERE token_hash = ${hash} AND kind = ${kind} AND used_at IS NULL AND expires_at > now()
      RETURNING profile_id, email
    `
    return rows[0] ? { profileId: rows[0].profile_id, email: rows[0].email } : null
  }
  const row = localTokens.get(hash)
  localTokens.delete(hash)
  if (!row || row.kind !== kind || row.expiresAt < Date.now()) return null
  return { profileId: row.profileId, email: row.email }
}

/** Counts one attempt and refuses once `max` is passed inside the window. */
export async function limitRate(key: string, max: number, windowMinutes: number) {
  let count: number
  if (storageMode() === "postgres") {
    const sql = getSql()
    const rows = await sql<{ count: number }[]>`
      INSERT INTO rate_limits AS r (key, window_start, count) VALUES (${key}, now(), 1)
      ON CONFLICT (key) DO UPDATE SET
        count = CASE WHEN r.window_start < now() - make_interval(mins => ${windowMinutes})
          THEN 1 ELSE r.count + 1 END,
        window_start = CASE WHEN r.window_start < now() - make_interval(mins => ${windowMinutes})
          THEN now() ELSE r.window_start END
      RETURNING count
    `
    count = rows[0]!.count
    if (Math.random() < 0.01) {
      await sql`DELETE FROM rate_limits WHERE window_start < now() - interval '1 day'`
    }
  } else {
    const row = localLimits.get(key)
    const fresh = !row || row.start < Date.now() - windowMinutes * 60_000
    const next = fresh ? { start: Date.now(), count: 1 } : { ...row, count: row.count + 1 }
    localLimits.set(key, next)
    count = next.count
  }
  if (count > max) {
    throw new HttpError(429, "Too many tries. Wait a few minutes and try again.", "rate_limited")
  }
}

export async function clearRate(key: string) {
  if (storageMode() === "postgres") await getSql()`DELETE FROM rate_limits WHERE key = ${key}`
  else localLimits.delete(key)
}

/** The caller's address. Vercel sets these headers itself, so a visitor cannot forge them there. */
export function clientIp(request: Request) {
  return (
    request.headers.get("x-real-ip")?.trim() ||
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "unknown"
  )
}
