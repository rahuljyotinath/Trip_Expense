"use client"

import { useState } from "react"
import { AuthDone, AuthError } from "@/components/profile/auth-notice"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { errorText } from "@/lib/api-error"
import { changePassword, deleteAccount, sendEmailVerification } from "@/lib/client-api"
import { MIN_PASSWORD } from "@/lib/profile-setup"
import type { PublicProfile } from "@/lib/types"

/** Says whether the saved email is confirmed, and sends the link again. */
export function EmailStatus({ profile }: { profile: PublicProfile }) {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  if (!profile.email) return null
  if (profile.emailVerified) {
    return <p className="text-xs text-moss">Confirmed.</p>
  }
  return (
    <p className="text-xs text-muted-foreground" role="status">
      {message ?? "Not confirmed yet. Trip invites sent to this email only reach you once it is."}{" "}
      <button
        type="button"
        className="underline underline-offset-2 disabled:opacity-50"
        disabled={busy}
        onClick={async () => {
          setBusy(true)
          try {
            await sendEmailVerification()
            setMessage(`We sent a link to ${profile.email}.`)
          } catch (failure) {
            setMessage(errorText(failure))
          } finally {
            setBusy(false)
          }
        }}
      >
        Send the link
      </button>
    </p>
  )
}

export function ChangePasswordCard() {
  const [currentPassword, setCurrent] = useState("")
  const [newPassword, setNext] = useState("")
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function onSubmit() {
    setBusy(true)
    setError(null)
    setDone(false)
    try {
      await changePassword({ currentPassword, newPassword })
      setCurrent("")
      setNext("")
      setDone(true)
    } catch (failure) {
      setError(errorText(failure))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card className="mt-6 max-w-xl">
      <CardHeader>
        <CardTitle>Change password</CardTitle>
        <CardDescription>This signs you out on every other device.</CardDescription>
      </CardHeader>
      <CardContent>
        <AuthError title="Could not change your password" message={error} />
        {done ? <AuthDone title="Password changed" message="Your other devices are signed out." /> : null}
        <form
          className="mt-2 space-y-4"
          onSubmit={(event) => {
            event.preventDefault()
            void onSubmit()
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="current-password">Current password</Label>
            <Input
              id="current-password"
              type="password"
              autoComplete="current-password"
              value={currentPassword}
              onChange={(event) => setCurrent(event.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="new-password">New password</Label>
            <Input
              id="new-password"
              type="password"
              autoComplete="new-password"
              value={newPassword}
              onChange={(event) => setNext(event.target.value)}
            />
            <p className="text-xs text-muted-foreground">At least {MIN_PASSWORD} characters.</p>
          </div>
          <Button
            type="submit"
            variant="outline"
            disabled={busy || !currentPassword || newPassword.length < MIN_PASSWORD}
          >
            Change password
          </Button>
        </form>
      </CardContent>
    </Card>
  )
}

export function DeleteAccountCard({ onDeleted }: { onDeleted: () => void }) {
  const [password, setPassword] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function onSubmit() {
    setBusy(true)
    setError(null)
    try {
      await deleteAccount(password)
      onDeleted()
    } catch (failure) {
      setError(errorText(failure))
      setBusy(false)
    }
  }

  return (
    <Card className="mt-6 max-w-xl">
      <CardHeader>
        <CardTitle>Delete account</CardTitle>
        <CardDescription>
          This removes your name, email, phone and UPI ID, and cannot be undone. Trips that other
          people have joined stay for them, with the name you had on the trip. Trips nobody else
          joined are deleted.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <AuthError title="Could not delete your account" message={error} />
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault()
            void onSubmit()
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="delete-password">Your password</Label>
            <Input
              id="delete-password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </div>
          <Button type="submit" variant="destructive" disabled={busy || !password}>
            Delete my account
          </Button>
        </form>
      </CardContent>
    </Card>
  )
}
