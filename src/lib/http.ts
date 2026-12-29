import { connection } from "next/server"
import { isPostgresPasswordAuthError, POSTGRES_DEPLOY_AUTH_MESSAGE } from "@/lib/postgres-connect"
import { storageMode } from "@/lib/storage-mode"

/** An error with a chosen status. Plain `Error`s thrown by operations are user-facing 400s. */
export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
    public extra?: Record<string, unknown>
  ) {
    super(message)
    this.name = "HttpError"
  }
}

export function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store" } })
}

const SERVER_TROUBLE = "Something went wrong on our side. Please try again."

/**
 * Rule failures are safe to show. Anything else (database, network, bug) is logged and
 * hidden, and gets a 5xx or 409 so the client keeps the change and retries it.
 */
export function fail(error: unknown) {
  if (error instanceof HttpError) {
    return json({ error: error.message, code: error.code, ...error.extra }, error.status)
  }
  if (error instanceof SyntaxError) return json({ error: "That request was not valid JSON." }, 400)
  const code = (error as { code?: unknown } | null)?.code
  if (error instanceof Error && error.constructor === Error && code === undefined) {
    if (/^sign in again/i.test(error.message)) return json({ error: error.message }, 401)
    return json({ error: error.message }, /not found/i.test(error.message) ? 404 : 400)
  }
  console.error("[api]", error)
  if (isPostgresPasswordAuthError(error)) {
    return json({ error: POSTGRES_DEPLOY_AUTH_MESSAGE, code: "unavailable" }, 503)
  }
  if (code === "23505") {
    return json({ error: "Someone changed this at the same moment. Try again.", code: "conflict" }, 409)
  }
  return json({ error: SERVER_TROUBLE, code: "server" }, 500)
}

/** Wraps a route handler with the storage check and error mapping every route needs. */
export function route<Context = unknown>(
  handler: (request: Request, context: Context) => Promise<Response>
) {
  return async (request: Request, context: Context) => {
    await connection()
    if (storageMode() === "unconfigured") {
      return json({ error: "This site has no database connected yet.", code: "unconfigured" }, 503)
    }
    try {
      return await handler(request, context)
    } catch (error) {
      return fail(error)
    }
  }
}

const MAX_BODY_BYTES = 2_000_000

export async function readBody<T extends object>(request: Request): Promise<T> {
  const text = await request.text()
  if (text.length > MAX_BODY_BYTES) throw new HttpError(413, "That is too large to send.")
  const body = JSON.parse(text) as unknown
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new HttpError(400, "That request was not valid.")
  }
  return body as T
}

export { text } from "@/lib/text"
