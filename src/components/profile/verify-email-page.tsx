"use client"

import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { useState } from "react"
import { AuthChrome } from "@/components/profile/auth-chrome"
import { AuthDone, AuthError } from "@/components/profile/auth-notice"
import { Button } from "@/components/ui/button"
import { errorText } from "@/lib/api-error"
import { confirmEmail } from "@/lib/client-api"

/** Needs a tap: mail scanners open links, and that must not use up the token. */
export function VerifyEmailPage() {
  const token = useSearchParams().get("token") ?? ""
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function onConfirm() {
    setBusy(true)
    setError(null)
    try {
      await confirmEmail(token)
      setDone(true)
    } catch (failure) {
      setError(errorText(failure))
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthChrome title="Confirm your email">
      <AuthError
        title="Could not confirm your email"
        message={token ? error : "This link is incomplete. Open it again from the email."}
      />
      {done ? (
        <AuthDone
          title="Email confirmed"
          message="Trip invites sent to this address now reach you, and you can use it to reset your password."
        />
      ) : (
        <Button size="lg" disabled={busy || !token} onClick={() => void onConfirm()}>
          Confirm my email
        </Button>
      )}
      <Link href="/" className="mt-4 block text-sm underline underline-offset-4">
        Open Tripzy
      </Link>
    </AuthChrome>
  )
}
