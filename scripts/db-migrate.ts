/**
 * Brings the database up to date: runs every file in supabase/migrations once, in order.
 *
 *   npm run db:migrate
 *
 * On Vercel it runs during production builds only (--on-deploy), so a preview never changes the
 * live database. Everything happens in one transaction: it all applies, or nothing does.
 */
import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import postgres from "postgres"
import { importStore, type Sql } from "../src/lib/ledger-repository"
import { postgresJsOptions } from "../src/lib/postgres-connect"
import { postgresConfig } from "../src/lib/storage-mode"
import { normalizeStore, type Store } from "../src/lib/types"
import { loadEnv, requirePostgresUrl } from "./env"

const FOLDER = path.join(__dirname, "..", "supabase", "migrations")
const LOCK = 727_401

/** Trips from before the ledger had tables lived in one JSON row. Copies them over, once. */
async function copyOldLedger(tx: Sql) {
  const [{ busy }] = await tx<{ busy: boolean }[]>`
    SELECT EXISTS (SELECT 1 FROM profiles) OR EXISTS (SELECT 1 FROM trips) AS busy
  `
  if (busy) return
  const [row] = await tx<{ data: Store }[]>`SELECT data FROM ledger_store WHERE id = 'main'`
  if (!row) return
  const store = normalizeStore(row.data)
  await importStore(tx, store)
  console.log(`Copied ${store.profiles.length} accounts and ${store.groups.length} trips.`)
}

export async function migrate(url: string) {
  const sql = postgres(url, { ...postgresJsOptions(url), max: 1, onnotice: () => {} })
  try {
    await sql.begin(async (raw) => {
      const tx = raw as unknown as Sql
      await tx`SELECT pg_advisory_xact_lock(${LOCK})`
      await tx`
        CREATE TABLE IF NOT EXISTS schema_migrations (
          name text PRIMARY KEY,
          applied_at timestamptz NOT NULL DEFAULT now()
        )
      `
      await tx`ALTER TABLE schema_migrations ENABLE ROW LEVEL SECURITY`
      const rows = await tx<{ name: string }[]>`SELECT name FROM schema_migrations`
      const done = new Set(rows.map((row) => row.name))
      const files = readdirSync(FOLDER).filter((name) => name.endsWith(".sql")).sort()
      for (const name of files.filter((item) => !done.has(item))) {
        console.log(`Applying ${name}`)
        await tx.unsafe(readFileSync(path.join(FOLDER, name), "utf8"))
        await tx`INSERT INTO schema_migrations (name) VALUES (${name})`
      }
      await copyOldLedger(tx)
    })
    console.log("The database is up to date.")
  } finally {
    await sql.end({ timeout: 5 })
  }
}

async function main() {
  if (process.argv.includes("--on-deploy")) {
    if (process.env.VERCEL_ENV !== "production") {
      console.log("Not a production deploy, so the database is left alone.")
      return
    }
    if (!postgresConfig()) {
      console.warn("No database is configured, so there is nothing to migrate.")
      return
    }
  }
  loadEnv()
  await migrate(requirePostgresUrl())
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error)
    process.exit(1)
  })
}
