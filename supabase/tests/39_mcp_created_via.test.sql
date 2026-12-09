-- =============================================================================
-- pgTAP: records・competitions・practices・practice_logs の created_via (MCP サーバ PR1)
--
-- 仕様: docs/specs/mcp-server.md 5章 (migration の1行目) / 完了条件 A8
--   `created_via text NOT NULL DEFAULT 'app' CHECK (created_via IN ('app','mcp'))`
--   A8: 追加後も、既存の web・mobile (ストアの旧版を含む) の INSERT が既定値 'app' で通る。不正な値は CHECK で拒否。
--
-- 既存のアプリは created_via を送らない。ストアの旧版は列の存在を知らないまま INSERT し続けるので、
-- 「列を指定しない INSERT が 'app' で通る」ことを、アプリと同じ authenticated + RLS の経路で確かめる。
-- アプリが使う既存の RPC (replace_practice_logs) も、列を足した後に通ることを確かめる。
--
-- 実行: bash supabase/tests/fixtures/run_pgtap.sh 39
--       (隔離 DB なら PGPORT=54399 bash supabase/tests/fixtures/run_pgtap.sh 39)
-- 全フィクスチャは rollback で消える。
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;

select plan(49);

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
-- フィクスチャ (postgres)   ID: 3939xxxx-0000-4000-a000-0000000000NN
--   ユーザー 01 swimmer (アプリの利用者)
-- -----------------------------------------------------------------------------
insert into auth.users (id, email) values
  ('39390000-0000-4000-a000-000000000001', 'qa-mcp-cv-1@example.test');
insert into public.users (id, name)
select id, email from auth.users where email like 'qa-mcp-cv-%@example.test'
on conflict (id) do nothing;

-- =============================================================================
-- A. 列の定義 (4テーブル × 4 = 16)
-- =============================================================================
select has_column('public', 'records', 'created_via', 'A-1: records.created_via がある');
select col_type_is('public', 'records', 'created_via', 'text', 'A-2: records.created_via は text');
select col_not_null('public', 'records', 'created_via', 'A-3: records.created_via は NOT NULL');
select col_default_is('public', 'records', 'created_via', 'app', 'A-4: records.created_via の既定値は app');

select has_column('public', 'competitions', 'created_via', 'A-5: competitions.created_via がある');
select col_type_is('public', 'competitions', 'created_via', 'text', 'A-6: competitions.created_via は text');
select col_not_null('public', 'competitions', 'created_via', 'A-7: competitions.created_via は NOT NULL');
select col_default_is('public', 'competitions', 'created_via', 'app', 'A-8: competitions.created_via の既定値は app');

select has_column('public', 'practices', 'created_via', 'A-9: practices.created_via がある');
select col_type_is('public', 'practices', 'created_via', 'text', 'A-10: practices.created_via は text');
select col_not_null('public', 'practices', 'created_via', 'A-11: practices.created_via は NOT NULL');
select col_default_is('public', 'practices', 'created_via', 'app', 'A-12: practices.created_via の既定値は app');

select has_column('public', 'practice_logs', 'created_via', 'A-13: practice_logs.created_via がある');
select col_type_is('public', 'practice_logs', 'created_via', 'text', 'A-14: practice_logs.created_via は text');
select col_not_null('public', 'practice_logs', 'created_via', 'A-15: practice_logs.created_via は NOT NULL');
select col_default_is('public', 'practice_logs', 'created_via', 'app', 'A-16: practice_logs.created_via の既定値は app');

-- =============================================================================
-- B. 既存アプリと同じ INSERT (created_via を送らない・authenticated・RLS あり) が 'app' で通る (A8)
-- =============================================================================
select public.qa_login_as('39390000-0000-4000-a000-000000000001');

select lives_ok(
  $$ insert into public.competitions (id, user_id, title, date, pool_type)
     values ('39391000-0000-4000-a000-000000000001', '39390000-0000-4000-a000-000000000001', 'QA CV 大会', '2026-12-01', 0) $$,
  'B-1: 大会の INSERT (created_via なし) が通る');
select lives_ok(
  $$ insert into public.records (id, user_id, competition_id, style_id, time, pool_type)
     values ('39392000-0000-4000-a000-000000000001', '39390000-0000-4000-a000-000000000001',
             '39391000-0000-4000-a000-000000000001', 10, 62.34, 0) $$,
  'B-2: 記録の INSERT (created_via なし) が通る');
