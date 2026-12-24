-- Rollback for 0023. Reopens the gaps 0023 closed: photos are public again, and
-- deactivated reps / reps who skipped the PIN change can read data again.
-- Keeps the 0022 revokes (anon still cannot call the two functions).
-- Run the whole file in the Supabase SQL editor.
begin;

-- photos
update storage.buckets set public = true where id in ('rep-photos', 'intel-photos');
drop policy if exists "active reps only sales photos" on storage.objects;
drop policy if exists "authenticated can read sales photos" on storage.objects;
drop policy if exists "public can read rep photos" on storage.objects;
create policy "public can read rep photos"
  on storage.objects for select
  using (bucket_id = 'rep-photos');
drop policy if exists "public can read intel photos" on storage.objects;
create policy "public can read intel photos"
  on storage.objects for select
  using (bucket_id = 'intel-photos');

-- tables
drop policy if exists "active reps only" on public.announcements;
drop policy if exists "active reps only" on public.balian_feedback;
drop policy if exists "active reps only" on public.competitor_logs;
drop policy if exists "active reps only" on public.customer_contacts;
drop policy if exists "active reps only" on public.customer_visits;
drop policy if exists "active reps only" on public.customers;
drop policy if exists "active reps only" on public.deals;
drop policy if exists "active reps only" on public.product_assessment_items;
drop policy if exists "active reps only" on public.product_assessment_sessions;
drop policy if exists "active reps only" on public.sample_requests;
drop policy if exists "active reps only" on public.slow_moving_products;
drop policy if exists "active reps or own row" on public.reps;
drop policy if exists "only active reps update" on public.reps;

-- function bodies from 0014, 0017 and 0004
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

create or replace function public.sm_current_rep_id() returns uuid
language sql stable security definer set search_path = public as $$
  select id from reps where auth_user_id = auth.uid() and active
$$;

create or replace function public.sm_is_super_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select is_super_admin from reps where auth_user_id = auth.uid()), false)
$$;

create or replace function public.get_or_create_customer(p_name text, p_area text default null)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_key text := upper(trim(p_name)) || '|' || upper(trim(coalesce(p_area, '')));
  v_id uuid;
begin
  insert into customers (name, normalized_key, area)
  values (p_name, v_key, p_area)
  on conflict (normalized_key) do nothing;

  select id into v_id from customers where normalized_key = v_key;
  return v_id;
end;
$$;

-- PIN fingerprint
drop trigger if exists trg_snapshot_pin_reset on public.reps;
drop function if exists public.snapshot_pin_reset();
drop function if exists public.pin_fp(uuid);
-- is_active_rep() is kept: it is harmless alone, and other policies may depend on it.
alter table public.reps drop column if exists pin_reset_fp;

commit;
