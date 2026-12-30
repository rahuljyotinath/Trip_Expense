import { existsSync } from "node:fs"
import { postgresConfig } from "../src/lib/storage-mode"

/** Loads .env.local and .env for scripts run by hand. Variables that are already set win. */
export function loadEnv() {
  for (const file of [".env.local", ".env"]) {
    if (existsSync(file)) process.loadEnvFile(file)
  }
}

export function requirePostgresUrl() {
  const url = postgresConfig()
  if (url) return url
  console.error("Set POSTGRES_URL (or DATABASE_URL), for example in .env.local.")
  process.exit(1)
}