select lives_ok(
  $$ insert into public.practices (id, user_id, date, title)
     values ('39393000-0000-4000-a000-000000000001', '39390000-0000-4000-a000-000000000001', '2026-12-02', 'QA CV 練習') $$,
  'B-3: 練習の INSERT (created_via なし) が通る');
select lives_ok(
  $$ insert into public.practice_logs (id, user_id, practice_id, style, rep_count, set_count, distance)
     values ('39394000-0000-4000-a000-000000000001', '39390000-0000-4000-a000-000000000001',
             '39393000-0000-4000-a000-000000000001', 'Fr', 4, 2, 100) $$,
  'B-4: 練習ログの INSERT (created_via なし) が通る');

select is((select created_via from public.competitions where id = '39391000-0000-4000-a000-000000000001'),
  'app', 'B-5: 大会は created_via = app');
select is((select created_via from public.records where id = '39392000-0000-4000-a000-000000000001'),
  'app', 'B-6: 記録は created_via = app');
select is((select created_via from public.practices where id = '39393000-0000-4000-a000-000000000001'),
  'app', 'B-7: 練習は created_via = app');
select is((select created_via from public.practice_logs where id = '39394000-0000-4000-a000-000000000001'),
  'app', 'B-8: 練習ログは created_via = app');

-- 本人が mcp を書くことはできる (集計用の目印で、監査には使わない。仕様 5章)
select lives_ok(
  $$ insert into public.practices (id, user_id, date, created_via)
     values ('39393000-0000-4000-a000-000000000002', '39390000-0000-4000-a000-000000000001', '2026-12-03', 'mcp') $$,
  'B-9: created_via = mcp の INSERT は通る');
select is((select created_via from public.practices where id = '39393000-0000-4000-a000-000000000002'),
  'mcp', 'B-10: mcp がそのまま保存される');

-- アプリが使う既存の RPC (練習ログの入れ替え) も列を足した後に通り、作った行は app になる
select is(
  (public.replace_practice_logs(
     '39393000-0000-4000-a000-000000000001',
     jsonb_build_array(jsonb_build_object(
       'user_id', '39390000-0000-4000-a000-000000000001', 'style', 'Br', 'swim_category', 'Swim',
       'rep_count', 2, 'set_count', 1, 'distance', 50,
       'practice_times', jsonb_build_array(
         jsonb_build_object('rep_number', 1, 'set_number', 1, 'time', 35.5),
         jsonb_build_object('rep_number', 2, 'set_number', 1, 'time', 36.1)))))
   ->> 'success'),
  'true', 'B-11: replace_practice_logs が成功する');
select is(
  (select array_agg(created_via) from public.practice_logs where practice_id = '39393000-0000-4000-a000-000000000001'),
  array['app']::text[], 'B-12: replace_practice_logs が作ったログは created_via = app (1件だけ)');

select public.qa_logout();

-- =============================================================================
-- C. CHECK 制約: app / mcp 以外は拒否 (4テーブル × 不正値)
-- =============================================================================
-- records
select throws_ok(
  $$ insert into public.records (user_id, style_id, time, pool_type, created_via)
     values ('39390000-0000-4000-a000-000000000001', 10, 60.00, 0, 'web') $$,
  '23514', null, 'C-1: records に web は入らない (CHECK)');
select throws_ok(
  $$ insert into public.records (user_id, style_id, time, pool_type, created_via)
     values ('39390000-0000-4000-a000-000000000001', 10, 60.00, 0, null) $$,
  '23502', null, 'C-2: records に NULL は入らない (NOT NULL)');
select throws_ok(
  $$ update public.records set created_via = 'MCP' where id = '39392000-0000-4000-a000-000000000001' $$,
  '23514', null, 'C-3: records を MCP (大文字) に更新できない');
select throws_ok(
  $$ update public.records set created_via = '' where id = '39392000-0000-4000-a000-000000000001' $$,
  '23514', null, 'C-4: records を空文字に更新できない');

-- competitions
select throws_ok(
  $$ insert into public.competitions (user_id, title, date, pool_type, created_via)
     values ('39390000-0000-4000-a000-000000000001', 'x', '2026-12-01', 0, 'scanner') $$,
  '23514', null, 'C-5: competitions に scanner は入らない (CHECK)');
select throws_ok(
  $$ insert into public.competitions (user_id, title, date, pool_type, created_via)
     values ('39390000-0000-4000-a000-000000000001', 'x', '2026-12-01', 0, null) $$,
  '23502', null, 'C-6: competitions に NULL は入らない');
