-- Security tests for 0021. Run in Supabase Studio SQL editor AFTER applying it.
-- Everything runs in one transaction that is ROLLED BACK. Any failed assertion
-- raises; success ends with the NOTICE 'ALL 0021 TESTS PASSED'.
-- Run the whole file at once (do not remove the final ROLLBACK).

begin;

do $$
declare
  a_auth uuid; a_rep uuid; b_auth uuid; b_rep uuid; s_auth uuid;
  cust uuid; fid uuid; n int; caught boolean;
begin
  select auth_user_id, id into a_auth, a_rep from reps
   where active and auth_user_id is not null and not coalesce(is_super_admin,false) order by name limit 1;
  select auth_user_id, id into b_auth, b_rep from reps
   where active and auth_user_id is not null and not coalesce(is_super_admin,false) and id <> a_rep order by name limit 1;
  select auth_user_id into s_auth from reps where active and is_super_admin and auth_user_id is not null limit 1;
  assert a_auth is not null and b_auth is not null and s_auth is not null, 'need 2 reps + 1 super admin';
  insert into customers (name, normalized_key, area) values ('ZZ TEST BALIAN', 'ZZ TEST BALIAN|', '') returning id into cust;

  -- rep A
  perform set_config('request.jwt.claims', json_build_object('sub', a_auth, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  insert into balian_feedback (customer_id, feedback_status) values (cust, 'price_too_high') returning id into fid;
  assert (select rep_id from balian_feedback where id = fid) = a_rep, 'T1 rep_id not from auth';
  caught := false;
  begin insert into balian_feedback (customer_id, rep_id, feedback_status) values (cust, b_rep, 'interested');
  exception when insufficient_privilege then caught := true; end;
  assert caught, 'T2 rep A wrote as rep B';
  caught := false;
  begin insert into balian_feedback (customer_id, feedback_status) values (cust, 'bogus');
  exception when check_violation then caught := true; end;
  assert caught, 'T3 invalid status accepted';
  caught := false;
  begin update balian_feedback set feedback_status = 'interested' where id = fid;
  exception when insufficient_privilege then caught := true; end;
  assert caught, 'T4 update allowed';
  delete from balian_feedback where id = fid; get diagnostics n = row_count;
  assert n = 0, 'T5 rep deleted feedback';

  -- rep B sees nothing of A's
  perform set_config('request.jwt.claims', json_build_object('sub', b_auth, 'role', 'authenticated')::text, true);
  select count(*) into n from balian_feedback where id = fid;
  assert n = 0, 'T6 rep B reads rep A feedback';

  -- super admin
  perform set_config('request.jwt.claims', json_build_object('sub', s_auth, 'role', 'authenticated')::text, true);
  select count(*) into n from balian_feedback where id = fid;
  assert n = 1, 'T7 super admin cannot read';
  delete from balian_feedback where id = fid; get diagnostics n = row_count;
  assert n = 1, 'T8 super admin cannot delete';

  -- anon
  execute 'reset role'; execute 'set local role anon';
  caught := false;
  begin perform count(*) from balian_feedback; exception when insufficient_privilege then caught := true; end;
  assert caught, 'T9 anon can read';

  execute 'reset role';
  raise notice 'ALL 0021 TESTS PASSED';
end $$;

rollback;
