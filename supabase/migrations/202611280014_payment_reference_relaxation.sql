-- =============================================================================
-- 202611280014_payment_reference_relaxation.sql
-- -----------------------------------------------------------------------------
-- A payment can fail before it ever receives a provider reference:
--
--   * Daraja rejects the STK request itself (wrong shortcode, no credentials on a
--     demo deployment), so no CheckoutRequestID is ever issued;
--   * the customer's prompt expires and the daily maintenance sweep cancels the
--     payment without a provider reference.
--
-- The original `payments_method_reference` constraint only exempted `pending`, so
-- both paths raised a check violation. That was worse than a missing audit trail:
-- `expire_stale_sales()` aborted mid-loop, so the sale stayed open and its reserved
-- stock was never released.
--
-- The invariant that actually matters is the other direction: money that *moved*
-- (successful, refunded, reversed) must be traceable to a reference. Payments that
-- received nothing need no reference to prove it, and `failure_reason` records why.
-- =============================================================================

alter table public.payments drop constraint if exists payments_method_reference;

alter table public.payments
  add constraint payments_method_reference check (
    -- Cash and store credit have no external reference by design.
    method in ('cash', 'customer_credit')
    -- Nothing was received: a reference is not required to prove that.
    or status in ('pending', 'failed', 'cancelled')
    -- Money moved: it must be traceable to the provider or to a till reference.
    or reference is not null
    or provider_reference is not null
    or failure_reason is not null
  );

comment on constraint payments_method_reference on public.payments is
  'A successful/refunded/reversed payment must carry a reference (or be cash/credit). '
  'Pending, failed and cancelled payments may be closed without one — they received '
  'no money — so an STK request that never reached Daraja can still be settled.';
