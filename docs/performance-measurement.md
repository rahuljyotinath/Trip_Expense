# Performance measurement (Tripzy)

## Server

A trip change locks and loads **one trip**, and writes only the rows that changed. Reads are scoped: sign-in by username, home by seat, contacts by owner. For table sizes, use the Supabase dashboard. `/api/health` is public and only says what works.

## Browser (trip open)

1. DevTools → Network.
2. From **home**, click a trip (after trips list loaded).
3. **Expected (warm):**
   - Ledger visible **before** `/api/groups/<id>` finishes (local snapshot from home list).
   - **Parallel** `/api/auth/session` + `/api/groups/<id>` — no required `/api/health` on trip route.
   - First paint should not wait on a second full trip fetch if home already loaded that trip.
4. Cold `/trip/<id>` (no prior home): note TTFB on session + groups GET only.
5. Add a spend → **TTFB** on `PATCH /api/groups/<id>`.

## Cloudflare

In the Worker's logs, filter by `/api/groups/` and `/api/health`; compare cold vs warm duration.

## Home boot

After sign-in, groups, trip-invites, and contacts should load in **parallel** (three concurrent requests, not serial).
