-- 1. Rep and intel photos are private: only a logged-in active rep can see them.
-- 2. A deactivated rep, or one who still has to choose a new PIN, gets no data
--    from the database, even with a session that is still alive.
-- 3. The forced PIN change cannot be skipped: the flag only clears once the
--    PIN really changed.
--
-- Includes everything from the never-merged 0020 (do not apply 0020 after this).
-- Any NEW public table needs its own "active reps only" policy.
--
-- How to apply: publish the app first (it must use signed photo links), then
-- paste this whole file into the Supabase SQL editor and run it. Safe to re-run.
-- Rollback: ../migrations_rollback/0023_down.sql
begin;

do $$ begin
  if exists (select 1 from public.reps where active is null) then
    raise exception 'reps.active is null on some rows; they would be locked out. Set true/false first';
  end if;
end $$;

-- Fingerprint of the PIN at the moment a change was demanded.
alter table public.reps add column if not exists pin_reset_fp text;

-- ── helpers ──────────────────────────────────────────────────────────────
create or replace function public.is_active_rep() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.reps
                 where auth_user_id = auth.uid() and active and not must_change_pin)
$$;
revoke all on function public.is_active_rep() from public, anon;
grant execute on function public.is_active_rep() to authenticated, service_role;

-- A hash of the stored password hash. Never store the password hash itself in
-- reps: the whole team can read that table.
create or replace function public.pin_fp(uid uuid) returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select encode(sha256(convert_to(encrypted_password, 'UTF8')), 'hex') from auth.users where id = uid
$$;
revoke all on function public.pin_fp(uuid) from public, anon, authenticated;

-- ── active reps only: tables ─────────────────────────────────────────────
-- RESTRICTIVE policies AND with the existing ones, which stay as they are.
do $$
declare t text;
begin
  foreach t in array array[
    'announcements', 'balian_feedback', 'competitor_logs', 'customer_contacts', 'customer_visits',
    'customers', 'deals', 'product_assessment_items', 'product_assessment_sessions',
    'sample_requests', 'slow_moving_products']
  loop
    execute format('drop policy if exists "0020 active reps only" on public.%I', t);
    execute format('drop policy if exists "active reps only" on public.%I', t);
    execute format('create policy "active reps only" on public.%I as restrictive for all to authenticated
      using ((select public.is_active_rep())) with check ((select public.is_active_rep()))', t);
  end loop;
end $$;

-- reps: everyone may still read their own row, so login can say "inactive" or
-- ask for a new PIN. No "(select ...)" wrapper on this table: other reps
-- policies query reps, and a sub-select here causes infinite recursion.
drop policy if exists "0020 active reps or own row" on public.reps;
drop policy if exists "0020 only active reps update" on public.reps;
drop policy if exists "active reps or own row" on public.reps;
create policy "active reps or own row" on public.reps as restrictive for select to authenticated
  using (auth_user_id = auth.uid() or public.is_active_rep());
drop policy if exists "only active reps update" on public.reps;
create policy "only active reps update" on public.reps as restrictive for update to authenticated
  using (public.is_active_rep()) with check (public.is_active_rep());

-- ── active reps only: SECURITY DEFINER functions (they bypass RLS) ───────
-- start/complete_product_assessment are covered through these two helpers;
-- the slow_moving_item_facts view is security_invoker, so table RLS covers it.
create or replace function public.sm_current_rep_id() returns uuid
language sql stable security definer set search_path = public as $$
  select id from reps where auth_user_id = auth.uid() and active and not must_change_pin
$$;

create or replace function public.sm_is_super_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select is_super_admin from reps
                   where auth_user_id = auth.uid() and active and not must_change_pin), false)
$$;