select throws_ok(
  $$ update public.competitions set created_via = 'App' where id = '39391000-0000-4000-a000-000000000001' $$,
  '23514', null, 'C-7: competitions を App (大文字始まり) に更新できない');

-- practices
select throws_ok(
  $$ insert into public.practices (user_id, date, created_via)
     values ('39390000-0000-4000-a000-000000000001', '2026-12-01', 'timer') $$,
  '23514', null, 'C-8: practices に timer は入らない (CHECK)');
select throws_ok(
  $$ insert into public.practices (user_id, date, created_via)
     values ('39390000-0000-4000-a000-000000000001', '2026-12-01', null) $$,
  '23502', null, 'C-9: practices に NULL は入らない');
select throws_ok(
  $$ update public.practices set created_via = 'mcp ' where id = '39393000-0000-4000-a000-000000000001' $$,
  '23514', null, 'C-10: practices を末尾空白つきの mcp に更新できない');

-- practice_logs
select throws_ok(
  $$ insert into public.practice_logs (user_id, practice_id, style, rep_count, set_count, distance, created_via)
     values ('39390000-0000-4000-a000-000000000001', '39393000-0000-4000-a000-000000000001', 'Fr', 1, 1, 50, 'ai') $$,
  '23514', null, 'C-11: practice_logs に ai は入らない (CHECK)');
select throws_ok(
  $$ insert into public.practice_logs (user_id, practice_id, style, rep_count, set_count, distance, created_via)
     values ('39390000-0000-4000-a000-000000000001', '39393000-0000-4000-a000-000000000001', 'Fr', 1, 1, 50, null) $$,
  '23502', null, 'C-12: practice_logs に NULL は入らない');

-- 許可された値はどちらも入る (C の拒否が「何でも拒否」でないことの対)
select lives_ok(
  $$ insert into public.records (user_id, style_id, time, pool_type, created_via)
     values ('39390000-0000-4000-a000-000000000001', 10, 61.00, 0, 'mcp') $$,
  'C-13: records に mcp は入る');
select lives_ok(
  $$ insert into public.records (user_id, style_id, time, pool_type, created_via)
     values ('39390000-0000-4000-a000-000000000001', 10, 61.50, 0, 'app') $$,
  'C-14: records に app (明示) は入る');
select lives_ok(
  $$ insert into public.competitions (user_id, title, date, pool_type, created_via)
     values ('39390000-0000-4000-a000-000000000001', 'y', '2026-12-01', 1, 'mcp') $$,
  'C-15: competitions に mcp は入る');
select lives_ok(
  $$ insert into public.practice_logs (user_id, practice_id, style, rep_count, set_count, distance, created_via)
     values ('39390000-0000-4000-a000-000000000001', '39393000-0000-4000-a000-000000000001', 'Fr', 1, 1, 50, 'mcp') $$,
  'C-16: practice_logs に mcp は入る');

-- =============================================================================
-- D. CHECK 制約の中身 (値の集合が仕様どおり。制約名に依存しない)
-- =============================================================================
create function pg_temp.qa_cv_check_count(p_table regclass) returns int language sql stable as $$
  select count(*)::int from pg_constraint
   where conrelid = p_table and contype = 'c'
     and pg_get_constraintdef(oid) ~ 'created_via'
     and pg_get_constraintdef(oid) ~ '''app''' and pg_get_constraintdef(oid) ~ '''mcp'''
$$;
select is(pg_temp.qa_cv_check_count('public.records'), 1, 'D-1: records に created_via の CHECK が1つ');
select is(pg_temp.qa_cv_check_count('public.competitions'), 1, 'D-2: competitions に created_via の CHECK が1つ');
select is(pg_temp.qa_cv_check_count('public.practices'), 1, 'D-3: practices に created_via の CHECK が1つ');
select is(pg_temp.qa_cv_check_count('public.practice_logs'), 1, 'D-4: practice_logs に created_via の CHECK が1つ');

-- 既存の行は列の追加で app になっている (NULL も mcp 以外の値も無い)。
-- この DB で MCP 経由の行が既に作られている可能性があるので、app / mcp 以外が無いことだけを見る
select is(
  (select count(*)::int from (
     select created_via from public.records
     union all select created_via from public.competitions
     union all select created_via from public.practices
     union all select created_via from public.practice_logs) t
   where t.created_via is null or t.created_via not in ('app', 'mcp')),
  0, 'D-5: 4テーブルの既存行に app / mcp 以外の値が無い');

select * from finish();
rollback;
