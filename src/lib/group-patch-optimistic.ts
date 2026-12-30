import { commitGroupPatch, type PatchAnswer } from "@/lib/client-api"
import type { Group, PublicProfile } from "@/lib/types"

export function applyGroupPatchOptimistic(input: {
  group: Group
  profile: PublicProfile
  body: Record<string, unknown>
  onGroup: (next: Group) => void
  onError: (message: string | null) => void
  onBusy: (busy: boolean) => void
  onDone?: (answer?: PatchAnswer) => void
  /** Runs after changes the server had to answer, for lists that are not part of the trip. */
  refresh?: () => Promise<void>
}) {
  const { group, profile, body, onGroup, onError, onBusy, onDone, refresh } = input
  onBusy(true)
  onError(null)
  void commitGroupPatch(
    group,
    body,
    {
      onApplied: (next, answer) => {
        if (!answer?.preview) onGroup(next)
        onBusy(false)
        onDone?.(answer)
        if (answer && !answer.preview) void refresh?.().catch(() => {})
      },
      onError: (message) => {
        onError(message)
        onBusy(false)
      },
      onReconciled: onGroup,
    },
    profile
  )
}