create or replace function public.get_or_create_customer(p_name text, p_area text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_key text := upper(trim(p_name)) || '|' || upper(trim(coalesce(p_area, '')));
  v_id uuid;
begin
  if not is_active_rep() then
    raise exception 'not an active rep' using errcode = 'insufficient_privilege';
  end if;

  insert into customers (name, normalized_key, area)
  values (p_name, v_key, p_area)
  on conflict (normalized_key) do nothing;

  select id into v_id from customers where normalized_key = v_key;
  return v_id;
end;
$$;

revoke execute on function public.get_or_create_customer(text, text) from public, anon;
revoke execute on function public.mark_pin_changed() from public, anon;
grant execute on function public.get_or_create_customer(text, text) to authenticated;
grant execute on function public.mark_pin_changed() to authenticated;

-- ── forced PIN change ────────────────────────────────────────────────────
-- Same as 0014 plus the PIN block, which applies to super admins too.
create or replace function public.enforce_rep_self_update_columns()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  acting_is_super_admin boolean;
begin
  -- No JWT context (service_role key, or direct SQL in Studio) — these are
  -- already fully-trusted paths, so skip the column restriction entirely.
  if auth.uid() is null then
    return new;
  end if;

  new.pin_reset_fp := old.pin_reset_fp; -- never taken from the client
  if old.must_change_pin and not new.must_change_pin
     and old.pin_reset_fp is not distinct from pin_fp(old.auth_user_id)
  then
    raise exception 'Choose a new PIN first';
  end if;

  select is_super_admin into acting_is_super_admin
  from reps where auth_user_id = auth.uid();

  if coalesce(acting_is_super_admin, false) then
    return new;
  end if;

  if new.name is distinct from old.name
     or new.login_alias is distinct from old.login_alias
     or new.is_manager is distinct from old.is_manager
     or new.is_nestle is distinct from old.is_nestle
     or new.active is distinct from old.active
     or new.bisdev_category is distinct from old.bisdev_category
     or new.is_nestle_coordinator is distinct from old.is_nestle_coordinator
     or new.is_super_admin is distinct from old.is_super_admin
     or new.auth_user_id is distinct from old.auth_user_id
  then
    raise exception 'Reps may only update their own phone and photo_url';
  end if;

  return new;
end;
$$;

create or replace function public.snapshot_pin_reset() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.must_change_pin then
    new.pin_reset_fp := pin_fp(new.auth_user_id);
  end if;
  return new;
end;
$$;

-- Same-event triggers fire in name order: this one must sort after
-- trg_enforce_rep_self_update_columns, which resets pin_reset_fp.
-- Whoever resets a PIN must set the password first and the flag second
-- (reset-rep-pin does); the other way round the temporary PIN counts as new.
drop trigger if exists trg_snapshot_pin_reset on public.reps;
create trigger trg_snapshot_pin_reset
  before insert or update of must_change_pin, auth_user_id on public.reps
  for each row execute function public.snapshot_pin_reset();

update public.reps set pin_reset_fp = public.pin_fp(auth_user_id)
 where must_change_pin and pin_reset_fp is null;

-- ── photos ───────────────────────────────────────────────────────────────
drop policy if exists "public can read rep photos" on storage.objects;
drop policy if exists "public can read intel photos" on storage.objects;
drop policy if exists "0020 active reps upload sales photos" on storage.objects;
drop policy if exists "0020 active reps replace sales photos" on storage.objects;
drop policy if exists "0020 active reps delete sales photos" on storage.objects;

drop policy if exists "authenticated can read sales photos" on storage.objects;
create policy "authenticated can read sales photos" on storage.objects for select to authenticated
  using (bucket_id in ('rep-photos', 'intel-photos'));

-- Limited to the two sales buckets so other buckets are unaffected.
drop policy if exists "active reps only sales photos" on storage.objects;
create policy "active reps only sales photos" on storage.objects as restrictive for all to authenticated
  using (bucket_id not in ('rep-photos', 'intel-photos') or (select public.is_active_rep()))
  with check (bucket_id not in ('rep-photos', 'intel-photos') or (select public.is_active_rep()));

update storage.buckets set public = false where id in ('rep-photos', 'intel-photos');

commit;
