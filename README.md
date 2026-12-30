# Tripzy

Group trip expenses (Tripzy — user-facing brand; npm package `waybill`). One person opens a trip and names the people. Everyone **signs up**, enters the trip **join code**, and claims their roster nickname. Spends store date, amount, reason, payer, and who was on the bill.

**Production** stores all trip data in **Supabase Postgres**. **Never commit real ledger JSON** to git — use local `data/store.json` only for offline dev. Older repo commits may have contained a snapshot; live data stays in Postgres only.

**Privacy:** You only see trips you belong to. A join code shows the name of a trip, and its spends once an admin lets you in. Sign-in is required.

## Run

```bash
npm install
npm run dev
```

Open [http://127.0.0.1:43217](http://127.0.0.1:43217).

```bash
npm run lint
npm run typecheck
npm test                 # rules, on their own
npm run cf:build
npm run test:api         # the built Worker against a real Postgres, see tests/api/harness.ts
```

Pull requests run all of these ([`ci.yml`](.github/workflows/ci.yml)).

## Publish (Cloudflare + Supabase)

The app runs as a Cloudflare Worker called `tripzy`, built by [OpenNext](https://opennext.js.org/cloudflare) and set up in [`wrangler.jsonc`](wrangler.jsonc). It reaches Supabase Postgres through Hyperdrive. See [ADR 0006](docs/adr/0006-cloudflare-workers.md) for the reasons.

Cloudflare builds and deploys every push to **main** (Worker `tripzy` → Settings → Builds):

| Setting | Value |
| --- | --- |
| Build command | `npm run cf:build` |
| Deploy command | `npm run cf:deploy` |
| Build variable `NEXT_PUBLIC_APP_URL` | the public address, no trailing slash |
| Build secret `POSTGRES_URL` | a login that may change tables, used only for migrations |

The deploy first applies any new file in [`supabase/migrations`](supabase/migrations). If that fails, the deploy stops and the old version stays up.

Runtime secrets live on the Worker (Settings → Variables and Secrets): `SESSION_SECRET`, and `RESEND_API_KEY` with `EMAIL_FROM` for password resets and invites. The database password lives in the Hyperdrive config `tripzy-supabase`.

After a deploy, `/api/health` should report `mode: "postgres"`, `connected: true`, `sessionReady: true` and `mailReady: true`.

To apply migrations by hand, set `POSTGRES_URL` and run `npm run db:migrate`. To copy a local `data/store.json` into an empty database, run `npm run db:import` after that.

Locally: copy `.env.example` to `.env.local`. Without `POSTGRES_URL` the app keeps everything in `data/store.json`, and prints email links to the terminal.

## How a trip works

1. **Sign up** with username + password; add your name and email.
2. **Open a trip** or **join with the join code** (six letters on the trip header). Shared links with `?join=` still work as a shortcut to that code.
3. **Claim** the nickname that is you on the roster.
4. Add spends, split equally, by exact amounts or by percent. They work offline and sync later. **Settle** shows who pays whom. Mark **paid** when cash changes hands.

One currency per trip (INR by default).

## Mobile (PWA, iOS, Android)

- **Install from browser:** PWA manifest + service worker (production build). See [docs/mobile-api.md](docs/mobile-api.md).
- **Capacitor apps:** [apps/mobile/README.md](apps/mobile/README.md) — WebView loads your deployed Tripzy URL.
- **Domain, deep links, store checklist:** [docs/mobile-production-domain.md](docs/mobile-production-domain.md), [docs/mobile-deeplinks.md](docs/mobile-deeplinks.md), [docs/mobile-store-checklist.md](docs/mobile-store-checklist.md).
- **Native (future):** [docs/mobile-native-phase3.md](docs/mobile-native-phase3.md).

Generate PNG home-screen icons: `npm run pwa:icons`.

## India GTM (internal)

Product notes: [`docs/gtm/`](docs/gtm/).
