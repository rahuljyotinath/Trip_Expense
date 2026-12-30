/**
 * Copies a local JSON ledger into an empty Postgres database. Run `npm run db:migrate` first.
 *
 *   npm run db:import            reads data/store.json
 *   npm run db:import -- file    reads another file
 */
import { readFileSync } from "node:fs"
import { closeSql, getSql } from "../src/lib/db"
import { importStore } from "../src/lib/ledger-repository"
import { normalizeStore, type Store } from "../src/lib/types"
import { loadEnv, requirePostgresUrl } from "./env"

async function main() {
  loadEnv()
  requirePostgresUrl()
  const file = process.argv[2] ?? "data/store.json"
  const store = normalizeStore(JSON.parse(readFileSync(file, "utf8")) as Store)
  const sql = getSql()
  try {
    const [{ busy }] = await sql<{ busy: boolean }[]>`
      SELECT EXISTS (SELECT 1 FROM profiles) OR EXISTS (SELECT 1 FROM trips) AS busy
    `
    if (busy) throw new Error("This database already has accounts or trips. Nothing was imported.")
    await sql.begin((tx) => importStore(tx as unknown as typeof sql, store))
    console.log(`Imported ${store.profiles.length} accounts and ${store.groups.length} trips.`)
  } finally {
    await closeSql()
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
