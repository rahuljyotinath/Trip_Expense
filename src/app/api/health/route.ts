import { connection } from "next/server"
import { resolveSessionSecret } from "@/lib/auth-crypto"
import { probePostgres, storageMode } from "@/lib/db"
import { json } from "@/lib/http"
import { mailReady } from "@/lib/mailer"

function sessionReady() {
  try {
    resolveSessionSecret()
    return true
  } catch {
    return false
  }
}

/** Public, so it says what works and nothing about how many people use the app. */
export async function GET() {
  await connection()
  const mode = storageMode()
  const connected = mode === "postgres" ? (await probePostgres()).connected : mode === "local"
  const warning =
    mode === "unconfigured"
      ? "This site has no database connected yet."
      : connected
        ? null
        : "Tripzy cannot reach its database right now."
  return json({ mode, connected, warning, sessionReady: sessionReady(), mailReady: mailReady() })
}
