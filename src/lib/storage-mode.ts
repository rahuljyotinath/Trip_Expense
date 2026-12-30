import { cloudflare } from "./cloudflare"
import type { StorageMode } from "./types"

/** The Postgres address for scripts and local runs. On Cloudflare the app goes through Hyperdrive. */
export function postgresConfig() {
  const url =
    process.env.POSTGRES_URL?.trim() ||
    process.env.DATABASE_URL?.trim()
  return url || null
}

export function storageMode(): StorageMode {
  const worker = cloudflare()
  if (worker) return worker.env.HYPERDRIVE ? "postgres" : "unconfigured"
  return postgresConfig() ? "postgres" : "local"
}
