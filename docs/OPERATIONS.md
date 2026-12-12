# Day-to-day operations

Written for the shop, not for programmers.

## Opening the shop

1. Web till → **Cash** → open a cash session with the float in the drawer.
   (The till opens one automatically on the first cash sale if you forget, but
   counting the float up front makes the evening reconciliation honest.)
2. Check **Dashboard** → unconfirmed M-Pesa from yesterday should be zero. If not,
   open **Payments** and reconcile.
3. Check **Inventory → Low stock** for anything finishing today (toner, A4 reams,
   laminating pouches).

## Selling a product (till)

1. **POS** → scan the barcode or tap the product.
2. Adjust quantities; apply a discount only if your role allows the percentage.
3. **Charge** → pick the method:
   * **Cash** — enter what the customer handed over; change is calculated.
   * **M-Pesa** — type the customer's number, confirm; the screen shows *Awaiting
     M-Pesa* and the sale is **pending** until Daraja confirms. Do not ring it up
     again. If the customer's phone shows the confirmation and the till still says
     pending, use **Reconcile**.
   * **Card / Bank** — record the reference from the slip or the bank SMS.
   * **Credit** — only for a named customer with credit enabled; the balance is
     tracked on their record.
4. **Hold** instead of charging if the customer has gone to withdraw cash. Held sales
   expire automatically (default 120 minutes) and their stock is released.

## Selling a cyber service

1. **Services → New job** (web) or the phone's **Jobs** tab to work the queue.
2. Choose the service (printing, typing, scanning, lamination, binding, internet
   browsing, repairs). Printing is priced per page × copies, with separate
   colour/black-and-white rates and optional duplex.
3. Print or browse, then advance the status: `received → in_progress → completed`.
4. Payment is taken like any sale; the receipt shows the job number.

## Stock

* **Stock in** when a delivery arrives. If it came from a supplier, use
  **Purchases → Receive goods** instead: stock only increases on goods receipt, and
  the supplier balance moves too.
* **Stock out** for damage, expiry or internal use — a reason is mandatory and lands
  in the ledger with your name.
* **Stock count** (web) at month end: enter counted quantities; differences post as
  adjustments, and the person who counted is on the record.

## Expenses

1. Anyone who can spend records the expense with the receipt photo where possible.
2. A manager approves it. On approval the books post automatically; until then it is
   *pending* and not counted in the P&L.
3. The owner sees each pending expense in the phone's **Approvals** tab.

## Closing the shop

1. **Cash → Close session**: enter the counted cash. The system shows expected cash
   (float + cash sales − payouts) and the variance. Explain any difference in the
   notes — that note is what the owner reads.
2. Confirm no sale is left *held* with a customer still waiting.
3. Confirm no M-Pesa payment is left *pending* from today. Anything pending is chased
   tomorrow morning, not swept under the carpet.

## Reports the owner actually uses

| Question | Report |
| --- | --- |
| How much did we make today / this week? | Dashboard, or Sales summary |
| Did the M-Pesa money actually arrive? | M-Pesa reconciliation |
| What is selling, what is dead stock? | Product performance, Inventory status |
| Who sold what? | Employee performance |
| Can we afford the rent? | Profit summary + Expense breakdown |
| Do the books balance? | Trial balance (must be zero) |

Exports are available as PDF (A4) and Excel from each report; receipts print at 58 mm
or 80 mm thermal, or A4 PDF.

## Receipts and verification

Every receipt carries a code. A customer can open
`https://<domain>/verify/<code>` to confirm the totals and the business — with no
personal details exposed. Reprints are counted, so a reprinted receipt still shows
it was a reprint.

## Alerts on the owner's phone

Install the Android app, sign in as owner, allow notifications, then tap **Enable push
alerts** in *More → Device*. Alerts arrive for: completed sales, confirmed M-Pesa,
cash sales, cancelled sales, refunds, stock-outs, low stock, pending expenses, daily
summary, and security events (role change, account suspension). Each category can be
muted, and quiet hours silence non-critical alerts overnight.

Alerts are sent at the moment the event happens, so they do not depend on a scheduler.
One daily job (18:05 Nairobi time) retries anything that failed, sends the daily
summary, and drains the outbox. Because the schedule is daily, two things happen on
request instead:

* **Expired sales release their stock during the day.** An abandoned M-Pesa prompt
  holds stock for 30 minutes; checkout and the sales list then release it (at most
  once every 10 minutes), instead of waiting for the nightly sweep.
* **Failed pushes retry on the next sale.** The next checkout, payment confirmation,
  cancellation or refund drains whatever is pending.

To force a full run — say after fixing a push token, or before closing the shop:

```bash
curl -H "Authorization: Bearer $CRON_SECRET" https://<domain>/api/cron/maintenance
```

Add `?summary=false` to skip queueing the day's summary. Running it twice is safe: the
summary is deduplicated per day and the expiry sweep skips sales it already cancelled.

### Holding cash overnight

Never leave a sale `pending_payment` at closing time. Expiry now releases the stock
during trading, but a late M-Pesa confirmation for an expired sale is no longer
expected by anyone watching the till — reconcile it from **Payments → Reconciliation**
rather than assuming it failed.

## "The database is not ready" / "No staff profile yet"

These two screens appear when someone can sign in but has no usable profile. They are
**not** account suspensions, and the app now says so instead of showing "This account is
deactivated".

| Screen | Meaning | Fix |
| --- | --- | --- |
| *The database is not ready* (with a code such as `PGRST205` / `42P01`) | The profile table could not be read — the migrations were never applied to this project | Run `supabase db push`, then `supabase/seed.sql` |
| *No staff profile yet* | Signed in, but no profile row exists — usually they registered before the migrations were applied, so the trigger never fired | Apply migrations; migration 15 backfills every `auth.users` row. For a fresh install, run `bootstrap_owner`, which now creates the profile instead of refusing |

API clients get `503 database_not_ready` for the first case and `403 no_profile` for the
second, so the Android app can tell them apart too.

## "This email address has not been confirmed yet"

New accounts must confirm their email before signing in. That is a good default — it stops
a typo from becoming a login nobody controls — but it needs a decision from the owner,
because only they can unblock someone.

The app now has a **Resend confirmation** button directly on the sign-in error, and a
second sign-up with the same address no longer dead-ends: it says the link is coming.

When email is not arriving, in order of preference:

1. **Check the address on the account.** Supabase → Authentication → Users. A typo cannot
   be confirmed by anyone.
2. **Confirm the account by hand**: in the same list, open the user and confirm their
   email (or send the confirmation from there). Nothing in the shop is affected — the
   profile already exists with `employee` access.
3. **Switch confirmation off for this project** if staff sign up at the counter and email
   delivery is unreliable: Supabase → Authentication → Providers → Email → *Confirm
   email*. Accounts still start as `employee`; roles and activation are decided by the
   owner in **Users**, so disabling confirmation does not grant anyone access to money.
4. **Fix delivery**: Supabase's built-in mailer is rate limited and unsuitable for
   production. Configure custom SMTP (Authentication → Emails) before relying on
   emailed links for password resets.

## Staff changes

* New staff: owner → **Users → Invite**, then set their role. They start as
  `employee` until you promote them.
* Someone leaves: set the profile to `suspended` (or `deactivated`). Their phone stops
  working within one request; nothing is deleted, so the audit trail survives.
* Role changes and suspensions require a written reason and are permanently audited.
