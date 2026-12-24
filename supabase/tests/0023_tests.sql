-- Security tests for 0023. Run AFTER applying it, on a LOCAL or test database
-- (it creates fake auth users). Everything runs in one transaction that is
-- ROLLED BACK. Any failed assertion raises; success ends with the NOTICE
-- 'ALL 0023 TESTS PASSED'. Run the whole file at once (keep the final ROLLBACK).
begin;

create schema t0023;
grant usage on schema t0023 to anon, authenticated;
-- rows affected/returned, or -1 if the statement was refused
create function t0023.n(q text) returns int language plpgsql as $$
declare n int;
begin
  execute q; get diagnostics n = row_count; return n;
exception when insufficient_privilege or raise_exception then return -1;
end $$;
create function t0023.id(k int) returns uuid language sql immutable as
  $$ select ('00000000-0000-0000-0023-' || lpad(k::text, 12, '0'))::uuid $$;
-- null = anon, 0 = trusted (no JWT), else user k
create function t0023.act_as(k int) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', case when k is null then '{"role":"anon"}' when k = 0 then ''
    else json_build_object('sub', t0023.id(k), 'role', 'authenticated')::text end, true);
  if k = 0 then return; end if;
  perform set_config('role', case when k is null then 'anon' else 'authenticated' end, true);
end $$;

-- 1 rep, 2 inactive rep, 3 flagged rep, 4 manager, 5 super admin, 6 flagged super admin,
-- 7 inactive super admin, 8 non-rep
insert into auth.users (id, email, encrypted_password)
  select t0023.id(k), 't0023-' || k || '@test.invalid', 'hash-' || k from generate_series(1, 8) k;
insert into reps (id, auth_user_id, name, login_alias, active, must_change_pin, is_manager, is_super_admin)
  select t0023.id(100 + k), t0023.id(k), 'T0023 ' || k, 't0023-' || k,
         k not in (2, 7), k in (3, 6), k = 4, k in (5, 6, 7)
  from generate_series(1, 7) k;

insert into customers (id, name, normalized_key) values (t0023.id(200), 'T0023', 'T0023|');
insert into customer_contacts (customer_id, rep_id, name) values (t0023.id(200), t0023.id(101), 'c');
insert into customer_visits (customer_id, rep_id, note) values (t0023.id(200), t0023.id(101), 'v');
insert into announcements (author_rep_id, title, message) values (t0023.id(104), 't', 'm');
insert into product_assessment_sessions (id, visit_id, customer_id, rep_id, assessment_status, completed_at)
  select t0023.id(203), id, customer_id, rep_id, 'completed', now() from customer_visits where customer_id = t0023.id(200);
insert into product_assessment_items (session_id, product_id)
  select t0023.id(203), id from slow_moving_products limit 1;
-- own rows for each rep, so "own rows" policies cannot hide a gap
insert into competitor_logs (rep_id, competitor_name, product, price, unit)
  select t0023.id(100 + k), 'x', 'p', 1, 'u' from generate_series(1, 7) k;
insert into deals (rep_id, product_id, product_name, customer_name, quantity)
  select t0023.id(100 + k), 'p', 'p', 'c', 1 from generate_series(1, 7) k;
insert into sample_requests (rep_id, customer_name, product_name)
  select t0023.id(100 + k), 'c', 'p' from generate_series(1, 7) k;
insert into balian_feedback (customer_id, rep_id, feedback_status)
  select t0023.id(200), t0023.id(100 + k), 'interested' from generate_series(1, 7) k;
insert into storage.objects (bucket_id, name)
  select b, t0023.id(100 + k) || '/seed.jpg' from generate_series(1, 7) k, unnest(array['rep-photos', 'intel-photos']) b;

do $$
declare
  k int; t text; n int;
  photos text := 'select * from storage.objects where bucket_id in (''rep-photos'', ''intel-photos'')';
  tables text[] := array['announcements','balian_feedback','competitor_logs','customer_contacts','customer_visits',
    'customers','deals','product_assessment_items','product_assessment_sessions','sample_requests',
    'slow_moving_products','slow_moving_item_facts'];
