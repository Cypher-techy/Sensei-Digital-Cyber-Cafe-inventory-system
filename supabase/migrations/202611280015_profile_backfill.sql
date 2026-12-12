-- =============================================================================
-- 202611280015_profile_backfill.sql
-- -----------------------------------------------------------------------------
-- A person can end up signed in with no profile row, and nothing repaired it:
--
--   * they registered before the migrations were applied, so
--     `on_auth_user_created` did not exist yet and never fired for them;
--   * the trigger was dropped or replaced during a partial re-apply;
--   * the row was deleted.
--
-- The app used to show "This account is deactivated" for that, and
-- `bootstrap_owner()` then refused with 'Profile not found' — so the one function
-- meant to rescue a fresh install could not rescue this case. The result was an
-- account that could sign in and do nothing, with no documented way out.
--
-- This migration (1) creates the missing rows from `auth.users`, and (2) teaches
-- `bootstrap_owner` to create the profile instead of refusing.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Backfill: every auth user gets a profile, exactly as the trigger would.
-- -----------------------------------------------------------------------------
insert into public.profiles (id, full_name, email, phone, role, status)
select
  u.id,
  left(
    coalesce(
      nullif(trim(u.raw_user_meta_data ->> 'full_name'), ''),
      nullif(trim(u.raw_user_meta_data ->> 'name'), ''),
      split_part(coalesce(u.email, 'staff'), '@', 1)
    ),
    120
  ),
  u.email,
  nullif(trim(coalesce(u.raw_user_meta_data ->> 'phone', u.phone)), ''),
  -- Backfilling never grants privilege. Promotion stays an owner action.
  'employee',
  'active'
from auth.users u
on conflict (id) do nothing;

-- -----------------------------------------------------------------------------
-- 2. `bootstrap_owner` creates the profile when it is missing.
-- -----------------------------------------------------------------------------
create or replace function public.bootstrap_owner(
  p_profile_id uuid,
  p_full_name text default null
)
returns public.profiles
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_profile public.profiles;
  v_owner_exists boolean;
  v_user_exists boolean;
begin
  -- Serialise concurrent first-run attempts.
  perform pg_advisory_xact_lock(918273645);

  select exists (
    select 1 from public.profiles where role = 'owner' and status = 'active'
  ) into v_owner_exists;

  if v_owner_exists then
    raise exception 'The business already has an owner account'
      using errcode = 'insufficient_privilege';
  end if;

  -- The usual reason a profile is missing is that the person registered before the
  -- migrations were applied. The auth user exists, so the profile can be rebuilt.
  if not exists (select 1 from public.profiles where id = p_profile_id) then
    select exists (select 1 from auth.users where id = p_profile_id) into v_user_exists;

    if not v_user_exists then
      raise exception 'No auth user or profile exists with id %', p_profile_id
        using errcode = 'no_data_found';
    end if;

    insert into public.profiles (id, full_name, email, phone, role, status)
    select
      u.id,
      left(
        coalesce(
          nullif(trim(p_full_name), ''),
          nullif(trim(u.raw_user_meta_data ->> 'full_name'), ''),
          split_part(coalesce(u.email, 'staff'), '@', 1)
        ),
        120
      ),
      u.email,
      nullif(trim(coalesce(u.raw_user_meta_data ->> 'phone', u.phone)), ''),
      'employee',
      'active'
    from auth.users u
    where u.id = p_profile_id
    on conflict (id) do nothing;

    perform public.write_audit_log(
      'profile.repaired', 'profile', p_profile_id::text,
      'Missing profile recreated from the auth user during owner bootstrap',
      null, null, jsonb_build_object('reason', 'missing_profile')
    );
  end if;

  perform set_config('sensei.privileged_operation', 'on', true);

  update public.profiles
  set role = 'owner',
      full_name = coalesce(nullif(trim(p_full_name), ''), full_name),
      updated_at = now()
  where id = p_profile_id
  returning * into v_profile;

  perform set_config('sensei.privileged_operation', 'off', true);

  perform public.write_audit_log(
    'profile.owner_bootstrapped', 'profile', p_profile_id::text,
    'Initial owner account provisioned',
    jsonb_build_object('role', 'employee'),
    jsonb_build_object('role', 'owner')
  );

  return v_profile;
end
$$;

comment on function public.bootstrap_owner(uuid, text) is
  'Promotes the first owner. Creates the profile from the auth user when it is missing, '
  'which is the state left behind by a deployment whose migrations were applied after '
  'someone registered. Refuses once an active owner exists.';
