import { hashPasswordNow, verifyPasswordNow } from "./auth-crypto"
import { cloudflare } from "./cloudflare"

const DESKS = 8

/**
 * Hashing is slow on purpose: about 40 ms of CPU, and a Worker on the free plan gets 10 ms. The
 * PasswordDesk Durable Object gets 30 seconds, so on Cloudflare the work is handed to one.
 */
function desk() {
  return cloudflare()?.env.PASSWORDS?.getByName(`desk-${Math.floor(Math.random() * DESKS)}`)
}

export async function hashPassword(password: string) {
  return (await desk()?.hash(password)) ?? hashPasswordNow(password)
}

export async function verifyPassword(password: string, stored: string) {
  return (await desk()?.verify(password, stored)) ?? verifyPasswordNow(password, stored)
}
