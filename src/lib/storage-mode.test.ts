import assert from "node:assert/strict"
import test from "node:test"
import { storageMode } from "./storage-mode"

function restore(name: string, value: string | undefined) {
  if (value === undefined) delete process.env[name]
  else process.env[name] = value
}

test("storageMode is postgres when POSTGRES_URL is set", () => {
  const previous = {
    postgres: process.env.POSTGRES_URL,
    database: process.env.DATABASE_URL,
  }
  process.env.POSTGRES_URL = "postgres://example"
  try {
    assert.equal(storageMode(), "postgres")
  } finally {
    restore("POSTGRES_URL", previous.postgres)
    restore("DATABASE_URL", previous.database)
  }
})

test("on a Worker, only the Hyperdrive binding counts", () => {
  const scope = globalThis as Record<symbol, unknown>
  const key = Symbol.for("__cloudflare-context__")
  const previous = process.env.POSTGRES_URL
  process.env.POSTGRES_URL = "postgres://example"
  try {
    scope[key] = { env: {}, ctx: {} }
    assert.equal(storageMode(), "unconfigured")
    scope[key] = { env: { HYPERDRIVE: { connectionString: "postgres://example" } }, ctx: {} }
    assert.equal(storageMode(), "postgres")
  } finally {
    delete scope[key]
    restore("POSTGRES_URL", previous)
  }
})

test("storageMode is local without postgres", () => {
  const previous = {
    postgres: process.env.POSTGRES_URL,
    database: process.env.DATABASE_URL,
  }
  delete process.env.POSTGRES_URL
  delete process.env.DATABASE_URL
  try {
    assert.equal(storageMode(), "local")
  } finally {
    restore("POSTGRES_URL", previous.postgres)
    restore("DATABASE_URL", previous.database)
  }
})
