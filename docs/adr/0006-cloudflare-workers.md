# 0006: Cloudflare Workers instead of Vercel

The app runs on Cloudflare Workers through OpenNext. Postgres stays on Supabase.

- **Database:** the app needs transactions with row locks, so it keeps postgres.js and connects through Hyperdrive. A Worker cannot share a connection between requests, so `getSql` makes one client per request and Hyperdrive pools the real connections. Query caching is off, because a cached read would hide a spend that was just saved.
- **Two logins:** the Worker signs in as `tripzy_app`, which reads and writes rows only. Migrations use a separate login during the deploy.
- **Passwords:** one scrypt hash takes about 40 ms of CPU and a Worker on the free plan gets 10 ms. The `PasswordDesk` Durable Object gets 30 seconds, so hashing happens there, and outside any database transaction.
- **Cache Components are off:** pages hung on the Workers runtime with them on, and OpenNext lists them as not fully supported. Every page here is static or a client-side shell, so nothing was relying on them.
- **Visitor addresses** come from `cf-connecting-ip`, which Cloudflare sets. The app must not run behind a host that lets visitors set it.
- `tests/api` runs the built Worker in workerd, the runtime Cloudflare uses.
