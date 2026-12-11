# Supabase setup and security

PULSE uses Supabase for authentication and Postgres. Browser code talks to it with
the public URL and anon key only. Row-level security (RLS) and grants enforce tenant
isolation. Service-role and Gemini credentials stay on the server.

## 1. Create the project

1. Create a project at <https://supabase.com/dashboard> and choose the region closest
   to your users (Mumbai for India).
2. Copy the **Project URL** and **anon public key** from Project Settings > API.
3. Run `npm run setup:env` from the repository root and paste both values. The key
   prompt is hidden and the resulting `.env.local` is written with `600` permissions.

Only these two variables belong in the Vite app:

```text
VITE_SUPABASE_URL
VITE_SUPABASE_ANON_KEY
```

Never add `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY`, SMTP passwords or database
passwords to a `VITE_` variable. Vite inlines them into the browser bundle.

## 2. Apply the database migrations, in order

Use the Supabase SQL Editor or the Supabase CLI (`supabase db push`) and apply:

1. `supabase/migrations/20250101000000_pulse_schema.sql`
2. `supabase/migrations/20250201000000_pulse_v2_gst_and_bills.sql`
3. `supabase/migrations/20250301000000_pulse_v3_completion.sql`

The v3 migration is additive/repairing. It does not delete business records. It:

- adds invoice series, place of supply, round-off, units, shipping address,
  registration type, credit notes and an append-only invoice audit log;
- recalculates invoice line arithmetic and totals in PostgreSQL, not only in the UI;
- makes invoice save transactional through `pulse_save_invoice`;
- guards payments against overpayment, draft/void invoices and duplicate submissions;
- recreates `total_amount` and `balance_due` so credit notes and round-off are included;
- adds `pulse_ensure_profile()` for accounts created before the signup trigger existed;
- adds a `security definer` BEFORE DELETE trigger on `auth.users` that removes the
  account's business rows before the Auth cascade runs. This fixes
  `42501 permission denied for table invoices` during user deletion without granting
  extra privileges to `anon` or `authenticated`.

v3 removes `FORCE ROW LEVEL SECURITY` from the existing financial tables. RLS remains
enabled and the tenant policies are unchanged. FORCE only affects the table owner;
browser clients connect as `authenticated`, never as the owner, so their access is
still fully constrained. This is required so the owner-run deletion trigger can clean
up records. Do not grant table privileges to `anon` or `authenticated` beyond what the
migrations already define.

After applying, run **Database > Lint** and verify no errors. Existing rows are not
deleted.

## 3. Authentication URLs and email

In Authentication > URL Configuration:

- **Site URL**: `https://your-production-domain.example`
- **Redirect URLs**: add `https://your-production-domain.example/**`,
  `http://localhost:5173/**` and your Vercel preview domain pattern, for example
  `https://pulse-*.vercel.app/**`.

If these do not match, confirmation and password-reset links fail or land on the
wrong host.

### Confirmation emails not arriving

Supabase's built-in email service is for testing and has low hourly limits. For
production:

1. Authentication > Emails > SMTP Settings: configure a transactional provider
   (Resend, Postmark, SES, Mailgun) with a verified sender domain.
2. Confirm SPF, DKIM and DMARC records for that domain.
3. Authentication > Providers > Email: keep **Confirm email** on.
4. Use the "Resend confirmation email" action on the sign-in screen after fixing SMTP.
5. Check Authentication > Logs for `email_sent` and SMTP errors.

### Rate limits

Authentication > Rate Limits. Defaults are intentionally conservative. Raise
`sign_in_sign_ups` only if real traffic needs it; keep brute-force protection.
`supabase/config.toml` mirrors safe local defaults and is not used by hosted projects.

## 4. Edge Functions

Deploy the functions with the Supabase CLI:

```bash
supabase functions deploy generate-payment-reminder
supabase functions deploy delete-account
```

Set server-side secrets (never in Git):

```bash
supabase secrets set GEMINI_API_KEY=... GEMINI_MODEL=gemini-2.5-flash APP_ORIGIN=https://your-domain.example
```

`SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` are provided to
Edge Functions by the Supabase runtime. Do not copy the service-role key into the
frontend.

- `generate-payment-reminder` verifies the caller's JWT, reads only the caller's own
  invoice through RLS, and sends only invoice facts to Gemini. It performs no database
  writes.
- `delete-account` verifies the caller's JWT, then calls the Admin API with the
  service-role key. The v3 trigger removes the rows. The key never leaves the function.

If `GEMINI_API_KEY` is missing, the reminder function returns a configuration error;
the rest of the app continues to work.

## 5. Backups and retention

Enable Point-in-Time Recovery on a paid plan. Test restoring into a separate project
before relying on it. The audit log is append-only for users; only owner/service
maintenance can remove rows.
