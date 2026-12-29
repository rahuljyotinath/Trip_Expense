"use client"

import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { useState } from "react"
import { AuthChrome } from "@/components/profile/auth-chrome"
import { AuthError } from "@/components/profile/auth-notice"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { errorText } from "@/lib/api-error"
import { resetPassword } from "@/lib/client-api"
import { MIN_PASSWORD } from "@/lib/profile-setup"

export function ResetPasswordPage() {
  const router = useRouter()
  const token = useSearchParams().get("token") ?? ""
  const [password, setPassword] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function onSubmit() {
    setBusy(true)
    setError(null)
    try {
      await resetPassword({ token, password })
      router.replace("/")
    } catch (failure) {
      setError(errorText(failure))
      setBusy(false)
    }
  }

  return (
    <AuthChrome title="Reset your password">
      <AuthError
        title="Could not change your password"
        message={token ? error : "This link is incomplete. Open it again from the email."}
      />
      <Card className="max-w-xl">
        <CardHeader>
          <CardTitle className="font-heading text-3xl">Choose a new password</CardTitle>
          <CardDescription>This signs you out on every other device.</CardDescription>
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
              <Label htmlFor="reset-password">New password</Label>
              <Input
                id="reset-password"
                type="password"
                value={password}
                autoComplete="new-password"
                onChange={(event) => setPassword(event.target.value)}
              />
              <p className="text-xs text-muted-foreground">At least {MIN_PASSWORD} characters.</p>
            </div>
            <Button
              type="submit"
              size="lg"
              disabled={busy || !token || password.length < MIN_PASSWORD}
            >
              Save and sign in
            </Button>
          </form>
        </CardContent>
      </Card>
      <Link
        href="/forgot-password"
        className="mt-4 inline-block text-sm underline underline-offset-4"
      >
        Send a new link
      </Link>
    </AuthChrome>
  )
}
