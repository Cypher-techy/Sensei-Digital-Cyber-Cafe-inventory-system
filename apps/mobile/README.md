# Sensei Digital — Android app (Expo / React Native)

The owner's pocket console and the counter phone for **Sensei Digital Cyber Cafe**.
Real React Native screens — no WebView.

## What it does

| Screen | Who | What |
| --- | --- | --- |
| Home | everyone | Today's revenue, cash vs M-Pesa, expenses, unconfirmed M-Pesa, top sellers, inventory health, recent sales |
| Sell | cashier + | Product grid, cart, hold/resume, cash / M-Pesa STK / card / customer credit, receipt |
| Jobs | employees + | Cyber service queue filtered to your own jobs, one-tap status advance |
| Stock | cashier + | Levels, low-stock filter, stock-in / stock-out with a mandatory reason |
| More | everyone | Customers, sales list, approvals, alerts, account |
| Approvals | manager + | Pending expenses with approve/reject, unconfirmed M-Pesa warning |
| Account | everyone | Profile, permissions, per-category push preferences, sign out |

## Architecture

* **Auth** — `POST /api/v1/auth/session` mints a Supabase session server-side. Tokens
  live in the Android Keystore (`expo-secure-store`); the app never holds a
  service-role key and never talks to Postgres directly.
* **Refresh** — `POST /api/v1/auth/session/refresh` rotates the token shortly before
  expiry, and refuses to refresh a suspended account.
* **Data** — every screen goes through `@sensei/api-client` to `/api/v1/*`, the same
  endpoints the web POS uses. Totals, prices, discounts and permissions are computed
  server-side; the phone only previews them.
* **Push** — Expo push tokens are registered against `POST
  /api/v1/notifications/register-device`. Delivery is driven by the server-side
  outbox worker (retries, dedupe, delivery logs), so nothing here invents an alert.
* **Offline** — a cached profile plus 30 s query freshness keep the app openable on a
  flaky link; mutations require the server, and a failed mutation never pretends to
  have succeeded.

## Run it

```bash
# from the repository root, once
npm install

# point the app at your deployment (LAN IP works for a phone on the same Wi-Fi)
cd apps/mobile
cp .env.example .env            # optional, for a custom API host
EXPO_PUBLIC_API_URL=http://192.168.1.20:3000 npx expo start --host lan
```

Press `a` with an Android emulator running, or scan the QR with Expo Go / a
development build.

`EXPO_PUBLIC_API_URL` defaults to `http://<expo-host>:3000`, which is what you want
while developing against `npm run dev` in `apps/web`.

## Build with EAS

```bash
npx eas login
npx eas init                     # writes your projectId into app.json > extra.eas
npx eas build --profile preview --platform android     # installable APK
npx eas build --profile production --platform android  # AAB for Play
npx eas submit --platform android --profile production
```

`eas.json` ships three profiles: `development` (dev client), `preview` (APK,
internal), `production` (AAB, auto-incrementing version code).

The app id is `ke.co.senseidigital.cybercafe`.

## Type checking

```bash
npm run typecheck --workspace @sensei/mobile
```

## Notes for whoever ships this

* `apps/web` must be deployed with HTTPS before a production build is distributed;
  set `EXPO_PUBLIC_API_URL` to that origin in the EAS environment.
* M-Pesa only works once the owner has saved Daraja credentials on the server. Until
  then the Sell screen blocks the M-Pesa option and explains why, instead of failing
  after the customer has been charged.
* A pending STK push is shown as **pending**, never as paid and never as failed —
  that is a deliberate rule from the business spec.
