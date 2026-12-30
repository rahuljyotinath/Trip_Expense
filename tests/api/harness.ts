/**
 * Runs the built Worker, in the same runtime Cloudflare uses, against a real Postgres. Each test file gets its own empty database, its own
 * servers, and a fake mail service.
 *
 *   NEXT_PUBLIC_APP_URL=https://tripzy.test npm run cf:build
 *   TEST_POSTGRES_URL=postgres://postgres:postgres@localhost:5432/postgres npm run test:api
 */
import { spawn, type ChildProcess } from "node:child_process"
import { randomBytes } from "node:crypto"
import { existsSync, mkdtempSync, rmSync } from "node:fs"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import path from "node:path"
import postgres from "postgres"
import { migrate } from "../../scripts/db-migrate"
import type { Group } from "../../src/lib/types"

export type Mail = { to: string; subject: string; text: string }
export type Answer = {
  status: number
  body: {
    error?: string
    code?: string
    group: Group
    preview?: boolean
    [key: string]: any // eslint-disable-line @typescript-eslint/no-explicit-any
  }
}

function freePort() {
  return new Promise<number>((resolve) => {
    const probe = createServer().listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as AddressInfo
      probe.close(() => resolve(port))
    })
  })
}

async function until<T>(what: string, check: () => Promise<T | null | undefined | false>) {
  for (let i = 0; i < 400; i += 1) {
    const value = await check()
    if (value) return value
    await new Promise((resolve) => setTimeout(resolve, 150))
  }
  throw new Error(`Timed out waiting for ${what}.`)
}

export async function startApp({ servers = 1 } = {}) {
  const adminUrl = process.env.TEST_POSTGRES_URL?.trim()
  if (!adminUrl) throw new Error("Set TEST_POSTGRES_URL to a Postgres server for tests.")
  if (!existsSync(".open-next/worker.js")) throw new Error("Run `npm run cf:build` first.")

  const database = `tripzy_test_${randomBytes(6).toString("hex")}`
  const admin = postgres(adminUrl, { max: 1, onnotice: () => {} })
  await admin.unsafe(`CREATE DATABASE ${database}`)
  const url = new URL(adminUrl)
  url.pathname = `/${database}`
  await migrate(url.href)
  const sql = postgres(url.href, { max: 2, onnotice: () => {} })

  const mails: Mail[] = []
  const mailServer = createServer(async (request, response) => {
    let raw = ""
    for await (const chunk of request) raw += chunk
    mails.push(JSON.parse(raw) as Mail)
    response.end("{}")
  })
  await new Promise<void>((resolve) => mailServer.listen(0, "127.0.0.1", resolve))

  const children: ChildProcess[] = []
  const scratch = mkdtempSync(path.join(tmpdir(), "tripzy-worker-"))
  const origins: string[] = []
  const settings = {
    SESSION_SECRET: "test-secret-test-secret-test-secret-00",
    RESEND_API_KEY: "test",
    EMAIL_FROM: "Tripzy <test@tripzy.test>",
    RESEND_API_URL: `http://127.0.0.1:${(mailServer.address() as AddressInfo).port}`,
  }
  for (let i = 0; i < servers; i += 1) {
    const port = await freePort()
    children.push(
      spawn(
        process.execPath,
        [
          "node_modules/wrangler/bin/wrangler.js",
          "dev",
          "--ip=127.0.0.1",
          `--port=${port}`,
          "--inspector-port=0",
          `--persist-to=${path.join(scratch, String(i))}`,
          ...Object.entries(settings).flatMap(([key, value]) => ["--var", `${key}:${value}`]),
        ],
        {
          stdio: ["ignore", "ignore", process.env.TEST_VERBOSE ? "inherit" : "ignore"],
          env: {
            ...process.env,
            CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE: url.href,
            WRANGLER_SEND_METRICS: "false",
          },
        }
      )
    )
    origins.push(`http://127.0.0.1:${port}`)
  }

  async function stop() {
    children.forEach((child) => child.kill())
    mailServer.close()
    await sql.end()
    await admin.unsafe(`DROP DATABASE ${database} WITH (FORCE)`)
    await admin.end()
    rmSync(scratch, { recursive: true, force: true })
  }

  await Promise.all(
    origins.map((origin) =>
      until("the server", async () => {
        const health = await fetch(`${origin}/api/health`).catch(() => null)
        return health?.ok && ((await health.json()) as { connected: boolean }).connected
      })
    )
  )

  let visitors = 0

  /** One browser: its own cookies and its own address. */
  function visitor(server = 0) {
    let cookie = ""
    visitors += 1
    const ip = `10.0.${Math.floor(visitors / 250)}.${(visitors % 250) + 1}`
    async function call(method: string, path: string, body?: unknown): Promise<Answer> {
      const response = await fetch(origins[server]! + path, {
        method,
        headers: { "Content-Type": "application/json", "cf-connecting-ip": ip, cookie },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      for (const line of response.headers.getSetCookie()) cookie = line.split(";")[0]!
      return { status: response.status, body: await response.json() }
    }
    return {
      call,
      get: (path: string) => call("GET", path),
      post: (path: string, body: unknown = {}) => call("POST", path, body),
      patch: (path: string, body: unknown) => call("PATCH", path, body),
      /** The same signed-in person, talking to another server. */
      on(other: number) {
        const twin = visitor(other)
        twin.useCookie(cookie)
        return twin
      },
      useCookie(value: string) {
        cookie = value
      },
    }
  }

  async function person(username: string, name = username) {
    const browser = visitor()
    const { status, body } = await browser.post("/api/auth/signup", {
      username,
      password: "password123",
      name,
    })
    if (status !== 200) throw new Error(`Sign up failed: ${body.error}`)
    return { ...browser, id: body.profile.id as string, username, name }
  }

  /** Waits for a mail and returns the token in its link. */
  async function mailToken(to: string, subject: RegExp) {
    const mail = await until(`mail to ${to}`, async () =>
      mails.findLast((item) => item.to === to && subject.test(item.subject))
    )
    return new URL(mail.text.match(/https?:\/\/\S+/)![0]).searchParams.get("token") ?? ""
  }

  async function confirmEmail(who: Awaited<ReturnType<typeof person>>, email: string) {
    await who.patch("/api/profile", { email })
    await who.post("/api/auth/verify-email")
    return who.post("/api/auth/verify-email", { token: await mailToken(email, /confirm/i) })
  }

  return { stop, sql, mails, visitor, person, mailToken, confirmEmail }
}

export type App = Awaited<ReturnType<typeof startApp>>
export type Person = Awaited<ReturnType<App["person"]>>

export async function openTrip(owner: Person, roster: unknown[] = [{ name: "Friend" }]) {
  const { status, body } = await owner.post("/api/groups", { name: "Goa", roster })
  if (status !== 200) throw new Error(`Opening a trip failed: ${body.error}`)
  return body.group
}

export function seatOf(group: Group, name: string) {
  const seat = group.members.find((item) => item.name === name)
  if (!seat) throw new Error(`${name} is not on the trip.`)
  return seat
}

export function spendBody(group: Group, extra: Record<string, unknown> = {}) {
  return {
    action: "add-expense",
    date: "2026-03-02",
    amount: 100,
    reason: "Dinner",
    paidByMemberId: group.members[0]!.id,
    participantIds: group.members.map((item) => item.id),
    split: "equal",
    ...extra,
  }
}
