import Link from "next/link"
import { BrandMark } from "@/components/brand-mark"

export const metadata = {
  title: "Privacy — Tripzy",
  description: "How Tripzy handles your account and trip data.",
}

export default function PrivacyPage() {
  return (
    <div className="mx-auto max-w-2xl px-4 py-10 pb-16">
      <header className="mb-8">
        <Link href="/">
          <BrandMark size="sm" />
        </Link>
      </header>
      <h1 className="font-heading text-3xl">Privacy policy</h1>
      <p className="mt-2 text-sm text-muted-foreground">Last updated: December 2026</p>
      <div className="prose prose-sm mt-8 max-w-none space-y-4 text-foreground dark:prose-invert">
        <p>
          Tripzy (&quot;we&quot;) helps groups track shared trip expenses. This policy describes what
          we collect and how we use it when you use our website or mobile apps.
        </p>
        <h2 className="font-heading text-xl">Information we collect</h2>
        <ul className="list-disc space-y-1 pl-5">
          <li>
            <strong>Account:</strong> username, password (stored hashed), display name, email
            (for password resets and trip invites), and optional phone and UPI ID.
          </li>
          <li>
            <strong>Trip data:</strong> trip names, join codes, roster nicknames, expenses,
            payments, and settlement-related metadata you enter.
          </li>
          <li>
            <strong>Technical:</strong> session cookies or tokens for sign-in; standard server logs
            from our host (Cloudflare).
          </li>
        </ul>
        <h2 className="font-heading text-xl">How we use it</h2>
        <p>
          To operate the service: authenticate you, store your trips in our database (Supabase
          Postgres), show trips only to members (or invite holders with a valid join code), and
          sync offline edits from your device when you reconnect.
        </p>
        <h2 className="font-heading text-xl">Sharing</h2>
        <p>
          We do not sell your data. Trip details are visible to people on that trip&apos;s roster
          (and admins where applicable). Your UPI ID is shown to
          trip mates so they can pay you. We use infrastructure providers (hosting, database and
          email) to run the app.
        </p>
        <h2 className="font-heading text-xl">Your choices</h2>
        <p>
          You can leave a trip from its People tab, and trip admins can export a trip as CSV. You can
          delete your account from your profile page. That removes your name, email, phone and UPI ID.
          Trips other people have joined stay for them, with the nickname you had on the trip.
        </p>
        <h2 className="font-heading text-xl">Security</h2>
        <p>
          Passwords are hashed. Sessions use signed tokens. Use HTTPS in production.
        </p>
        <p>
          <Link href="/" className="underline underline-offset-4">
            Back to Tripzy
          </Link>
        </p>
      </div>
    </div>
  )
}
