# Sensei Digital Cyber Cafe — business management ecosystem

A production system for a single cyber cafe in Nairobi: counter till, stockroom,
cyber-service queue, staff records, books, owner alerts and an Android app — all on
one Supabase database with one set of business rules.

* **Currency** KES · **Time zone** Africa/Nairobi · **Tax** disabled (amounts are 0 by
  design) · **Single business**, with branch fields ready for later.
* Root-level `README.md` is ignored by this repository's `.gitignore`, so the
  canonical documentation lives in `docs/`.

| Document | What it covers |
| --- | --- |
| [ARCHITECTURE.md](./ARCHITECTURE.md) | Repo layout, request flow, where business rules live |
| [DEPLOYMENT.md](./DEPLOYMENT.md) | Supabase, env vars, Vercel, Daraja, Android build |
| [DATABASE.md](./DATABASE.md) | Tables, functions, RLS model, migration order |
| [OPERATIONS.md](./OPERATIONS.md) | Day-to-day use: opening, selling, M-Pesa, closing, reports |
| [SECURITY.md](./SECURITY.md) | Roles, permissions, audit, secrets, what is deliberately blocked |
| [API.md](./API.md) | `/api/v1` endpoint reference |
| [TESTING.md](./TESTING.md) | Typecheck, unit, database harness, what is verified |

## Quick start

```bash
npm install

cp .env.example .env.local        # fill Supabase URL + anon key (minimum)
npm run dev                       # http://localhost:3000 → /setup until configured

npm run typecheck                 # web, shared, api-client, mobile
npm run test:unit                 # business rules unit tests
npm run db:validate               # migration ordering + syntax preflight
npm run db:test                   # boots Postgres (PGlite) and runs 56 business scenarios
npm run seed:demo                 # optional demo data against a real Supabase project
```

Android:

```bash
cd apps/mobile
EXPO_PUBLIC_API_URL=http://<your-lan-ip>:3000 npx expo start --host lan
```

## The five roles

| Role | Buys/sells | Stock | Money in | Staff & settings |
| --- | --- | --- | --- | --- |
| Owner | everything | yes | full books, reconciliation | users, roles, audit, settings |
| Administrator | yes | yes | reports, reconciliation | users, audit, settings |
| Manager | yes | yes | expenses approval, reports | employees, settings (no role changes) |
| Cashier | till + jobs | read | own sales, cash drawer | no |
| Employee | assigned jobs only | read | no | no |

Registrations always land as **employee**; only the owner (or an authorised admin)
promotes anyone. Nobody can change their own role, and every sensitive change is
written to the audit log.
