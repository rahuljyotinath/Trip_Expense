import { publicAppUrl } from "@/lib/app-url"
import { HttpError } from "@/lib/http"

export function mailReady() {
  if (process.env.NODE_ENV !== "production") return true
  return Boolean(
    process.env.RESEND_API_KEY?.trim() && process.env.EMAIL_FROM?.trim() && publicAppUrl()
  )
}

export function requireMail() {
  if (!mailReady()) {
    throw new HttpError(503, "Email is not set up on this site yet.", "mail_unconfigured")
  }
}

/**
 * Links are built from NEXT_PUBLIC_APP_URL and never from the request's Host header,
 * which a caller could change to steal a reset link.
 */
function link(path: string) {
  return `${publicAppUrl("http://127.0.0.1:43217")}${path}`
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`)
}

async function send(to: string, subject: string, lines: string[], action: string, url: string) {
  const key = process.env.RESEND_API_KEY?.trim()
  const from = process.env.EMAIL_FROM?.trim()
  if (!key || !from) {
    if (process.env.NODE_ENV !== "production") {
      console.log(`[mail] to ${to}: ${subject}\n${url}`)
      return
    }
    throw new HttpError(503, "Email is not set up on this site yet.", "mail_unconfigured")
  }
  const html = [
    ...lines.map((line) => `<p>${escapeHtml(line)}</p>`),
    `<p><a href="${escapeHtml(url)}">${escapeHtml(action)}</a></p>`,
    `<p>${escapeHtml(url)}</p>`,
  ].join("")
  const response = await fetch(process.env.RESEND_API_URL?.trim() || "https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from, to, subject, html, text: [...lines, `${action}: ${url}`].join("\n\n") }),
    signal: AbortSignal.timeout(10_000),
  })
  if (!response.ok) {
    console.error("[mail] send failed", response.status, await response.text().catch(() => ""))
    throw new HttpError(502, "We could not send that email. Try again in a minute.", "mail_failed")
  }
}

export function sendVerifyEmail(to: string, token: string) {
  return send(
    to,
    "Confirm your email for Tripzy",
    ["Confirm this address so friends can invite you and you can reset your password.", "The link works for 24 hours."],
    "Confirm email",
    link(`/verify-email?token=${token}`)
  )
}

export function sendPasswordReset(to: string, username: string, token: string) {
  return send(
    to,
    "Reset your Tripzy password",
    [`Someone asked to reset the password for @${username}.`, "The link works for one hour. If this was not you, ignore this email."],
    "Choose a new password",
    link(`/reset-password?token=${token}`)
  )
}

export function sendTripInviteEmail(to: string, inviter: string, tripName: string, path: string) {
  return send(
    to,
    `${inviter} invited you to ${tripName} on Tripzy`,
    [`${inviter} is splitting expenses for ${tripName} on Tripzy and added you.`, "Sign up with this email address, confirm it, and accept the invite."],
    "Open the trip",
    link(path)
  )
}
