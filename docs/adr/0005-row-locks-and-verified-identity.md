# ADR 0005: Row locks, verified identity, and an outbox that never drops

## Status

Accepted

## Context

- Every save rewrote all rows of a trip and compared versions, so spends logged at the same moment failed.
- A server that could not reach Postgres once fell back to the old JSON row, and the browser had its own "no database" mode. Both could show a spend as saved and then lose it.
- An invite matched any account that typed the same email or phone, so a stranger could take a seat.

## Decision

- **One backend.** Postgres in production, `data/store.json` locally. No fallback between them.
- **`updateStore(scope, mutator)`** names the trips and people a change touches. It locks those rows, runs the mutator from [`operations.ts`](../../src/lib/operations.ts) on them, and writes only the rows that changed, in one transaction.
- **The scope must name everyone the mutator looks up.** Someone missing from it does not exist for that change. The API tests cover this, because unit tests hold the whole store in memory.
- **Identity.** Only a confirmed email matches an invite. Invites to an account carry `invitedProfileId`. Anyone else who accepts becomes a join request for the admin.
- **Errors.** A plain `Error` from an operation is a message for the person (4xx). Anything else is logged and becomes a 5xx, so the client keeps the change.
- **Outbox.** Ledger entries queue on the device, tagged with their author. Network trouble, 5xx, 409, 429 and 401 keep them queued. Any other answer moves them to a visible list. Changes to people and access need a connection.
- **Migrations** run in order during production deploys and are recorded in `schema_migrations`.

## Consequences

- Two people editing one trip wait for each other for a moment instead of failing.
- Editing the same spend at once keeps the last save.
- Password reset, email confirmation and emailed invites need Resend to be set up.
- Offline, `/trip/*` addresses are served by the static page `/open-trip`.
