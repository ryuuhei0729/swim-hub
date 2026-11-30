-- =============================================================================
-- pgTAP: 未ログイン (anon) はメンバーシップの判定関数を呼べない。competitions の読み取りは壊れない
--        (20261202000014_revoke_anon_membership_predicates.sql / 総点検 2026-11-29 #339/#341 所見8)
--
-- 観点:
--   P-01〜04: anon は is_team_member / is_team_admin / is_pending_team_member / shares_active_team を
--             実行できない (保護者かどうかの問い合わせができない)
--   P-05:     authenticated と service_role は実行できる (RLS の評価・RPC に必要)
--   P-06:     anon の competitions の SELECT はエラーにならず 0 行 (適用されるポリシーが無い)
--   P-07:     anon が判定関数を直接呼ぶと permission denied
--   P-08〜09: ログインしたメンバーは今までどおりチームの大会と自分の個人の大会を読める
--   P-10:     anon の権限を持つ public のテーブルのうち、判定関数を呼ぶポリシーが anon に適用される
--             ものは無い (後からテーブル・ポリシーを足したときの退行を止める)
--
-- 実行: ローカル Supabase (migration 適用済み) で `supabase test db`、または
--       bash supabase/tests/fixtures/run_pgtap.sh。フィクスチャは rollback で消える。
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;

select plan(12);

create function public.qa_login_as(p_uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_uid::text, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

create function public.qa_login_anon() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  perform set_config('role', 'anon', true);
end $$;

create function public.qa_logout() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '', true);
  perform set_config('role', 'postgres', true);
end $$;

insert into auth.users (id, email) values
  ('c3400000-0000-4000-a000-00000000000a', 'qa-anonpred-a@example.test'),
  ('c3400000-0000-4000-a000-00000000000b', 'qa-anonpred-m@example.test');
insert into public.users (id, name)
select id, email from auth.users where email like 'qa-anonpred-%@example.test'
on conflict (id) do nothing;

insert into public.teams (id, name, invite_code, created_by) values
  ('d3400000-0000-4000-a000-000000000001', 'QA AnonPred Team', 'QA-ANONP-T1', 'c3400000-0000-4000-a000-00000000000a');
insert into public.team_memberships (team_id, user_id, role, status, is_active, joined_at) values
  ('d3400000-0000-4000-a000-000000000001', 'c3400000-0000-4000-a000-00000000000a', 'admin', 'approved', true, '2026-01-01'),
  ('d3400000-0000-4000-a000-000000000001', 'c3400000-0000-4000-a000-00000000000b', 'user',  'approved', true, '2026-01-01');

insert into public.competitions (id, title, date, pool_type, team_id, user_id, created_by) values
  ('f3400000-0000-4000-a000-000000000001', 'QA team meet', '2026-12-01', 1,
   'd3400000-0000-4000-a000-000000000001', null, 'c3400000-0000-4000-a000-00000000000a'),
  ('f3400000-0000-4000-a000-000000000002', 'QA personal meet', '2026-12-02', 1,
   null, 'c3400000-0000-4000-a000-00000000000b', 'c3400000-0000-4000-a000-00000000000b');

-- -----------------------------------------------------------------------------
-- 権限
-- -----------------------------------------------------------------------------
select ok(not has_function_privilege('anon', 'public.is_team_member(uuid, uuid)', 'execute'),
  'P-01: anon は is_team_member を実行できない');
select ok(not has_function_privilege('anon', 'public.is_team_admin(uuid, uuid)', 'execute'),
  'P-02: anon は is_team_admin を実行できない');
select ok(not has_function_privilege('anon', 'public.is_pending_team_member(uuid, uuid)', 'execute'),
  'P-03: anon は is_pending_team_member を実行できない');
select ok(not has_function_privilege('anon', 'public.shares_active_team(uuid, uuid)', 'execute'),
  'P-04: anon は shares_active_team を実行できない');
select ok(
  (select bool_and(has_function_privilege(r, f, 'execute'))
   from unnest(array['authenticated', 'service_role']) r,
        unnest(array['public.is_team_member(uuid, uuid)', 'public.is_team_admin(uuid, uuid)',
                     'public.is_pending_team_member(uuid, uuid)', 'public.shares_active_team(uuid, uuid)']) f),
  'P-05: authenticated と service_role は4つとも実行できる');

-- -----------------------------------------------------------------------------
-- anon
-- -----------------------------------------------------------------------------
select public.qa_login_anon();
select lives_ok($$ select count(*) from public.competitions $$,
  'P-06a: anon の competitions の SELECT はエラーにならない');
select is((select count(*)::int from public.competitions), 0,
  'P-06b: anon には competitions が 0 行');
select throws_ok($$
  select public.is_team_member('d3400000-0000-4000-a000-000000000001', 'c3400000-0000-4000-a000-00000000000b')
$$, '42501', null, 'P-07: anon が is_team_member を直接呼ぶと permission denied');
select public.qa_logout();

-- -----------------------------------------------------------------------------
-- ログインしたメンバー
-- -----------------------------------------------------------------------------
select public.qa_login_as('c3400000-0000-4000-a000-00000000000b');
select is(
  (select count(*)::int from public.competitions where id = 'f3400000-0000-4000-a000-000000000001'), 1,
  'P-08: メンバーはチームの大会を読める');
select is(
  (select count(*)::int from public.competitions where id = 'f3400000-0000-4000-a000-000000000002'), 1,
  'P-09: 本人は自分の個人の大会を読める');
select public.qa_logout();

-- -----------------------------------------------------------------------------
-- 退行の検出
-- -----------------------------------------------------------------------------
select is(
  (select array_agg(p.tablename || ':' || p.policyname order by 1)
   from pg_policies p
   where p.schemaname = 'public'
     and ('public' = any (p.roles) or 'anon' = any (p.roles))
     -- ポリシーの対象の操作について anon がテーブル権限を持つときだけ、anon がそのポリシーを評価する
     and (case p.cmd
            when 'ALL' then has_table_privilege('anon', format('public.%I', p.tablename), 'select,insert,update,delete')
            else has_table_privilege('anon', format('public.%I', p.tablename), p.cmd)
          end)
     and coalesce(p.qual, '') || coalesce(p.with_check, '')
         ~ '(is_team_member|is_team_admin|is_pending_team_member|shares_active_team)\('),
  null::text[],
  'P-10: anon が権限を持つテーブルで、判定関数を呼ぶポリシーが anon に適用されるものは無い');
select is(
  (select roles from pg_policies
   where schemaname = 'public' and tablename = 'competitions' and policyname = 'Users can view competitions'),
  array['authenticated']::name[],
  'P-11: competitions の SELECT ポリシーは authenticated だけに適用される');

select * from finish();
rollback;
