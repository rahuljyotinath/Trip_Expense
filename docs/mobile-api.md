# Tripzy HTTP API (mobile clients)

All routes live under **`/api/*`** on the app origin. Send **`Content-Type: application/json`**.

## Authentication

| Method | Use |
|--------|-----|
| **Cookie** | Browser, PWA, Capacitor WebView on the same origin: `credentials: "include"`. Cookie name: `teb_session` (httpOnly). |
| **Bearer** | Native apps (Phase 3): `Authorization: Bearer {sessionToken}`. Token format matches the session cookie value. |

Obtain token: **`POST /api/auth/login`** or **`POST /api/auth/signup`** response includes optional **`sessionToken`** (store in Keychain/Keystore; do not log).

Session check: **`GET /api/auth/session`** → `{ profile: PublicProfile | null }`.

Sign out: **`POST /api/auth/logout`**.

## Health

**`GET /api/health`** — no auth.

Response: `{ mode, connected, warning, sessionReady, mailReady }`.

## Auth

| Route | Method | Body | Success |
|-------|--------|------|---------|
| `/api/auth/login` | POST | `{ username, password }` | `{ profile, sessionToken? }` |
| `/api/auth/signup` | POST | `{ username, password, name? }` | `{ profile, sessionToken? }` |
| `/api/auth/session` | GET | — | `{ profile }` |
| `/api/auth/logout` | POST | — | `{ ok: true }` |
| `/api/auth/forgot-password` | POST | `{ identifier }` username or email | `{ ok: true }`, whether or not it matches |
| `/api/auth/reset-password` | POST | `{ token, password }` | `{ profile, sessionToken }` |
| `/api/auth/change-password` | POST | `{ currentPassword, newPassword }` | `{ profile, sessionToken }` |
| `/api/auth/verify-email` | POST | `{ token }` confirms, `{}` sends a new link | `{ ok: true }` |

Changing or resetting a password ends every other session. Keep the new `sessionToken`.

## Profile

| Route | Method | Body | Success |
|-------|--------|------|---------|
| `/api/profile` | GET | — | `{ profile }` |
| `/api/profile` | PATCH | `{ name?, email?, phone?, upiId? }` | `{ profile }` |
| `/api/profile` | DELETE | `{ password }` | `{ ok: true }` |
| `/api/profiles?id=` | GET | query `id` | `{ profile }` |
| `/api/profiles/view?username=` | GET | | `{ profile }` |
| `/api/profiles/preview?q=` | GET | @user or confirmed email | `{ profile }` |

## Trips (groups)

| Route | Method | Query / body | Success |
|-------|--------|--------------|---------|
| `/api/groups?profileId=` | GET | session must match profileId | `{ groups: Group[] }` |
| `/api/groups?code=` | GET | join lookup | `{ group, preview, joinRequest }` |
| `/api/groups` | POST | `{ name, currency?, startDate?, endDate?, roster?, memberNames? }` — prefer **`roster`**: `[{ name, profileId? }]`; linked `profileId` must be a friend (see contacts). Legacy **`memberNames`**: string[] nicknames only. | `{ group }` |
| `/api/groups/{id}` | GET | optional `?join=CODE` | Trip payload (group, linkedProfiles, invites, …) |
| `/api/groups/{id}` | PATCH | `{ action, ... }` | `{ group, preview, joinRequest }` |
| `/api/groups/{id}` | DELETE | — (creator only) | `{ ok: true }` |

With **`preview: true`** the person has not been let in, and `group` has only the name, dates and code.

Every PATCH **`action`** and its fields: [`src/lib/group-changes.ts`](../src/lib/group-changes.ts).

Sending twice is safe when add actions carry an **`expenseId`** (`e_` + 16 hex digits) or **`paymentId`** (`pay_` + 16 hex digits).

## Friends (contacts)

One-way list: add by @username (no accept). Same **`/api/contacts`** API; UI calls these friends.

| Route | Method | Body | Success |
|-------|--------|------|---------|
| `/api/contacts` | GET | | `{ contacts: Friend[] }` |
| `/api/contacts` | POST | `{ query }` or `{ targetProfileId }` add; `{ action: "remove", targetProfileId }` remove | `{ contacts }` |

Contact **`source`**: `friend` (manual), `trip` (shared trip), `invite`, `search` (legacy).

## Trip invites
| `/api/trip-invites` | GET | `{ invites }` |
| `/api/trip-invites` | POST | accept/decline invite |

## Client offline (web today)

- Profile cache + trip snapshots: browser `localStorage` keys `waybill.profile`, `waybill.store`.
- Pending PATCH queue: `waybill.outbox`. Refused changes: `waybill.outbox.refused`.
- Native apps should mirror this pattern with AsyncStorage/SQLite ([mobile-native-phase3.md](mobile-native-phase3.md)).

## Errors

`{ error, code? }`, where `error` can be shown to the person.

- **400** the change is not allowed as it is. Do not retry.
- **401** (`signed_out`) sign in again, then retry.
- **403** no access to this trip. **404** trip or profile not found.
- **409** (`conflict`), **429** (`rate_limited`), **5xx** keep the change and retry later.
- **503** (`unconfigured`) no database, (`mail_unconfigured`) no email service.
