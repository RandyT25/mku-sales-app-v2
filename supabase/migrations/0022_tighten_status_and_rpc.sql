-- Tightens two loose rules:
--   1. Someone not logged in can no longer call get_or_create_customer() or
--      mark_pin_changed() (functions are executable by everyone by default).
--   2. A plain rep can no longer approve their own deal, edit a deal after
--      logging it, or skip sample steps. Managers and Super Admins are not limited.
--
-- How to apply: publish the app first, then paste this whole file into the
-- Supabase SQL editor and run it. Safe to re-run.
-- Rollback of part 2 (triggers first, then the function):
--   drop trigger if exists trg_enforce_request_status on deals;
--   drop trigger if exists trg_enforce_request_status on sample_requests;
--   drop function if exists enforce_request_status();

begin;

revoke execute on function get_or_create_customer(text, text) from public, anon;
revoke execute on function mark_pin_changed() from public, anon;
grant execute on function get_or_create_customer(text, text) to authenticated;
grant execute on function mark_pin_changed() to authenticated;

-- tg_argv[0] = the only status a plain rep may create a row with.
-- Plain `raise exception` (code P0001) on purpose: the app relies on that code.
create or replace function enforce_request_status()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- No JWT (service_role, SQL editor): already trusted, same as 0014.
  if auth.uid() is null
     or exists (select 1 from reps where auth_user_id = auth.uid() and (is_manager or is_super_admin))
  then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if new.status is distinct from tg_argv[0] then
      raise exception 'New requests must start as %', tg_argv[0];
    end if;
    return new;
  end if;

  if tg_table_name = 'deals'
     and to_jsonb(new) - array['status', 'updated_at'] is distinct from to_jsonb(old) - array['status', 'updated_at']
  then
    raise exception 'Only the status of a deal can be changed';
  end if;

  -- Same status is allowed: the app's offline queue may send an update twice.
  -- Sample steps mirror stepPatch() in features/samples-logic.js.
  if new.status is distinct from old.status
     and (tg_table_name || ':' || old.status || '>' || new.status) not in (
       'deals:pending>declined',
       'sample_requests:requested>sent',
       'sample_requests:requested>cancelled',
       'sample_requests:sent>feedback',
       'sample_requests:sent>cancelled',
       'sample_requests:feedback>done',
       'sample_requests:feedback>cancelled')
  then
    raise exception 'You cannot change this from % to %', old.status, new.status;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_enforce_request_status on deals;
create trigger trg_enforce_request_status
  before insert or update on deals
  for each row execute function enforce_request_status('pending');

drop trigger if exists trg_enforce_request_status on sample_requests;
create trigger trg_enforce_request_status
  before insert or update on sample_requests
  for each row execute function enforce_request_status('requested');

commit;
