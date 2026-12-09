-- =============================================================================
-- pgTAP: MCP の読み取りツールが「本人の行」だけを返すための前提 (A7 の読み取り・DB 側)
--
-- 仕様: docs/specs/mcp-server.md 2章「読み取りの絞り込み: 全クエリに user_id = 本人 を明示する
--       (records の RLS はチーム管理者にメンバーの記録も見せる)」/ 完了条件 A7 (読み取り)
--
-- 読み取りツールは Worker の TypeScript で PostgREST を呼ぶので、ツールそのものの検証は
-- apps/mcp/__tests__/tools/read.test.ts (クエリの引数を記録するフェイクで eq("user_id", 本人) を assert) で行う。
-- この pgTAP は、その絞り込みが「必要」かつ「どの列で絞れば足りるか」を実 DB の RLS で確かめる:
--   A. RLS だけでは、チームの管理者・チームメイトに他人の行が見える (= 明示の絞り込みが必要)
--   B. 各テーブルの本人の列で絞ると、他人の行は1件も残らない (= その列で足りる)。
--      split_times には user_id が無いので、records の user_id を通して絞る必要がある
--
-- 実行: bash supabase/tests/fixtures/run_pgtap.sh 42
--       (隔離 DB なら PGPORT=54399 bash supabase/tests/fixtures/run_pgtap.sh 42)
-- 全フィクスチャは rollback で消える。
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;

