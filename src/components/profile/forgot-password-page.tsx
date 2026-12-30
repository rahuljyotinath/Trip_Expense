"use client"

import Link from "next/link"
import { useState } from "react"
import { AuthChrome } from "@/components/profile/auth-chrome"
import { AuthDone, AuthError } from "@/components/profile/auth-notice"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { errorText } from "@/lib/api-error"
import { requestPasswordReset } from "@/lib/client-api"

export function ForgotPasswordPage() {
  const [identifier, setIdentifier] = useState("")
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function onSubmit() {
    setBusy(true)
    setError(null)
    try {
      await requestPasswordReset(identifier)
      setSent(true)
    } catch (failure) {
      setError(errorText(failure))
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthChrome title="Reset your password">
      <AuthError title="Could not send the link" message={error} />
      {sent ? (
        <AuthDone
          title="Check your email"
          message="If an account matches, we sent a link to the email on it. The link works for one hour."
        />
      ) : (
        <Card className="max-w-xl">
          <CardHeader>
            <CardTitle className="font-heading text-3xl">Forgot your password?</CardTitle>
            <CardDescription>We will email you a link to choose a new one.</CardDescription>
          </CardHeader>
          <CardContent>
            <form
              className="space-y-4"
              onSubmit={(event) => {
                event.preventDefault()
                void onSubmit()
              }}
            >
              <div className="space-y-2">
                <Label htmlFor="forgot-identifier">Username or email</Label>
                <Input
                  id="forgot-identifier"
                  value={identifier}
                  autoComplete="username"
                  onChange={(event) => setIdentifier(event.target.value)}
                />
              </div>
              <Button type="submit" size="lg" disabled={busy || !identifier.trim()}>
                Send the link
              </Button>
            </form>
          </CardContent>
        </Card>
      )}
      <Link href="/login" className="mt-4 inline-block text-sm underline underline-offset-4">
        Back to sign in
      </Link>
    </AuthChrome>
  )
}
