-- =============================================================================
-- supabase/bootstrap-owner.sql
-- -----------------------------------------------------------------------------
-- Run this ONCE, after supabase/schema.sql has created the tables, to promote the
-- first owner.
--
-- Why it is separate: `bootstrap_owner()` refuses to run when an active owner
-- already exists, which is what stops anyone from seizing an established shop. So
-- it must be a deliberate step, not part of the schema.
--
-- Use: Supabase dashboard → SQL Editor → New query → paste → Run.
-- Safe to run again; it reports what it did and changes nothing.
-- =============================================================================

-- 1. Who can be promoted? (The first account you registered is usually the owner.)
select id, email, (email_confirmed_at is not null) as email_confirmed, created_at
from auth.users
order by created_at asc;

-- 2. Promote the earliest account if the shop has no active owner yet.
do $$
declare
  v_id uuid;
  v_email text;
begin
  if exists (select 1 from public.profiles where role = 'owner' and status = 'active') then
    raise notice 'An active owner already exists. Nothing changed.';
    return;
  end if;

  select id, email into v_id, v_email
  from auth.users
  order by created_at asc, id asc
  limit 1;

  if v_id is null then
    raise notice 'No accounts exist yet. Register at /register, then run this file again.';
    return;
  end if;

  -- Creates the profile if the person registered before the schema existed.
  perform public.bootstrap_owner(v_id, null);
  raise notice 'Promoted % to owner.', v_email;
end
$$;

-- 3. Where things stand.
select p.email, p.role, p.status, (u.email_confirmed_at is not null) as email_confirmed
from public.profiles p
join auth.users u on u.id = p.id
order by p.created_at asc;
