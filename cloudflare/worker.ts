/** The Worker: the Next.js app that OpenNext builds, plus a Durable Object that hashes passwords. */
import { DurableObject } from "cloudflare:workers"
import app from "../.open-next/worker.js"
import { hashPasswordNow, verifyPasswordNow } from "../src/lib/auth-crypto"

export class PasswordDesk extends DurableObject {
  hash(password: string) {
    return hashPasswordNow(password)
  }

  verify(password: string, stored: string) {
    return verifyPasswordNow(password, stored)
  }
}

export default app
