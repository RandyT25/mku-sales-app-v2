-- Intel → Balian: salesperson feedback per customer (why they do / don't buy).
-- Who is using Balian comes from the sales feed, not from this table.
-- Additive only. Needs sm_current_rep_id() / sm_is_super_admin() from 0017.
-- Rollback: supabase/migrations_rollback/0021_down.sql
--
-- Append-only: the newest row per rep+customer is the current answer.
-- rep_id comes from auth.uid() (column default + RLS check), never trusted from
-- the client.
create table balian_feedback (
  id              uuid primary key default gen_random_uuid(),
  customer_id     uuid not null references customers(id),
  rep_id          uuid not null default sm_current_rep_id() references reps(id),
  feedback_status text not null check (feedback_status in (
                    'interested','needs_sample','price_too_high','packaging_issue',
                    'uses_competitor','not_interested','not_applicable','not_familiar')),
  customer_comment text,
  details         jsonb not null default '{}'::jsonb check (jsonb_typeof(details) = 'object'),
  created_at      timestamptz not null default now()
);
create index balian_feedback_customer on balian_feedback (customer_id);
create index balian_feedback_rep on balian_feedback (rep_id, created_at desc);

alter table balian_feedback enable row level security;
create policy "reps read own balian feedback, super admins read all"
  on balian_feedback for select to authenticated
  using (rep_id = sm_current_rep_id() or sm_is_super_admin());
create policy "reps add own balian feedback"
  on balian_feedback for insert to authenticated
  with check (rep_id = sm_current_rep_id());
create policy "super admins can delete balian feedback"
  on balian_feedback for delete to authenticated using (sm_is_super_admin());
-- no update policy: send a new answer instead, history stays intact.

revoke all on balian_feedback from anon, authenticated;
grant select, insert, delete on balian_feedback to authenticated;
