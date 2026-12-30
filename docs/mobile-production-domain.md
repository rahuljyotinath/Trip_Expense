# Production URL (Phase 0)

Tripzy mobile (PWA, Capacitor, universal links) needs a **stable HTTPS origin**.

## Custom domain on Cloudflare

1. Worker `tripzy` → **Settings** → **Domains & Routes** → add e.g. `app.yourdomain.com`. The domain has to be a zone in the same Cloudflare account, which also sets the DNS record.
2. Set the build variable **`NEXT_PUBLIC_APP_URL`** (**Settings** → **Builds**) to `https://your-domain`, no trailing slash.
3. Redeploy **main**.

## Local / Capacitor

- `.env.local`: `NEXT_PUBLIC_APP_URL=http://127.0.0.1:43217`
- `apps/mobile`: set `CAPACITOR_SERVER_URL` to production URL before `cap sync` (see [apps/mobile/README.md](../apps/mobile/README.md)).

## Verify

```bash
curl -sS "$NEXT_PUBLIC_APP_URL/api/health" | jq '{ mode, connected }'
```

Join links must use this origin: [`docs/mobile-deeplinks.md`](mobile-deeplinks.md).
