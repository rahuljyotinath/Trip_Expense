import type { Profile } from "@/lib/types"

/** True until the account has an email. It is the only way back in after a lost password. */
export function profileNeedsSetup(profile: Pick<Profile, "email">) {
  return !profile.email?.trim()
}

export const MIN_PASSWORD = 8
