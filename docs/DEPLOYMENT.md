# Deployment

PULSE builds to a static SPA in `dist/`. It can be hosted on Vercel or any static host
that supports SPA fallback routing.

## Pre-deploy checks

Run all of these and require green results:

```bash
npm ci
npm run typecheck
npm run lint
npm test
npm run test:db
npm run build
```

Do not deploy if any command fails.

## Vercel

1. Import the GitHub repository in Vercel.
2. Framework preset: **Vite**. Build command `npm run build`, output `dist`.
   `vercel.json` already defines these and the SPA rewrite.
3. Add environment variables for **Production** and **Preview**:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
   Use only the public anon key. Do not add service-role or Gemini secrets.
4. Deploy. Vercel runs `npm ci && npm run build`.
5. Add the deployed domain and preview pattern to Supabase Authentication >
   URL Configuration > Redirect URLs, and set the production domain as Site URL.
6. Verify:
   - `/login` loads directly and after a hard refresh (SPA rewrite works).
   - sign up sends a confirmation email and the link returns to the app.
   - password reset emails land on `/reset-password`.
   - an invoice can be created, downloaded as PDF, marked sent and paid.
   - GST reports export CSV for a date range.
   - the reminder function returns a draft or a clear configuration error.

`vercel.json` also sets `X-Content-Type-Options`, `Referrer-Policy`,
`X-Frame-Options`, `Permissions-Policy` and long-lived caching for hashed assets.

## Supabase

Follow `docs/SUPABASE_SETUP.md` before the first deploy: apply migrations in order,
configure Site URL/redirects, SMTP and Edge Function secrets, then deploy both
functions.

## Git

Commit with a descriptive message. Do not force-push. Push only when GitHub
credentials are configured; otherwise hand off the exact commit for a maintainer to
push.

## Rollback

- Vercel: promote the previous deployment.
- Database: migrations are additive; restore from a verified backup/PITR if needed.
  Do not run destructive SQL against production without a tested backup.
