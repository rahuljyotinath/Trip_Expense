import { getCloudflareContext } from "@opennextjs/cloudflare"

type PasswordDesk = {
  hash(password: string): Promise<string>
  verify(password: string, stored: string): Promise<boolean>
}

type Bindings = {
  HYPERDRIVE?: { connectionString: string }
  PASSWORDS?: { getByName(name: string): PasswordDesk }
}

/** What Cloudflare gives this request, or null under `next dev`, scripts and unit tests. */
export function cloudflare(): { env: Bindings; ctx: object } | null {
  try {
    const { env, ctx } = getCloudflareContext()
    return { env: env as Bindings, ctx }
  } catch {
    return null
  }
}