select plan(17);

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
-- フィクスチャ (postgres)   ID: 4242xxxx-0000-4000-a000-0000000000NN
--   ユーザー 01 admin (チーム T の管理者。MCP の利用者) / 02 member (チーム T のメンバー)
--   大会 (42421000): 01 admin の個人の大会 / 02 member の個人の大会 / 03 チーム T の大会 (作成者 admin)
--   記録 (42422000): 01 admin・個人 / 02 member・個人 / 03 member・チーム T / 04 admin・チーム T
--   ラップ (42425000): 各記録に1件 (NN = 記録の NN)
--   練習 (42423000): 01 admin の個人練習 / 02 member の個人練習 / 03 チーム T の練習 (作成者 admin)
--   練習ログ (42424000): 01 admin・練習01 / 02 member・練習02 / 03 admin・チーム練習03 / 04 member・チーム練習03
--   練習タイム (42426000): 各ログに1件 (NN = ログの NN)
--   目標 (42427000): 01 admin / 02 member
-- -----------------------------------------------------------------------------
insert into auth.users (id, email)
select ('42420000-0000-4000-a000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'qa-mcp-scope-' || n || '@example.test'
from generate_series(1, 2) n;
insert into public.users (id, name)
select id, email from auth.users where email like 'qa-mcp-scope-%@example.test'
on conflict (id) do nothing;

insert into public.teams (id, name, invite_code, created_by) values
  ('42428000-0000-4000-a000-000000000001', 'QA MCP SCOPE T', 'QA-MCP-SCOPE-T', '42420000-0000-4000-a000-000000000001');
insert into public.team_memberships (team_id, user_id, role, status, is_active, joined_at, is_swimmer) values
  ('42428000-0000-4000-a000-000000000001', '42420000-0000-4000-a000-000000000001', 'admin', 'approved', true, '2026-01-01', true),
  ('42428000-0000-4000-a000-000000000001', '42420000-0000-4000-a000-000000000002', 'user',  'approved', true, '2026-01-01', true);

insert into public.competitions (id, user_id, created_by, team_id, title, date, pool_type) values
  ('42421000-0000-4000-a000-000000000001', '42420000-0000-4000-a000-000000000001', '42420000-0000-4000-a000-000000000001', null, 'QA 管理者の大会', '2026-11-01', 0),
  ('42421000-0000-4000-a000-000000000002', '42420000-0000-4000-a000-000000000002', '42420000-0000-4000-a000-000000000002', null, 'QA メンバーの大会', '2026-11-02', 0),
  ('42421000-0000-4000-a000-000000000003', '42420000-0000-4000-a000-000000000001', '42420000-0000-4000-a000-000000000001',
   '42428000-0000-4000-a000-000000000001', 'QA チームの大会', '2026-11-03', 1);

insert into public.records (id, user_id, team_id, competition_id, style_id, time, pool_type) values
  ('42422000-0000-4000-a000-000000000001', '42420000-0000-4000-a000-000000000001', null, '42421000-0000-4000-a000-000000000001', 3, 60.00, 0),
  ('42422000-0000-4000-a000-000000000002', '42420000-0000-4000-a000-000000000002', null, '42421000-0000-4000-a000-000000000002', 3, 58.00, 0),
  ('42422000-0000-4000-a000-000000000003', '42420000-0000-4000-a000-000000000002', '42428000-0000-4000-a000-000000000001', '42421000-0000-4000-a000-000000000003', 3, 57.00, 1),
  ('42422000-0000-4000-a000-000000000004', '42420000-0000-4000-a000-000000000001', '42428000-0000-4000-a000-000000000001', '42421000-0000-4000-a000-000000000003', 3, 59.00, 1);

insert into public.split_times (id, record_id, distance, split_time)
select ('42425000-0000-4000-a000-0000000000' || lpad(n::text, 2, '0'))::uuid,
       ('42422000-0000-4000-a000-0000000000' || lpad(n::text, 2, '0'))::uuid, 50, 28.00 + n
from generate_series(1, 4) n;

insert into public.practices (id, user_id, created_by, team_id, date) values
  ('42423000-0000-4000-a000-000000000001', '42420000-0000-4000-a000-000000000001', '42420000-0000-4000-a000-000000000001', null, '2026-12-01'),
  ('42423000-0000-4000-a000-000000000002', '42420000-0000-4000-a000-000000000002', '42420000-0000-4000-a000-000000000002', null, '2026-12-01'),
  ('42423000-0000-4000-a000-000000000003', '42420000-0000-4000-a000-000000000001', '42420000-0000-4000-a000-000000000001',
   '42428000-0000-4000-a000-000000000001', '2026-12-02');

insert into public.practice_logs (id, user_id, practice_id, style, rep_count, set_count, distance) values
  ('42424000-0000-4000-a000-000000000001', '42420000-0000-4000-a000-000000000001', '42423000-0000-4000-a000-000000000001', 'Fr', 1, 1, 100),
  ('42424000-0000-4000-a000-000000000002', '42420000-0000-4000-a000-000000000002', '42423000-0000-4000-a000-000000000002', 'Fr', 1, 1, 100),
  ('42424000-0000-4000-a000-000000000003', '42420000-0000-4000-a000-000000000001', '42423000-0000-4000-a000-000000000003', 'Fr', 1, 1, 100),
  ('42424000-0000-4000-a000-000000000004', '42420000-0000-4000-a000-000000000002', '42423000-0000-4000-a000-000000000003', 'Fr', 1, 1, 100);

insert into public.practice_times (id, user_id, practice_log_id, rep_number, set_number, time)
select ('42426000-0000-4000-a000-0000000000' || lpad(n::text, 2, '0'))::uuid,
       case when n in (1, 3) then '42420000-0000-4000-a000-000000000001'::uuid else '42420000-0000-4000-a000-000000000002'::uuid end,
       ('42424000-0000-4000-a000-0000000000' || lpad(n::text, 2, '0'))::uuid, 1, 1, 70.00 + n
from generate_series(1, 4) n;

insert into public.goals (id, user_id, style_id, target_time) values
  ('42427000-0000-4000-a000-000000000001', '42420000-0000-4000-a000-000000000001', 3, 55.00),
  ('42427000-0000-4000-a000-000000000002', '42420000-0000-4000-a000-000000000002', 3, 55.00);

-- =============================================================================
-- A. RLS だけでは、管理者 (MCP の利用者) に他人の行が見える = 明示の絞り込みが必要
-- =============================================================================
select public.qa_login_as('42420000-0000-4000-a000-000000000001');

select is(
  (select array_agg(id::text order by id) from public.records where id::text like '42422000-%'),
  array['42422000-0000-4000-a000-000000000001', '42422000-0000-4000-a000-000000000002',
        '42422000-0000-4000-a000-000000000003', '42422000-0000-4000-a000-000000000004'],
  'A-1: records — 管理者にはチームメイトの個人の記録 (02) とチームの記録 (03) も見える');
-- ラップの RLS は「本人の記録」か「チームの記録」のラップだけを見せる (チームメイトの個人の記録 02 のラップは見えない。
-- 記録 02 自体は A-1 のとおり見える)。チームの記録 03 のラップは見える
select is(
  (select array_agg(id::text order by id) from public.split_times where id::text like '42425000-%'),
  array['42425000-0000-4000-a000-000000000001', '42425000-0000-4000-a000-000000000003',
        '42425000-0000-4000-a000-000000000004'],
  'A-2: split_times — メンバーのチームの記録 (03) のラップが管理者に見える');
select ok(
  exists (select 1 from public.practice_logs where id = '42424000-0000-4000-a000-000000000004'),
  'A-3: practice_logs — 管理者が作ったチーム練習の、メンバーのログが見える');
select ok(
  exists (select 1 from public.practice_times where id = '42426000-0000-4000-a000-000000000004'),
  'A-4: practice_times — メンバーのタイムも見える');
select ok(
  exists (select 1 from public.practices
           where id = '42423000-0000-4000-a000-000000000003' and user_id = '42420000-0000-4000-a000-000000000001'),
  'A-5: practices — チームの練習の user_id は作成者 (管理者) なので、practices.user_id で絞っても残る');
select ok(
  exists (select 1 from public.competitions
           where id = '42421000-0000-4000-a000-000000000003' and user_id = '42420000-0000-4000-a000-000000000001'),
  'A-6: competitions — チームの大会の user_id も作成者 (管理者)');
select is(
  (select count(*)::int from public.goals where id::text like '42427000-%'),
  1, 'A-7: goals — RLS で本人の目標しか見えない (他の表と違い、ここは RLS だけで絞れている)');

-- =============================================================================
-- B. 本人の列で絞ると、他人の行は1件も残らない
-- =============================================================================
select is(
  (select array_agg(id::text order by id) from public.records
    where id::text like '42422000-%' and user_id = auth.uid()),
  array['42422000-0000-4000-a000-000000000001', '42422000-0000-4000-a000-000000000004'],
  'B-1: records を user_id = 本人 で絞ると、本人の個人・チームの記録だけ');
select is(
  (select array_agg(s.id::text order by s.id) from public.split_times s
     join public.records r on r.id = s.record_id
    where s.id::text like '42425000-%' and r.user_id = auth.uid()),
  array['42425000-0000-4000-a000-000000000001', '42425000-0000-4000-a000-000000000004'],
  'B-2: split_times は records.user_id = 本人 を通して絞ると、本人の記録のラップだけ');
select hasnt_column('public', 'split_times', 'user_id',
  'B-3: split_times に user_id は無い (ラップは記録の user_id を通して絞るしかない)');
select is(
  (select array_agg(id::text order by id) from public.practice_logs
    where practice_id = '42423000-0000-4000-a000-000000000003' and user_id = auth.uid()),
  array['42424000-0000-4000-a000-000000000003'],
  'B-4: チーム練習のログを practice_logs.user_id = 本人 で絞ると、本人のログだけ');
select is(
  (select array_agg(t.id::text order by t.id) from public.practice_times t
    where t.id::text like '42426000-%' and t.user_id = auth.uid()),
  array['42426000-0000-4000-a000-000000000001', '42426000-0000-4000-a000-000000000003'],
  'B-5: practice_times を user_id = 本人 で絞ると、本人のタイムだけ');
select is(
  (select array_agg(r.id::text order by r.id) from public.records r
    where r.competition_id = '42421000-0000-4000-a000-000000000003' and r.user_id = auth.uid()),
  array['42422000-0000-4000-a000-000000000004'],
  'B-6: チームの大会の結果を records.user_id = 本人 で絞ると、本人の結果だけ');
select is(
  (select array_agg(id::text order by id) from public.practices
    where id::text like '42423000-%' and user_id = auth.uid()),
  array['42423000-0000-4000-a000-000000000001', '42423000-0000-4000-a000-000000000003'],
  'B-7: practices を user_id = 本人 で絞ると、本人の個人練習と本人が作ったチーム練習');
select public.qa_logout();

-- メンバー側から見ても同じ (メンバーは管理者の個人の記録が見える: shares_active_team)
select public.qa_login_as('42420000-0000-4000-a000-000000000002');
select ok(
  exists (select 1 from public.records where id = '42422000-0000-4000-a000-000000000001'),
  'B-8: メンバーにも管理者の個人の記録が見える (管理者に限らず、チームメイトなら絞り込みが必要)');
select is(
  (select array_agg(id::text order by id) from public.records
    where id::text like '42422000-%' and user_id = auth.uid()),
  array['42422000-0000-4000-a000-000000000002', '42422000-0000-4000-a000-000000000003'],
  'B-9: メンバーも user_id = 本人 で絞ると本人の記録だけ');
select ok(
  not exists (select 1 from public.practices where id = '42423000-0000-4000-a000-000000000001'),
  'B-10: 管理者の個人練習はメンバーに見えない (practices の RLS)');
select public.qa_logout();

select * from finish();
rollback;
