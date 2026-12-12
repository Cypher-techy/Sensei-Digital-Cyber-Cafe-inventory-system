# Deployment

Everything below is a one-time setup by whoever owns the shop's accounts. No secret
is ever pasted into this repository, into chat, or into the Android app.

## 1. Supabase project

1. Create a project at [supabase.com](https://supabase.com) (region: closest to
   Nairobi — `eu-central-1` or `eu-west-2` are the usual choices).
2. **Project settings → API**, copy:
   * Project URL → `NEXT_PUBLIC_SUPABASE_URL`
   * anon public key → `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   * service_role key → `SUPABASE_SERVICE_ROLE_KEY` (server only)
3. **SQL editor** → run the migrations in filename order:
   `supabase/migrations/202611280001_…` through `…0013_…`, then `supabase/seed.sql`.
   (Or `supabase db push` if you use the CLI with `supabase link`.)
4. **Authentication → Providers → Email**: enable. Turn **Confirm email** off for a
   shop that onboards staff in person, or keep it on and create accounts by invite.
5. **Authentication → URL configuration**: Site URL = your production URL; add
   `https://<domain>/reset-password` to the redirect allow-list.
6. Register the owner:
   * **Authentication → Users → Add user** (email + password), then
   * `select public.bootstrap_owner('<that-email>');`
   which promotes that profile to `owner`. Every later registration lands as
   `employee` and needs the owner to assign a role.

## 2. Environment variables (Vercel → Project → Settings → Environment Variables)

Required:

| Name | Value |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | project URL — `https://<ref>.supabase.co`, **not** the `/rest/v1/` Data API address |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | anon key |
| `SUPABASE_SERVICE_ROLE_KEY` | service role key (server only — never prefixed `NEXT_PUBLIC_`) |
| `NEXT_PUBLIC_SITE_URL` | `https://<your-domain>` |

Recommended:

| Name | Value |
| --- | --- |
| `CRON_SECRET` | `openssl rand -hex 32` — protects `/api/cron/*` |
| `EXPO_ACCESS_TOKEN` | Expo push access token, if using enhanced push security |
| `MPESA_CALLBACK_SECRET` | random string appended to the Daraja callback URL |

M-Pesa (only when the owner has a Daraja account):

| Name | Value |
| --- | --- |
| `MPESA_ENABLED` | `true` |
| `MPESA_ENVIRONMENT` | `sandbox` then `production` |
| `MPESA_CONSUMER_KEY` / `MPESA_CONSUMER_SECRET` | Daraja app credentials |
| `MPESA_SHORTCODE` | Buy Goods till number (or Paybill) |
| `MPESA_PASSKEY` | Lipa na M-Pesa online passkey |
| `MPESA_TRANSACTION_TYPE` | `CustomerBuyGoodsOnline` (default) or `CustomerPayBillOnline` |
| `MPESA_CALLBACK_URL` | `https://<domain>/api/v1/payments/callback?token=<MPESA_CALLBACK_SECRET>` |

`.env.example` is the copy-paste template.

### "Invalid path specified in request URL"

Every Supabase request fails with this message (PGRST125) when
`NEXT_PUBLIC_SUPABASE_URL` carries a path — usually `/rest/v1/`, which is the address
the Supabase dashboard shows under *Data API*. The client appends `/rest/v1` and
`/auth/v1` itself, so the request goes to `/rest/v1/rest/v1/…`, which is not a route.

The app now reduces that value to its host (`https://<ref>.supabase.co`), so a pasted
path no longer breaks anything, and `/setup` shows a correction notice. Still fix the
variable: paste *Project Settings → API → Project URL*. A pasted *dashboard* link
(`supabase.com/dashboard/…`) cannot be rescued and is reported as blocking instead.

Sign-in, sign-up and password reset translate this (and a few other transport failures)
into a sentence naming the variable to fix, instead of showing the provider's message —
`lib/auth/actions.ts` uses `friendlyAuthError` from `@sensei/shared`. Unknown errors are
passed through unchanged rather than guessed at.

**Changing an environment variable does nothing until you redeploy.** A deployment keeps
the values it was built with. If `/setup` still reports the problem after a fix, the
running build predates it — redeploy, and check the variable is scoped to the
environment serving the domain (Production vs Preview).


## 3. Deploy the web app

```bash
vercel link
vercel env pull .env.local        # for local parity
vercel --prod
```

Or import the repo in the Vercel dashboard. `vercel.json` builds the workspace app
with `npm ci` (the root lockfile must stay in sync — run `npm install` after adding a
dependency) and schedules one job:

* `/api/cron/maintenance` — once a day at 15:05 UTC (18:05 in Nairobi, after close):
  expires stale held sales, drains the notification outbox, queues the owner's daily
  summary.

Vercel calls this with `Authorization: Bearer $CRON_SECRET`, which the route accepts.
The Vercel **Hobby** plan only allows daily cron expressions, which is why the
schedule is daily: nothing important depends on cron running often.

Every cron expression must run at most once a day, or the deployment fails with
*"Hobby accounts are limited to daily cron jobs"*. Keep it that way: the app is built
so that a daily schedule is enough.

**Alerts do not wait for cron.** Sales, M-Pesa confirmations, cancellations and refunds
deliver their push notifications inline, inside the request that caused them (see
`apps/web/src/lib/notifications/dispatch.ts`). The daily job is a safety net for
retries, the daily summary and quiet-hour releases; a missed run loses nothing, because
the outbox keeps the work and the next dispatching request picks it up.

**Stock is not stuck waiting for cron.** Abandoned M-Pesa prompts reserve stock for 30
minutes. Checkout and the sales list run `expire_stale_sales()` opportunistically
(at most once every 10 minutes per instance, see `apps/web/src/lib/maintenance.ts`), so
the reservation is released during trading, not the next morning.

