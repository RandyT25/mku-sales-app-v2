-- Security tests for 0022. Run in Supabase Studio SQL editor AFTER applying it.
-- Everything runs in one transaction that is ROLLED BACK. Any failed assertion
-- raises; success ends with the NOTICE 'ALL 0022 TESTS PASSED'.
-- Run the whole file at once (do not remove the final ROLLBACK).

begin;

do $$
declare
  a_auth uuid; a_rep uuid; m_auth uuid;
  d1 uuid; d2 uuid; s1 uuid; s2 uuid; n int; caught boolean;
begin
  select auth_user_id, id into a_auth, a_rep from reps
   where active and auth_user_id is not null
     and not coalesce(is_manager,false) and not coalesce(is_super_admin,false) order by name limit 1;
  select auth_user_id into m_auth from reps
   where active and auth_user_id is not null and (is_manager or is_super_admin)
   order by is_super_admin desc nulls last limit 1;
  assert a_auth is not null and m_auth is not null, 'need 1 plain rep + 1 manager or super admin';

  -- ===== anon: cannot call either function =====
  execute 'set local role anon';
  caught := false;
  begin perform get_or_create_customer('ZZ TEST 0022', null); exception when insufficient_privilege then caught := true; end;
  assert caught, 'T1 anon called get_or_create_customer';
  caught := false;
  begin perform mark_pin_changed(); exception when insufficient_privilege then caught := true; end;
  assert caught, 'T2 anon called mark_pin_changed';
  execute 'reset role';

  -- ===== plain rep =====
  perform set_config('request.jwt.claims', json_build_object('sub', a_auth, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  assert get_or_create_customer('ZZ TEST 0022', null) is not null, 'T3 rep cannot call get_or_create_customer';
  perform mark_pin_changed();

  caught := false;
  begin insert into deals (rep_id, product_id, product_name, customer_name, quantity, status)
        values (a_rep, 'zz', 'ZZ', 'ZZ', 1, 'fulfilled');
  exception when raise_exception then caught := true; end;
  assert caught, 'T4 rep inserted a fulfilled deal';

  insert into deals (rep_id, product_id, product_name, customer_name, quantity) values (a_rep, 'zz', 'ZZ', 'ZZ', 1) returning id into d1;
  insert into deals (rep_id, product_id, product_name, customer_name, quantity) values (a_rep, 'zz', 'ZZ', 'ZZ', 1) returning id into d2;

  for i in 1..2 loop -- the second round is an offline retry
    update deals set status = 'declined', updated_at = clock_timestamp() where id = d1;
    get diagnostics n = row_count;
    assert n = 1, 'T5 owner could not decline (or repeat it)';
  end loop;

  caught := false;
  begin update deals set status = 'fulfilled' where id = d2; exception when raise_exception then caught := true; end;
  assert caught, 'T6 owner fulfilled own deal';
  caught := false;
  begin update deals set quantity = 99 where id = d2; exception when raise_exception then caught := true; end;
  assert caught, 'T7 owner edited quantity';

  caught := false;
  begin insert into sample_requests (rep_id, customer_name, product_name, status) values (a_rep, 'ZZ', 'ZZ', 'done');
  exception when raise_exception then caught := true; end;
  assert caught, 'T8 rep inserted a done sample';

  insert into sample_requests (rep_id, customer_name, product_name) values (a_rep, 'ZZ', 'ZZ') returning id into s1;
  insert into sample_requests (rep_id, customer_name, product_name) values (a_rep, 'ZZ', 'ZZ') returning id into s2;
  update sample_requests set status = 'sent', sent_at = now(), followup_due = current_date + 3 where id = s1;
  update sample_requests set status = 'feedback', feedback_result = 'positive', followup_due = null where id = s1;
  update sample_requests set status = 'done' where id = s1;
  assert (select status from sample_requests where id = s1) = 'done', 'T9 normal sample flow broken';

  caught := false;
  begin update sample_requests set status = 'done' where id = s2; exception when raise_exception then caught := true; end;
  assert caught, 'T10 sample skipped from requested to done';

  -- ===== manager / super admin =====
  perform set_config('request.jwt.claims', json_build_object('sub', m_auth, 'role', 'authenticated')::text, true);
  update deals set status = 'held' where id = d2;
  get diagnostics n = row_count;
  assert n = 1, 'T11 manager could not hold';
  update deals set status = 'fulfilled' where id = d2;
  get diagnostics n = row_count;
  assert n = 1, 'T12 manager could not fulfil';

  execute 'reset role';
  raise notice 'ALL 0022 TESTS PASSED';
end $$;

rollback;
