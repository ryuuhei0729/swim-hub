-- =============================================================================
-- pgTAP: チーム大会のエントリーは、受付中のときだけ一般メンバーが作成・更新・削除できる
--        (20261202000016_entries_enforce_entry_window.sql / 総点検 2026-11-29 #338 mobile 13, F19)
--
-- 受付中 = アプリの resolveEntryStatus が "open" を返す状態
--          (entry_status = 'open' かつ大会日が過去でない。過去の境界は UTC-12 の今日)
--
-- 観点:
--   E-01〜06: 一般メンバーの INSERT。open は可、before / closed / 過去の open は不可、
--             UTC-12 の今日の open は可、個人の大会は受付状況に関わらず可
--   E-06b:    team_id NULL のエントリーは自分の個人の大会にだけ付けられる (他人の個人の大会は不可)
--   E-07:     チーム大会に team_id を NULL にしたエントリーを作っても締切は効く
--   E-07b:    チーム外のユーザーは、他チームの受付中の大会に team_id NULL の自分のエントリーを作れない
--   E-08〜10: 一般メンバーの UPDATE / DELETE。受付外は 0 行、受付中は可、受付外の大会への付け替えは不可
--   E-11〜13: 管理者は受付状況に関わらず代理で作成・更新・削除できる
--   E-14:     受付外の大会でも、管理者が大会を消せばエントリーも消える (外部キーは RLS を通らない)
--   E-15:     anon は entry_write_allowed を実行できない
--   E-16a〜d: エントリーの team_id と大会のチームが食い違う組み合わせは作れない
--             (自分のチームの team_id で他チームの大会・他人の個人の大会 (締切済み)、自チームの管理者の
--             代理で他チームの大会、他チームの大会への付け替え)
--   E-17a〜d: 自分の個人の大会のエントリーは UPDATE・upsert・DELETE できる (createPersonalEntry の経路)
--   E-18a〜b: 管理者の一括登録 (createBulkEntries と同じ upsert onConflict competition_id,user_id,style_id) が通る
--
-- 日付は UTC-12 の今日を基準にした相対値で作る (20260820000000 と同じ式。フィクスチャ用)。
--
-- 実行: ローカル Supabase (migration 適用済み) で `supabase test db`、または
--       bash supabase/tests/fixtures/run_pgtap.sh。フィクスチャは rollback で消える。
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;

select plan(29);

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

create function pg_temp.aoe_today() returns date language sql stable as $$
  select (now() at time zone 'UTC' - interval '12 hours')::date
$$;

-- -----------------------------------------------------------------------------
-- フィクスチャ
--   a: team1 の管理者 / m: team1 の一般メンバー
--   大会 (すべて team1。c_personal だけ m の個人の大会):
--     c_open        open   +10日
--     c_before      before +10日
--     c_closed      closed +10日
--     c_past_open   open   UTC-12 の昨日
--     c_today_open  open   UTC-12 の今日
--     c_personal    closed 昨日 (個人の大会)
--     c_other       o の個人の大会 (先の日付・締切済み)
--     c_b           team2 の大会 (open +10日)
--   o: どのチームにも入っていない / b: team2 の管理者 (a・m は team2 に入っていない)
-- -----------------------------------------------------------------------------
insert into auth.users (id, email) values
  ('c3100000-0000-4000-a000-00000000000a', 'qa-entwin-a@example.test'),
  ('c3100000-0000-4000-a000-00000000000b', 'qa-entwin-m@example.test'),
  ('c3100000-0000-4000-a000-00000000000c', 'qa-entwin-o@example.test'),
  ('c3100000-0000-4000-a000-00000000000d', 'qa-entwin-b@example.test');

insert into public.users (id, name)
select id, email from auth.users where email like 'qa-entwin-%@example.test'
on conflict (id) do nothing;

insert into public.teams (id, name, invite_code, created_by) values
  ('d3100000-0000-4000-a000-000000000001', 'QA EntWin Team1', 'QA-ENTWIN-T1', 'c3100000-0000-4000-a000-00000000000a'),
  ('d3100000-0000-4000-a000-000000000002', 'QA EntWin Team2', 'QA-ENTWIN-T2', 'c3100000-0000-4000-a000-00000000000d');

insert into public.team_memberships (team_id, user_id, role, status, is_active, joined_at) values
  ('d3100000-0000-4000-a000-000000000001', 'c3100000-0000-4000-a000-00000000000a', 'admin', 'approved', true, '2026-01-01'),
  ('d3100000-0000-4000-a000-000000000001', 'c3100000-0000-4000-a000-00000000000b', 'user',  'approved', true, '2026-01-01'),
  ('d3100000-0000-4000-a000-000000000002', 'c3100000-0000-4000-a000-00000000000d', 'admin', 'approved', true, '2026-01-01');

insert into public.competitions (id, title, date, pool_type, team_id, user_id, created_by, entry_status) values
  ('f3100000-0000-4000-a000-000000000001', 'QA c_open',       pg_temp.aoe_today() + 10, 1,
   'd3100000-0000-4000-a000-000000000001', null, 'c3100000-0000-4000-a000-00000000000a', 'open'),
  ('f3100000-0000-4000-a000-000000000002', 'QA c_before',     pg_temp.aoe_today() + 10, 1,
   'd3100000-0000-4000-a000-000000000001', null, 'c3100000-0000-4000-a000-00000000000a', 'before'),
  ('f3100000-0000-4000-a000-000000000003', 'QA c_closed',     pg_temp.aoe_today() + 10, 1,
   'd3100000-0000-4000-a000-000000000001', null, 'c3100000-0000-4000-a000-00000000000a', 'closed'),
  ('f3100000-0000-4000-a000-000000000004', 'QA c_past_open',  pg_temp.aoe_today() - 1, 1,
   'd3100000-0000-4000-a000-000000000001', null, 'c3100000-0000-4000-a000-00000000000a', 'open'),
  ('f3100000-0000-4000-a000-000000000005', 'QA c_today_open', pg_temp.aoe_today(), 1,
   'd3100000-0000-4000-a000-000000000001', null, 'c3100000-0000-4000-a000-00000000000a', 'open'),
  ('f3100000-0000-4000-a000-000000000006', 'QA c_personal',   pg_temp.aoe_today() - 1, 1,
   null, 'c3100000-0000-4000-a000-00000000000b', 'c3100000-0000-4000-a000-00000000000b', 'closed'),
  ('f3100000-0000-4000-a000-000000000007', 'QA c_other',      pg_temp.aoe_today() + 10, 1,
   null, 'c3100000-0000-4000-a000-00000000000c', 'c3100000-0000-4000-a000-00000000000c', 'closed'),
  ('f3100000-0000-4000-a000-000000000008', 'QA c_b',          pg_temp.aoe_today() + 10, 1,
   'd3100000-0000-4000-a000-000000000002', null, 'c3100000-0000-4000-a000-00000000000d', 'open');

-- m の既存エントリー (受付中に作られたもの): c_closed / c_past_open / c_open
insert into public.entries (id, team_id, competition_id, user_id, style_id, entry_time) values
  ('a3100000-0000-4000-a000-000000000001', 'd3100000-0000-4000-a000-000000000001',
   'f3100000-0000-4000-a000-000000000003', 'c3100000-0000-4000-a000-00000000000b', 1, 30.00),
  ('a3100000-0000-4000-a000-000000000002', 'd3100000-0000-4000-a000-000000000001',
   'f3100000-0000-4000-a000-000000000004', 'c3100000-0000-4000-a000-00000000000b', 1, 30.00),
  ('a3100000-0000-4000-a000-000000000003', 'd3100000-0000-4000-a000-000000000001',
   'f3100000-0000-4000-a000-000000000001', 'c3100000-0000-4000-a000-00000000000b', 1, 30.00);

-- -----------------------------------------------------------------------------
-- 一般メンバー m
-- -----------------------------------------------------------------------------
select public.qa_login_as('c3100000-0000-4000-a000-00000000000b');

select lives_ok($$
  insert into public.entries (team_id, competition_id, user_id, style_id)
  values ('d3100000-0000-4000-a000-000000000001', 'f3100000-0000-4000-a000-000000000001',
          'c3100000-0000-4000-a000-00000000000b', 2)
$$, 'E-01: 受付中 (open・先の日付) のチーム大会には自分のエントリーを作れる');

select throws_ok($$
  insert into public.entries (team_id, competition_id, user_id, style_id)
  values ('d3100000-0000-4000-a000-000000000001', 'f3100000-0000-4000-a000-000000000002',
          'c3100000-0000-4000-a000-00000000000b', 2)
$$, '42501', null, 'E-02: 受付前 (before) のチーム大会にはエントリーを作れない');

select throws_ok($$
  insert into public.entries (team_id, competition_id, user_id, style_id)
  values ('d3100000-0000-4000-a000-000000000001', 'f3100000-0000-4000-a000-000000000003',
          'c3100000-0000-4000-a000-00000000000b', 2)
$$, '42501', null, 'E-03: 締切 (closed) のチーム大会にはエントリーを作れない');

select throws_ok($$
  insert into public.entries (team_id, competition_id, user_id, style_id)
  values ('d3100000-0000-4000-a000-000000000001', 'f3100000-0000-4000-a000-000000000004',
          'c3100000-0000-4000-a000-00000000000b', 2)
$$, '42501', null, 'E-04: 大会日が過去 (UTC-12 の昨日) なら open のままでもエントリーを作れない');

select lives_ok($$
  insert into public.entries (team_id, competition_id, user_id, style_id)
  values ('d3100000-0000-4000-a000-000000000001', 'f3100000-0000-4000-a000-000000000005',
          'c3100000-0000-4000-a000-00000000000b', 2)
$$, 'E-05: 大会日が UTC-12 の今日の open にはエントリーを作れる (DB はアプリより先に締め切らない)');

select lives_ok($$
  insert into public.entries (team_id, competition_id, user_id, style_id)
  values (null, 'f3100000-0000-4000-a000-000000000006', 'c3100000-0000-4000-a000-00000000000b', 2)
$$, 'E-06: 個人の大会は受付状況・日付に関わらずエントリーを作れる (従来どおり)');

select throws_ok($$
  insert into public.entries (team_id, competition_id, user_id, style_id)
  values (null, 'f3100000-0000-4000-a000-000000000003', 'c3100000-0000-4000-a000-00000000000b', 3)
$$, '42501', null, 'E-07: チーム大会に team_id を NULL にしたエントリーを作っても締切は効く');

select throws_ok($$
  insert into public.entries (team_id, competition_id, user_id, style_id)
  values (null, 'f3100000-0000-4000-a000-000000000007', 'c3100000-0000-4000-a000-00000000000b', 2)
$$, '42501', null, 'E-06b: 他人の個人の大会には team_id NULL のエントリーを作れない');

-- エントリーの team_id と大会のチームの食い違い
select throws_ok($$
  insert into public.entries (team_id, competition_id, user_id, style_id)
  values ('d3100000-0000-4000-a000-000000000001', 'f3100000-0000-4000-a000-000000000008',
          'c3100000-0000-4000-a000-00000000000b', 2)
$$, '42501', null, 'E-16a: 自分のチームの team_id で他チームの受付中の大会にエントリーを作れない');
select throws_ok($$
  insert into public.entries (team_id, competition_id, user_id, style_id)
  values ('d3100000-0000-4000-a000-000000000001', 'f3100000-0000-4000-a000-000000000007',
          'c3100000-0000-4000-a000-00000000000b', 3)
$$, '42501', null, 'E-16b: 自分のチームの team_id で他人の個人の大会 (締切済み) にエントリーを作れない');
select throws_ok($$
  update public.entries set competition_id = 'f3100000-0000-4000-a000-000000000008'
  where id = 'a3100000-0000-4000-a000-000000000003'
$$, '42501', null, 'E-16c: 自分のエントリーを team_id はそのままで他チームの大会へ付け替えられない');

-- 自分の個人の大会 (E-06 で作った style 2 の行)
update public.entries set entry_time = 40.00
where competition_id = 'f3100000-0000-4000-a000-000000000006'
  and user_id = 'c3100000-0000-4000-a000-00000000000b' and style_id = 2;
select public.qa_logout();
select is(
  (select entry_time from public.entries
   where competition_id = 'f3100000-0000-4000-a000-000000000006'
     and user_id = 'c3100000-0000-4000-a000-00000000000b' and style_id = 2),
  40.00::numeric, 'E-17a: 自分の個人の大会のエントリーを UPDATE できる');
select public.qa_login_as('c3100000-0000-4000-a000-00000000000b');
select lives_ok($$
  insert into public.entries (team_id, competition_id, user_id, style_id, entry_time)
  values (null, 'f3100000-0000-4000-a000-000000000006', 'c3100000-0000-4000-a000-00000000000b', 2, 50.00)
  on conflict (competition_id, user_id, style_id) do update set entry_time = excluded.entry_time
$$, 'E-17b: 自分の個人の大会のエントリーを upsert できる (既存の行あり)');
select public.qa_logout();
select is(
  (select entry_time from public.entries
   where competition_id = 'f3100000-0000-4000-a000-000000000006'
     and user_id = 'c3100000-0000-4000-a000-00000000000b' and style_id = 2),
  50.00::numeric, 'E-17c: upsert で自分の個人の大会のエントリーが更新される');
select public.qa_login_as('c3100000-0000-4000-a000-00000000000b');
delete from public.entries
where competition_id = 'f3100000-0000-4000-a000-000000000006'
  and user_id = 'c3100000-0000-4000-a000-00000000000b';
select public.qa_logout();
select is(
  (select count(*)::int from public.entries where competition_id = 'f3100000-0000-4000-a000-000000000006'),
  0, 'E-17d: 自分の個人の大会のエントリーを削除できる');
select public.qa_login_as('c3100000-0000-4000-a000-00000000000b');

update public.entries set entry_time = 1.00 where id = 'a3100000-0000-4000-a000-000000000001';
delete from public.entries where id = 'a3100000-0000-4000-a000-000000000002';

update public.entries set entry_time = 29.00 where id = 'a3100000-0000-4000-a000-000000000003';

select throws_ok($$
  update public.entries set competition_id = 'f3100000-0000-4000-a000-000000000003'
  where id = 'a3100000-0000-4000-a000-000000000003'
$$, '42501', null, 'E-10: 受付中のエントリーを締切の大会へ付け替えられない');

select public.qa_logout();

select is(
  (select entry_time from public.entries where id = 'a3100000-0000-4000-a000-000000000001'),
  30.00::numeric, 'E-08: 締切の大会の自分のエントリーは更新できない (0 行)');
select is(
  (select count(*)::int from public.entries where id = 'a3100000-0000-4000-a000-000000000002'),
  1, 'E-09a: 過去の大会の自分のエントリーは削除できない (0 行)');
select is(
  (select entry_time from public.entries where id = 'a3100000-0000-4000-a000-000000000003'),
  29.00::numeric, 'E-09b: 受付中の大会の自分のエントリーは更新できる');

-- -----------------------------------------------------------------------------
-- チーム外のユーザー o
-- -----------------------------------------------------------------------------
select public.qa_login_as('c3100000-0000-4000-a000-00000000000c');
select throws_ok($$
  insert into public.entries (team_id, competition_id, user_id, style_id)
  values (null, 'f3100000-0000-4000-a000-000000000001', 'c3100000-0000-4000-a000-00000000000c', 2)
$$, '42501', null, 'E-07b: チーム外のユーザーは他チームの受付中の大会に team_id NULL の自分のエントリーを作れない');
select public.qa_logout();

-- -----------------------------------------------------------------------------
-- 管理者 a
-- -----------------------------------------------------------------------------
select public.qa_login_as('c3100000-0000-4000-a000-00000000000a');

select lives_ok($$
  insert into public.entries (team_id, competition_id, user_id, style_id)
  values ('d3100000-0000-4000-a000-000000000001', 'f3100000-0000-4000-a000-000000000003',
          'c3100000-0000-4000-a000-00000000000b', 4)
$$, 'E-11: 管理者は締切の大会にもメンバーのエントリーを代理で作れる');

select throws_ok($$
  insert into public.entries (team_id, competition_id, user_id, style_id)
  values ('d3100000-0000-4000-a000-000000000001', 'f3100000-0000-4000-a000-000000000008',
          'c3100000-0000-4000-a000-00000000000b', 5)
$$, '42501', null, 'E-16d: 管理者は自チームの team_id で他チームの大会にメンバーの代理エントリーを作れない');

-- createBulkEntries と同じ形 (team_id = 大会のチーム、onConflict competition_id,user_id,style_id)
select lives_ok($$
  insert into public.entries (team_id, competition_id, user_id, style_id, entry_time)
  values ('d3100000-0000-4000-a000-000000000001', 'f3100000-0000-4000-a000-000000000001',
          'c3100000-0000-4000-a000-00000000000b', 1, 27.00),
         ('d3100000-0000-4000-a000-000000000001', 'f3100000-0000-4000-a000-000000000001',
          'c3100000-0000-4000-a000-00000000000b', 6, 70.00)
  on conflict (competition_id, user_id, style_id) do update set entry_time = excluded.entry_time
$$, 'E-18a: 管理者の一括登録の upsert (既存の行の更新と新規を含む) が通る');

update public.entries set entry_time = 28.00 where id = 'a3100000-0000-4000-a000-000000000001';
delete from public.entries where id = 'a3100000-0000-4000-a000-000000000002';

select public.qa_logout();

select is(
  (select entry_time from public.entries where id = 'a3100000-0000-4000-a000-000000000001'),
  28.00::numeric, 'E-12: 管理者は締切の大会のメンバーのエントリーを更新できる');
select is(
  (select array_agg(entry_time order by style_id) from public.entries
   where competition_id = 'f3100000-0000-4000-a000-000000000001'
     and user_id = 'c3100000-0000-4000-a000-00000000000b' and style_id in (1, 6)),
  array[27.00, 70.00]::numeric[], 'E-18b: 一括登録の upsert で既存の行が更新され、新しい行が作られる');
select is(
  (select count(*)::int from public.entries where id = 'a3100000-0000-4000-a000-000000000002'),
  0, 'E-13: 管理者は過去の大会のメンバーのエントリーを削除できる');

select public.qa_login_as('c3100000-0000-4000-a000-00000000000a');
delete from public.competitions where id = 'f3100000-0000-4000-a000-000000000003';
select public.qa_logout();

select is(
  (select count(*)::int from public.entries where competition_id = 'f3100000-0000-4000-a000-000000000003'),
  0, 'E-14: 締切の大会を管理者が消すと、エントリーも外部キーで消える');

-- -----------------------------------------------------------------------------
-- 権限
-- -----------------------------------------------------------------------------
select ok(
  not has_function_privilege('anon', 'public.entry_write_allowed(uuid)', 'execute'),
  'E-15a: anon は entry_write_allowed を実行できない');
select ok(
  has_function_privilege('authenticated', 'public.entry_write_allowed(uuid)', 'execute'),
  'E-15b: authenticated は entry_write_allowed を実行できる (RLS の評価に必要)');

select * from finish();
rollback;