begin
  -- ===== coverage (also catches future tables without the policy) =====
  assert not exists (
    select 1 from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
      and (not c.relrowsecurity or not exists (select 1 from pg_policy p where p.polrelid = c.oid and not p.polpermissive))
  ), 'a public table lacks RLS or a restrictive policy';
  assert (select count(*) from storage.buckets where id in ('rep-photos', 'intel-photos') and not public) = 2,
    'photo buckets are not both private';
  assert (select pin_reset_fp from reps where id = t0023.id(103)) = pin_fp(t0023.id(3)), 'no fingerprint on insert';
  assert (select pin_reset_fp from reps where id = t0023.id(103)) not like '%hash%', 'password hash stored';

  -- ===== anon, non-rep, inactive, flagged: no data, no photos =====
  foreach k in array array[null, 8, 2, 3, 6, 7]::int[] loop
    reset role; perform t0023.act_as(k);
    foreach t in array tables loop
      n := t0023.n('select * from public.' || t);
      assert n <= 0, format('user %s read %s rows from %s', k, n, t);
    end loop;
    n := t0023.n('select * from public.reps');
    if k between 1 and 7 then
      assert n = 1 and (select auth_user_id from reps) = t0023.id(k), format('user %s must see only own rep row', k);
    else
      assert n <= 0, format('user %s read reps', k);
    end if;
    assert t0023.n(photos) <= 0, format('user %s sees photos', k);

    assert t0023.n($q$select get_or_create_customer('T0023 EVIL')$q$) = -1, format('user %s created a customer', k);
    assert t0023.n($q$update customer_contacts set name = 'hacked'$q$) <= 0, format('user %s edited contacts', k);
    assert t0023.n($q$delete from customer_contacts$q$) <= 0, format('user %s deleted contacts', k);
    assert t0023.n($q$update deals set status = 'declined'$q$) <= 0, format('user %s updated deals', k);
    assert t0023.n($q$update reps set phone = '0'$q$) <= 0, format('user %s updated reps', k);
    assert t0023.n($q$update reps set must_change_pin = false$q$) <= 0, format('user %s cleared a PIN flag', k);
    assert t0023.n(format('select start_product_assessment(%L)', t0023.id(200))) = -1, 'assessment started';
    assert t0023.n(format('select complete_product_assessment(%L)', t0023.id(203))) = -1, 'assessment completed';
    if k is not null then
      assert not sm_is_super_admin(), format('user %s counts as super admin', k);
      assert sm_current_rep_id() is null, format('user %s counts as a rep', k);
      assert t0023.n(format('insert into customer_contacts (customer_id, rep_id, name) values (%L, %L, ''x'')',
        t0023.id(200), t0023.id(100 + k))) = -1, format('user %s inserted a contact', k);
      assert t0023.n(format('insert into storage.objects (bucket_id, name) values (''rep-photos'', %L)',
        t0023.id(100 + k) || '/a.jpg')) = -1, format('user %s uploaded a photo', k);
    end if;
    assert t0023.n(format('select pin_fp(%L)', t0023.id(3))) = -1, format('user %s ran pin_fp', k);
  end loop;

  -- ===== active rep, manager, super admin work normally =====
  foreach k in array array[1, 4, 5] loop
    reset role; perform t0023.act_as(k);
    assert t0023.n($q$select * from reps where name like 'T0023%'$q$) = 7, format('user %s cannot list reps', k);
    assert t0023.n(photos || $q$ and name like '%/seed.jpg'$q$) >= 14, format('user %s cannot see photos', k);
    foreach t in array tables loop
      assert t0023.n('select * from public.' || t) >= 1, format('user %s cannot read %s', k, t);
    end loop;
    assert t0023.n(format('select get_or_create_customer(%L)', 'T0023 NEW ' || k)) = 1, 'create customer';
    assert t0023.n(format('insert into storage.objects (bucket_id, name) values (''intel-photos'', %L)',
      t0023.id(100 + k) || '/a.jpg')) = 1, 'own photo upload';
    assert t0023.n(format('update storage.objects set name = %L where name = %L',
      t0023.id(100 + k) || '/b.jpg', t0023.id(100 + k) || '/a.jpg')) = 1, 'own photo replace';
    assert t0023.n(format('update reps set phone = ''1'' where id = %L', t0023.id(100 + k))) = 1, 'own phone';
    assert t0023.n(format('insert into balian_feedback (customer_id, feedback_status) values (%L, ''interested'')',
      t0023.id(200))) = 1, 'balian insert';
    assert t0023.n(format('select start_product_assessment(%L)', t0023.id(200))) = 1, 'start assessment';
  end loop;
  assert t0023.n($q$select pin_fp(auth.uid())$q$) = -1, 'super admin ran pin_fp';

  reset role; perform t0023.act_as(1);
  assert t0023.n(format('update reps set is_super_admin = true where id = %L', t0023.id(101))) = -1, 'rep self-promoted';
  assert t0023.n(format('insert into storage.objects (bucket_id, name) values (''rep-photos'', %L)',
    t0023.id(103) || '/a.jpg')) = -1, 'rep uploaded into another folder';
  -- unflagged rep: mark_pin_changed is a harmless no-op; client fingerprint ignored
  assert t0023.n('select mark_pin_changed()') = 1, 'unflagged mark_pin_changed';
  assert t0023.n(format('update reps set pin_reset_fp = ''x'' where id = %L', t0023.id(101))) = 1, 'fp update';
  assert (select pin_reset_fp from reps where id = t0023.id(101)) is null, 'client fingerprint stored (rep)';

  -- ===== forced PIN change cannot be skipped =====
  foreach k in array array[3, 6] loop
    reset role; perform t0023.act_as(k);
    assert t0023.n('select mark_pin_changed()') = -1, format('user %s skipped the PIN change', k);
  end loop;

  -- a super admin cannot clear it either, nor fake the fingerprint
  reset role; perform t0023.act_as(5);
  assert t0023.n(format('update reps set must_change_pin = false where id = %L', t0023.id(103))) = -1, 'SA cleared flag';
  assert t0023.n(format('update reps set must_change_pin = false, pin_reset_fp = ''x'' where id = %L', t0023.id(103))) = -1,
    'SA cleared flag with fake fingerprint';
  assert t0023.n(format('update reps set pin_reset_fp = ''x'' where id = %L', t0023.id(103))) = 1, 'SA fp update';
  assert (select pin_reset_fp from reps where id = t0023.id(103)) <> 'x', 'client fingerprint stored (SA)';

  foreach k in array array[3, 6] loop
    for i in 1..2 loop -- the second round is a second reset
      reset role; perform t0023.act_as(0);
      if i = 2 then
        update reps set must_change_pin = true where id = t0023.id(100 + k);
        perform t0023.act_as(k);
        assert t0023.n('select mark_pin_changed()') = -1, format('user %s skipped the second PIN change', k);
        assert t0023.n('select * from customers') = 0, 'access during second reset';
        reset role; perform t0023.act_as(0);
      end if;
      update auth.users set encrypted_password = 'new-' || k || '-' || i where id = t0023.id(k);
      perform t0023.act_as(k);
      assert t0023.n('select * from customers') = 0, 'access before the flag is cleared';
      assert t0023.n('select mark_pin_changed()') = 1, format('user %s cannot finish the PIN change', k);
      assert not (select must_change_pin from reps where auth_user_id = auth.uid()), 'flag still set';
      assert t0023.n('select * from customers') >= 1 and t0023.n(photos) >= 14, 'access did not return';
    end loop;
  end loop;

  -- super admin sets the flag from the app: fingerprint is taken, then a real change clears it
  reset role; perform t0023.act_as(5);
  assert t0023.n(format('update reps set must_change_pin = true, pin_reset_fp = ''x'' where id = %L', t0023.id(103))) = 1, 'SA flag';
  assert t0023.n(format('update reps set must_change_pin = false where id = %L', t0023.id(103))) = -1, 'SA undid flag';
  reset role; perform t0023.act_as(0);
  update auth.users set encrypted_password = 'new-3-3' where id = t0023.id(3);
  perform t0023.act_as(5);
  assert t0023.n(format('update reps set must_change_pin = false where id = %L', t0023.id(103))) = 1,
    'direct update refused after the PIN changed';

  reset role;
  raise notice 'ALL 0023 TESTS PASSED';
end $$;

rollback;
