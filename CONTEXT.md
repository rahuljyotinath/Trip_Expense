# Tripzy

Shared trip ledger: roster nicknames, spends, splits, and cash settlement between people on a trip.

**Tripzy** is the product name shown in the app (internal package name remains `waybill`).

## Privacy

- Trip details are **not public**. APIs require sign-in; full ledger access for roster members, trip **admin** (creator or delegated), or—when the trip allows it—someone with a valid **join code** until they claim a seat. Trips with join approval require admin approval before claim.
- A **solo spend** (one person paid for only themselves) is sent only to that person, never to the rest of the trip.
- An email proves who someone is only after they confirm it. A phone number never does.
- Ledger data lives in **Postgres** in production — not in the git repo.

## Language

**Tripzy**:
User-facing brand for this app — trip expense splitting and settlement.
_Avoid_: Trip Expenses Balancer (legacy name)

**Trip admin**:
The trip creator (`createdByProfileId`) or a profile listed in `adminProfileIds`. Admins edit trip details, add roster nicknames, send invites, and approve join requests on **Trip settings** (`/trip/[id]/settings`).
_Avoid_: owner (unless user-facing)

**Trip settings**:
Admin-only page for trip configuration (details, roster nicknames, delegated admins, invites, join requests). Leaving a trip is on the People tab, for everyone.

**Join code**:
Six-letter code on a trip; primary way to find a trip and request or claim a seat.
_Avoid_: invite link (UI primary copy)

**Cover**:
The member who settles cash (owes or is owed) on behalf of another seat on the roster.
_Avoid_: payer, sponsor, guardian

**Covered member**:
A roster seat whose net cash position is borne by their cover; they still appear on bills and share splits.
_Avoid_: dependent (unless speaking to users), minor (UI copy only)

**Member**:
A nickname on a trip roster; may or may not be linked to a signed-in profile.
_Avoid_: user, participant

**Known contact**:
A profile you saved one-way (search, shared trip with both linked, or trip invite). They are not notified and do not see you unless they save you or you share a trip.
_Avoid_: friend, connection (implies mutual)

**Spend**:
One logged expense: date, amount, reason, who paid, who shared the bill.
_Avoid_: transaction, payment (use for paid-back only)

**Preview**:
What someone sees of a trip before they are let in: its name, dates and join code. No people, no money.

**Pending change**:
A ledger entry saved on this device and not on the server yet. It belongs to the person who made it.
_Avoid_: draft

**Refused change**:
A pending change the server said no to. It stays visible until the person retries or discards it.