To retry sooner — for example right after fixing a push token — call the job by hand:

```bash
curl -H "Authorization: Bearer $CRON_SECRET" https://<domain>/api/cron/maintenance
```

A paid plan, or an external pinger such as cron-job.org calling that URL every few
minutes, gives a finer retry cadence. It is optional.

After the first deploy, open `https://<domain>/setup` — it lists any variable still
missing and links back here.

## 3b. Apply the schema (the step that cannot be skipped)

The app stores everything in your Supabase project, and a new project has **no tables**.
Until the schema is applied, signing up creates an auth user with nowhere to land and
every screen reports that the database is not ready. `relation "public.profiles" does not
exist` is this step being missed.

Pick whichever suits you. Both apply the same SQL.

### From Windows Command Prompt (the shortest path)

Prerequisite, once: the PostgreSQL **client** (not the server).

```bat
winget install -e --id PostgreSQL.PostgreSQL
```

Open a **new** Command Prompt so `PATH` refreshes, then from the repository root:

```bat
scripts\windows\setup-database.cmd
```

It asks for the host, port, user and password, applies `supabase/schema.sql`, and then
promotes your first account to owner. Both steps are idempotent, so re-running it is
safe.

Copy the values from Supabase → Project Settings → **Database** → *Connection pooling*:

| Prompt | What to paste |
| --- | --- |
| Host | `aws-0-<region>.pooler.supabase.com` |
| Port | `6543` |
| User | `postgres.<project-ref>` — the ref is required |
| Password | your database password |

Use the **pooler** host, not `db.<ref>.supabase.co`: the direct host is IPv6-only and is
often unreachable from a home connection, which looks like a wrong password.

To skip every prompt, set the connection first (use the URI from the dashboard, which
already contains the password):

```bat
set DATABASE_URL=postgresql://postgres.REF:PASSWORD@aws-0-REGION.pooler.supabase.com:5432/postgres
scripts\windows\setup-database.cmd
```

The whole schema is applied in **one transaction** with `ON_ERROR_STOP`: if any statement
fails, nothing is left behind, and you can fix the connection and run it again. The
password is never written to disk.

Running it before registering an account is fine — the owner step says so and exits; run
the script again after you register.

### From the browser (no CLI, no database password)

1. Supabase dashboard → **SQL Editor** → **New query**.
2. Paste the whole of `supabase/schema.sql` (345 KB — open it by raw URL or from the repo)
   and **Run**. It creates 53 tables, the functions, RLS and the reference data.
3. Open the app and **register your account** at `/register` if you have not already.
4. Back in the SQL Editor, paste `supabase/bootstrap-owner.sql` and **Run**. It promotes
   the earliest account to owner and prints the resulting staff list.

`supabase/schema.sql` is generated from the migrations (`npm run db:bundle`) and must not
be edited by hand. It is idempotent — running it twice is harmless — and
`npm run test:bundle` proves it applies to a project that has only what Supabase provides.

### With the CLI

```bash
supabase link --project-ref <ref>
supabase db push
supabase db execute --file supabase/seed.sql
```

### Then

Sign in as the owner. The dashboard should show zero sales, one owner and the cyber
service catalogue from the seed. If it still reports a missing table, the SQL Editor run
was rolled back — check the output panel for the statement that failed.

## 4. Daraja (M-Pesa) go-live checklist

1. Sandbox first: set `MPESA_ENVIRONMENT=sandbox`, confirm an STK push reaches a test
   number, and check **Payments → Reconciliation** shows it as confirmed.
2. The callback URL must be public HTTPS; Daraja will not call `localhost`.
3. `CustomerBuyGoodsOnline` for a till number, `CustomerPayBillOnline` for a paybill.
4. If a callback is ever missed, use **Reconcile** on the payment: it queries Daraja
   directly. The payment stays `pending` until Daraja answers — never assume failure.
5. Flip `MPESA_ENVIRONMENT=production` only after a successful sandbox sale.

## 5. Android app

```bash
cd apps/mobile
npx eas init                                   # writes projectId into app.json
npx eas build --profile preview --platform android       # internal APK for testing
npx eas build --profile production --platform android    # AAB for Play Store
npx eas submit --platform android --profile production
```

Set `EXPO_PUBLIC_API_URL=https://<domain>` in the EAS environment for both profiles.
Package id: `ke.co.senseidigital.cybercafe`. `eas.json` also expects
`./google-service-account.json` for submission — keep that file out of git (it is
git-ignored).

## 6. Post-deploy smoke test

1. Sign in as the owner on web → dashboard shows zeros, no errors.
2. Settings → check business name, phone, KES, Africa/Nairobi, tax disabled.
3. Add a product, stock in 10, sell 1 with cash → receipt prints, stock drops to 9,
   journal entry appears in the ledger.
4. Sell 1 with M-Pesa (sandbox) → confirm the pending state, then confirmation.
5. Approve an expense as manager → balances move.
6. Install the APK, sign in, register for alerts, complete a sale on the phone.
7. Cancel a sale on web → the owner's phone receives an alert.
8. Open `/verify/<receipt code>` in a private window → receipt validates, no personal
   data shown.

## 7. Backups and routine care

* Supabase → **Database → Backups**: enable daily backups (Pro plan) and confirm
  point-in-time recovery before going live.
* Keep `SUPABASE_SERVICE_ROLE_KEY`, Daraja keys and `CRON_SECRET` in the Vercel
  dashboard only. Rotate `CRON_SECRET` if a laptop is lost.
* Re-run `npm run db:test` after any migration change; it exercises 56 scenarios
  including ledger balance and privilege checks.
