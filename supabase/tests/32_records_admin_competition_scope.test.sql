-- =============================================================================
-- pgTAP: records の管理者の代理入力は、そのチームの大会 (または大会なし) の記録に限る
--        (20261202000015_records_admin_branch_competition_scope.sql / 総点検 2026-11-29 #336)
--
-- 観点:
--   R-01:     管理者は自チームの大会にメンバーの記録を代理で作れる (従来どおり)
--   R-02〜03: 管理者は、他チームの大会・メンバーの個人の大会に紐付けたチームの記録を作れない
--   R-04:     大会なし (competition_id NULL) のチームの記録は作れる
--             (大会を消すと ON DELETE SET NULL で NULL になる記録を直せるようにするため)
--   R-05:     管理者はメンバーの記録を他チームの大会へ付け替えられない
--   R-06:     管理者は大会なしになったチームの記録を更新できる
--   R-07:     管理者は他チームの大会に紐付いたチームの記録を削除できない (0 行)
--   R-08:     管理者は自チームの大会の記録を削除できる
--   R-09:     本人の枝は変えていない (自分の記録は作れる)
--
-- 実行: ローカル Supabase (migration 適用済み) で `supabase test db`、または
--       bash supabase/tests/fixtures/run_pgtap.sh。フィクスチャは rollback で消える。
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;

select plan(10);

create function public.qa_login_as(p_uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_uid::text, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

create function public.qa_logout() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '', true);
  perform set_config('role', 'postgres', true);
end $$;

-- -----------------------------------------------------------------------------
-- フィクスチャ
--   a: team1 の管理者 / m: team1 と team2 の一般メンバー / b: team2 の管理者
--   c1: team1 の大会 / c2: team2 の大会 / cp: m の個人の大会
--   r_other: m の team1 の記録なのに c2 (team2 の大会) に紐付いている行 (変更前のポリシーで作れた形)
-- -----------------------------------------------------------------------------
insert into auth.users (id, email) values
  ('c3200000-0000-4000-a000-00000000000a', 'qa-recscope-a@example.test'),
  ('c3200000-0000-4000-a000-00000000000b', 'qa-recscope-m@example.test'),
  ('c3200000-0000-4000-a000-00000000000c', 'qa-recscope-b@example.test');

insert into public.users (id, name)
select id, email from auth.users where email like 'qa-recscope-%@example.test'
on conflict (id) do nothing;

insert into public.teams (id, name, invite_code, created_by) values
  ('d3200000-0000-4000-a000-000000000001', 'QA RecScope Team1', 'QA-RECSC-T1', 'c3200000-0000-4000-a000-00000000000a'),
  ('d3200000-0000-4000-a000-000000000002', 'QA RecScope Team2', 'QA-RECSC-T2', 'c3200000-0000-4000-a000-00000000000c');

insert into public.team_memberships (team_id, user_id, role, status, is_active, joined_at) values
  ('d3200000-0000-4000-a000-000000000001', 'c3200000-0000-4000-a000-00000000000a', 'admin', 'approved', true, '2026-01-01'),
  ('d3200000-0000-4000-a000-000000000001', 'c3200000-0000-4000-a000-00000000000b', 'user',  'approved', true, '2026-01-01'),
  ('d3200000-0000-4000-a000-000000000002', 'c3200000-0000-4000-a000-00000000000c', 'admin', 'approved', true, '2026-01-01'),
  ('d3200000-0000-4000-a000-000000000002', 'c3200000-0000-4000-a000-00000000000b', 'user',  'approved', true, '2026-01-01');

insert into public.competitions (id, title, date, pool_type, team_id, user_id, created_by) values
  ('f3200000-0000-4000-a000-000000000001', 'QA c1', '2026-11-01', 1,
   'd3200000-0000-4000-a000-000000000001', null, 'c3200000-0000-4000-a000-00000000000a'),
  ('f3200000-0000-4000-a000-000000000002', 'QA c2', '2026-11-02', 1,
   'd3200000-0000-4000-a000-000000000002', null, 'c3200000-0000-4000-a000-00000000000c'),
  ('f3200000-0000-4000-a000-000000000003', 'QA cp', '2026-11-03', 1,
   null, 'c3200000-0000-4000-a000-00000000000b', 'c3200000-0000-4000-a000-00000000000b');

insert into public.records (id, user_id, competition_id, team_id, style_id, "time", pool_type, is_relaying) values
  ('a3200000-0000-4000-a000-000000000001', 'c3200000-0000-4000-a000-00000000000b',
   'f3200000-0000-4000-a000-000000000001', 'd3200000-0000-4000-a000-000000000001', 1, 30.00, 1, false),
  ('a3200000-0000-4000-a000-000000000002', 'c3200000-0000-4000-a000-00000000000b',
   null, 'd3200000-0000-4000-a000-000000000001', 1, 31.00, 1, false),
  ('a3200000-0000-4000-a000-000000000003', 'c3200000-0000-4000-a000-00000000000b',
   'f3200000-0000-4000-a000-000000000002', 'd3200000-0000-4000-a000-000000000001', 1, 32.00, 1, false);

-- -----------------------------------------------------------------------------
-- 管理者 a
-- -----------------------------------------------------------------------------
select public.qa_login_as('c3200000-0000-4000-a000-00000000000a');

select lives_ok($$
  insert into public.records (user_id, competition_id, team_id, style_id, "time", pool_type, is_relaying)
  values ('c3200000-0000-4000-a000-00000000000b', 'f3200000-0000-4000-a000-000000000001',
          'd3200000-0000-4000-a000-000000000001', 2, 60.00, 1, false)
$$, 'R-01: 管理者は自チームの大会にメンバーの記録を代理で作れる');

select throws_ok($$
  insert into public.records (user_id, competition_id, team_id, style_id, "time", pool_type, is_relaying)
  values ('c3200000-0000-4000-a000-00000000000b', 'f3200000-0000-4000-a000-000000000002',
          'd3200000-0000-4000-a000-000000000001', 2, 60.00, 1, false)
$$, '42501', null, 'R-02: 管理者は他チームの大会に紐付けたチームの記録を作れない');

select throws_ok($$
  insert into public.records (user_id, competition_id, team_id, style_id, "time", pool_type, is_relaying)
  values ('c3200000-0000-4000-a000-00000000000b', 'f3200000-0000-4000-a000-000000000003',
          'd3200000-0000-4000-a000-000000000001', 2, 60.00, 1, false)
$$, '42501', null, 'R-03: 管理者はメンバーの個人の大会に紐付けたチームの記録を作れない');

select lives_ok($$
  insert into public.records (user_id, competition_id, team_id, style_id, "time", pool_type, is_relaying)
  values ('c3200000-0000-4000-a000-00000000000b', null,
          'd3200000-0000-4000-a000-000000000001', 3, 70.00, 1, false)
$$, 'R-04: 管理者は大会なしのチームの記録を作れる');

select throws_ok($$
  update public.records set competition_id = 'f3200000-0000-4000-a000-000000000002'
  where id = 'a3200000-0000-4000-a000-000000000001'
$$, '42501', null, 'R-05: 管理者はメンバーの記録を他チームの大会へ付け替えられない');

update public.records set "time" = 30.50 where id = 'a3200000-0000-4000-a000-000000000002';
delete from public.records where id = 'a3200000-0000-4000-a000-000000000003';
delete from public.records where id = 'a3200000-0000-4000-a000-000000000001';

select public.qa_logout();

select is(
  (select "time" from public.records where id = 'a3200000-0000-4000-a000-000000000002'),
  30.50::numeric, 'R-06: 管理者は大会なしになったチームの記録を更新できる');
select is(
  (select count(*)::int from public.records where id = 'a3200000-0000-4000-a000-000000000003'),
  1, 'R-07: 管理者は他チームの大会に紐付いたチームの記録を削除できない (0 行)');
select is(
  (select count(*)::int from public.records where id = 'a3200000-0000-4000-a000-000000000001'),
  0, 'R-08: 管理者は自チームの大会の記録を削除できる');

-- -----------------------------------------------------------------------------
-- 本人 m
-- -----------------------------------------------------------------------------
select public.qa_login_as('c3200000-0000-4000-a000-00000000000b');
select lives_ok($$
  insert into public.records (user_id, competition_id, team_id, style_id, "time", pool_type, is_relaying)
  values ('c3200000-0000-4000-a000-00000000000b', 'f3200000-0000-4000-a000-000000000003',
          null, 1, 29.00, 1, false)
$$, 'R-09: 本人は自分の個人の大会の記録を作れる (本人の枝は変えていない)');
select public.qa_logout();

select ok(
  (select bool_and(coalesce(qual, '') || coalesce(with_check, '') like '%''approved''%')
   from pg_policies
   where schemaname = 'public' and tablename = 'records' and cmd in ('INSERT', 'UPDATE', 'DELETE')),
  'R-10: records の書き込みポリシーの管理者判定に status = approved がある (relay 系と同じ)');

select * from finish();
rollback;
