/**
 * Deletes the trips that `npm run qa:seed` made.
 *
 *   npm run qa:purge -- --dry-run    only lists them
 *   npm run qa:purge
 */
import { closeSql, getSql } from "../src/lib/db"
import { loadEnv, requirePostgresUrl } from "./env"
import { QA_PREFIX } from "./qa-prefix"

async function main() {
  loadEnv()
  requirePostgresUrl()
  const sql = getSql()
  try {
    const like = `${QA_PREFIX.replace(/[\\%_]/g, "\\$&")}%`
    const rows = await sql<{ id: string; name: string }[]>`
      SELECT id, name FROM trips WHERE name LIKE ${like}
    `
    if (rows.length === 0) return console.log("No QA trips to remove.")
    const dryRun = process.argv.includes("--dry-run")
    console.log(dryRun ? "Would remove:" : "Removing:", rows)
    if (!dryRun) await sql`DELETE FROM trips WHERE id = ANY(${rows.map((row) => row.id)})`
  } finally {
    await closeSql()
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
