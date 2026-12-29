import assert from "node:assert/strict"
import { randomBytes } from "node:crypto"
import { readFileSync } from "node:fs"
import test, { after } from "node:test"
import postgres from "postgres"
import { migrate } from "../../scripts/db-migrate"

const adminUrl = process.env.TEST_POSTGRES_URL?.trim()
if (!adminUrl) throw new Error("Set TEST_POSTGRES_URL to a Postgres server for tests.")
const admin = postgres(adminUrl, { max: 1, onnotice: () => {} })
const made: string[] = []

async function emptyDatabase() {
  const name = `tripzy_test_${randomBytes(6).toString("hex")}`
  await admin.unsafe(`CREATE DATABASE ${name}`)
  made.push(name)
  const url = new URL(adminUrl!)
  url.pathname = `/${name}`
  return { url: url.href, sql: postgres(url.href, { max: 1, onnotice: () => {} }) }
}

after(async () => {
  for (const name of made) await admin.unsafe(`DROP DATABASE ${name} WITH (FORCE)`)
  await admin.end()
})

test("a new database gets every migration, and running it again changes nothing", async () => {
  const { url, sql } = await emptyDatabase()
  await migrate(url)
  await migrate(url)
  const rows = await sql`SELECT name FROM schema_migrations ORDER BY name`
  assert.ok(rows.length >= 4)
  const open = await sql`
    SELECT relname FROM pg_class JOIN pg_namespace n ON n.oid = relnamespace
    WHERE nspname = 'public' AND relkind = 'r' AND NOT relrowsecurity
  `
  assert.deepEqual([...open], [], "every table is closed to Supabase's public API")
  await sql.end()
})

test("a database from before this runner keeps its data", async () => {
  const { url, sql } = await emptyDatabase()
  for (const file of ["001_ledger_store", "002_relational_ledger"]) {
    await sql.unsafe(readFileSync(`supabase/migrations/${file}.sql`, "utf8"))
  }
  await sql`
    INSERT INTO profiles (id, username, password_hash, name, created_at)
    VALUES ('p1', 'old', 'x', 'Old', '2026-01-01')
  `
  await sql`
    INSERT INTO ledger_store (id, data) VALUES ('main', ${sql.json({ profiles: [], groups: [] })})
  `
  await migrate(url)
  const rows = await sql`SELECT username, upi_id, session_epoch FROM profiles`
  assert.deepEqual([...rows], [{ username: "old", upi_id: null, session_epoch: 0 }])
  await sql.end()
})
