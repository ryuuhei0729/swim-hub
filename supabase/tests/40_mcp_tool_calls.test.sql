-- =============================================================================
-- pgTAP: mcp_tool_calls (MCP サーバのツール呼び出しログ) の構造・RLS・GRANT・定期削除・週次レポートの分類
--
-- 仕様: docs/specs/mcp-server.md 5章 (2行目) / 完了条件 A12
--   `mcp_tool_calls` (user_id・tool・client_name・status・error_code・duration_ms・created_at)。
--   本文 (タイム・メモ) は保存しない。90日で消す。RLS・GRANT・週次レポートの分類を同じ migration に入れる。
--   Worker の env に service_role は無い (A15) ので、ログは利用者本人の権限 (authenticated) で書く。
--
-- QA が決めたこと (仕様に無く、Developer と合わせる。報告に書いた):
--   - status の値は、成功 'ok'・失敗 'error' を使う (この2つが入ることだけを見る)
--   - 保護者アカウントは MCP を使えない (Contract 11章 裁定1)。mcp_tool_calls にも他のテーブルと同じく
--     guardian_read_only_guard を付け、保護者はログを書けない (25_guardian_read_only の全テーブル検査も緑のまま)
--   - 定期削除のジョブ名は決めない。command に mcp_tool_calls を含む cron ジョブが1つあり、
--     実行すると 90日より古い行だけが消えることを見る
--   - 週次レポートでは、mcp_tool_calls を未分類に出さず、週内の件数を数える指標がある
--     (指標名は名前に mcp を含むことだけを決める。週内に3行足すと、その指標がちょうど3増えることを見る)
--
-- 実行: bash supabase/tests/fixtures/run_pgtap.sh 40
--       (隔離 DB なら PGPORT=54399 bash supabase/tests/fixtures/run_pgtap.sh 40)
-- 全フィクスチャは rollback で消える。
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;

select plan(34);

create function public.qa_login_as(p_uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_uid::text, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

create function public.qa_login_anon() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '', true);
  perform set_config('role', 'anon', true);
end $$;

create function public.qa_logout() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '', true);
  perform set_config('role', 'postgres', true);
end $$;

-- 'rows=N' か 'error=<SQLSTATE>' を返す (RLS の 0 行と例外を区別する)
create function public.qa_try(p_sql text) returns text language plpgsql as $$
declare
  v_rows int;
begin
  execute p_sql;
  get diagnostics v_rows = row_count;
  return 'rows=' || v_rows;
exception when others then
  return 'error=' || sqlstate;
end $$;

-- -----------------------------------------------------------------------------
-- フィクスチャ (postgres)   ID: 4040xxxx-0000-4000-a000-0000000000NN
--   ユーザー 01 a (MCP の利用者) / 02 b (別の利用者) / 03 g (チーム T の保護者アカウント) / 04 admin (チーム T の管理者)
-- -----------------------------------------------------------------------------
insert into auth.users (id, email)
select ('40400000-0000-4000-a000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'qa-mcp-log-' || n || '@example.test'
from generate_series(1, 4) n;
insert into public.users (id, name)
select id, email from auth.users where email like 'qa-mcp-log-%@example.test'
on conflict (id) do nothing;

insert into public.teams (id, name, invite_code, created_by) values
  ('40401000-0000-4000-a000-000000000001', 'QA MCP LOG T', 'QA-MCP-LOG-T', '40400000-0000-4000-a000-000000000004');
insert into public.team_memberships (team_id, user_id, role, status, is_active, joined_at, is_swimmer) values
  ('40401000-0000-4000-a000-000000000001', '40400000-0000-4000-a000-000000000004', 'admin',    'approved', true, '2026-01-01', true),
  ('40401000-0000-4000-a000-000000000001', '40400000-0000-4000-a000-000000000001', 'user',     'approved', true, '2026-01-01', true),
  ('40401000-0000-4000-a000-000000000001', '40400000-0000-4000-a000-000000000003', 'guardian', 'approved', true, '2026-01-01', false);

-- =============================================================================
-- A. 構造
-- =============================================================================
select has_table('public', 'mcp_tool_calls', 'A-1: public.mcp_tool_calls がある');
select has_column('public', 'mcp_tool_calls', 'user_id', 'A-2: user_id がある');
select has_column('public', 'mcp_tool_calls', 'tool', 'A-3: tool がある');
select has_column('public', 'mcp_tool_calls', 'client_name', 'A-4: client_name がある');
select has_column('public', 'mcp_tool_calls', 'status', 'A-5: status がある');
select has_column('public', 'mcp_tool_calls', 'error_code', 'A-6: error_code がある');
select has_column('public', 'mcp_tool_calls', 'duration_ms', 'A-7: duration_ms がある');
select has_column('public', 'mcp_tool_calls', 'created_at', 'A-8: created_at がある');
-- 本文 (タイム・メモ・入力・出力) を持つ列が無い = 仕様の7列と主キー (id) 以外の列が無い
select is(
  (select array_agg(column_name::text order by column_name) from information_schema.columns
    where table_schema = 'public' and table_name = 'mcp_tool_calls'
      and column_name not in ('id', 'user_id', 'tool', 'client_name', 'status', 'error_code', 'duration_ms', 'created_at')),
  null::text[], 'A-9: 仕様の7列 (と id) 以外の列が無い (本文を保存しない)');
select col_not_null('public', 'mcp_tool_calls', 'user_id', 'A-10: user_id は NOT NULL');
select col_not_null('public', 'mcp_tool_calls', 'created_at', 'A-11: created_at は NOT NULL');
select fk_ok('public', 'mcp_tool_calls', 'user_id', 'public', 'users', 'id', 'A-12: user_id → users(id)');
select ok(
  (select relrowsecurity from pg_class where oid = 'public.mcp_tool_calls'::regclass),
  'A-13: RLS が有効');
select ok(
  exists (select 1 from pg_trigger
           where tgrelid = 'public.mcp_tool_calls'::regclass and tgname = 'guardian_read_only_guard' and not tgisinternal),
  'A-14: guardian_read_only_guard トリガが付いている (保護者は MCP を使えない。裁定1)');

-- =============================================================================
-- B. RLS・GRANT
-- =============================================================================
-- 本人は自分のログを書ける (Worker は本人の JWT で書く)
select public.qa_login_as('40400000-0000-4000-a000-000000000001');
select is(
  public.qa_try($$ insert into public.mcp_tool_calls (user_id, tool, client_name, status, error_code, duration_ms)
                   values ('40400000-0000-4000-a000-000000000001', 'list_my_records', 'Claude', 'ok', null, 42) $$),
  'rows=1', 'B-1: 本人は自分のログを INSERT できる');
select is(
  public.qa_try($$ insert into public.mcp_tool_calls (user_id, tool, client_name, status, error_code, duration_ms)
                   values ('40400000-0000-4000-a000-000000000001', 'get_event_progress', 'ChatGPT', 'error', 'invalid_input', 8) $$),
  'rows=1', 'B-2: 失敗のログ (status = error・error_code あり) も INSERT できる');
-- 他人の user_id では書けない
select is(
  public.qa_try($$ insert into public.mcp_tool_calls (user_id, tool, client_name, status, error_code, duration_ms)
                   values ('40400000-0000-4000-a000-000000000002', 'list_my_records', 'Claude', 'ok', null, 1) $$),
  'error=42501', 'B-3: 他人の user_id では INSERT できない (RLS)');
select public.qa_logout();

-- 他人のログは見えず、変更・削除もできない
select public.qa_login_as('40400000-0000-4000-a000-000000000002');
select is(
  (select count(*)::int from public.mcp_tool_calls where user_id = '40400000-0000-4000-a000-000000000001'),
  0, 'B-4: 他人のログは SELECT で見えない');
select ok(
  public.qa_try($$ update public.mcp_tool_calls set status = 'error'
                   where user_id = '40400000-0000-4000-a000-000000000001' $$) in ('rows=0', 'error=42501'),
  'B-5: 他人のログを UPDATE できない');
select ok(
  public.qa_try($$ delete from public.mcp_tool_calls
                   where user_id = '40400000-0000-4000-a000-000000000001' $$) in ('rows=0', 'error=42501'),
  'B-6: 他人のログを DELETE できない');
select public.qa_logout();

-- チームの管理者でも、メンバーのログは見えない
select public.qa_login_as('40400000-0000-4000-a000-000000000004');
select is(
  (select count(*)::int from public.mcp_tool_calls where user_id = '40400000-0000-4000-a000-000000000001'),
  0, 'B-7: チームの管理者もメンバーのログは見えない');
select public.qa_logout();

select is(
  (select count(*)::int from public.mcp_tool_calls where user_id = '40400000-0000-4000-a000-000000000001'),
  2, 'B-8: B-1・B-2 の2行は実際に保存されている (B-5・B-6 で消えていない)');

-- anon は何もできない
select public.qa_login_anon();
select is(
  public.qa_try($$ insert into public.mcp_tool_calls (user_id, tool, client_name, status, error_code, duration_ms)
                   values ('40400000-0000-4000-a000-000000000001', 'list_my_records', 'x', 'ok', null, 1) $$),
  'error=42501', 'B-9: anon は INSERT できない');
select is(
  public.qa_try($$ select * from public.mcp_tool_calls $$),
  'error=42501', 'B-10: anon は SELECT できない (GRANT が無い)');
select public.qa_logout();

-- 保護者アカウントは MCP を使えない (裁定1)。自分の user_id のログも書けない
select public.qa_login_as('40400000-0000-4000-a000-000000000003');
select is(
  public.qa_try($$ insert into public.mcp_tool_calls (user_id, tool, client_name, status, error_code, duration_ms)
                   values ('40400000-0000-4000-a000-000000000003', 'list_my_records', 'Claude', 'ok', null, 5) $$),
  'error=42501', 'B-11: 保護者アカウントは自分のログも書けない (guardian_read_only_guard で拒否)');
select public.qa_logout();

select ok(
  has_table_privilege('authenticated', 'public.mcp_tool_calls', 'INSERT'),
  'B-12: authenticated に INSERT の GRANT がある');
select ok(
  has_table_privilege('service_role', 'public.mcp_tool_calls', 'SELECT')
  and has_table_privilege('service_role', 'public.mcp_tool_calls', 'DELETE'),
  'B-13: service_role に SELECT・DELETE の GRANT がある (集計・定期削除)');

-- =============================================================================
-- C. 90日で消す (pg_cron のジョブを実際に実行する)
-- =============================================================================
insert into public.mcp_tool_calls (user_id, tool, client_name, status, error_code, duration_ms, created_at) values
  ('40400000-0000-4000-a000-000000000002', 'qa_old_91d', 'x', 'ok', null, 1, now() - interval '91 days'),
  ('40400000-0000-4000-a000-000000000002', 'qa_old_90d_1s', 'x', 'ok', null, 1, now() - interval '90 days' - interval '1 second'),
  ('40400000-0000-4000-a000-000000000002', 'qa_new_89d', 'x', 'ok', null, 1, now() - interval '89 days'),
  ('40400000-0000-4000-a000-000000000002', 'qa_new_now', 'x', 'ok', null, 1, now());

select case when exists (select 1 from pg_extension where extname = 'pg_cron') then
  collect_tap(
    is((select count(*)::int from cron.job where command ~* 'mcp_tool_calls'), 1,
       'C-1: mcp_tool_calls を消す cron ジョブが1つある'),
    ok((select command from cron.job where command ~* 'mcp_tool_calls' limit 1) ~* 'delete'
       and (select command from cron.job where command ~* 'mcp_tool_calls' limit 1) ~* '90',
       'C-2: ジョブは 90日を境に DELETE する'))
  else collect_tap(skip('pg_cron 無効環境のためジョブ登録の検証をスキップ', 2))
end;

do $$
declare
  v_cmd text;
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    select command into v_cmd from cron.job where command ~* 'mcp_tool_calls' limit 1;
    if v_cmd is not null then
      execute v_cmd;
    end if;
  end if;
end $$;

select case when exists (select 1 from pg_extension where extname = 'pg_cron') then
  collect_tap(
    is((select array_agg(tool order by tool) from public.mcp_tool_calls
         where user_id = '40400000-0000-4000-a000-000000000002' and tool like 'qa_%'),
       array['qa_new_89d', 'qa_new_now']::text[],
       'C-3: ジョブを実行すると 90日より古い行だけが消え、89日前と今の行は残る'))
  else collect_tap(skip('pg_cron 無効環境のため定期削除の実行をスキップ', 1))
end;

-- =============================================================================
-- D. 週次利用レポートの分類 (A12。20_weekly_usage_report の K-1 も緑になること)
--    週 2026-11-28 (土) 〜 12-05。同じ週を2回集計し、間に週内のログを3行足す
-- =============================================================================
create temporary table qa_mcp_wr (label text primary key, result jsonb not null);
insert into qa_mcp_wr select 'before', public.generate_weekly_usage_report('2026-11-28');

insert into public.mcp_tool_calls (user_id, tool, client_name, status, error_code, duration_ms, created_at) values
  ('40400000-0000-4000-a000-000000000002', 'list_my_records', 'Claude', 'ok', null, 10, '2026-11-28 00:00:00+09'),
  ('40400000-0000-4000-a000-000000000002', 'get_my_best_times', 'Claude', 'ok', null, 10, '2026-12-01 12:00:00+09'),
  ('40400000-0000-4000-a000-000000000002', 'list_my_goals', 'ChatGPT', 'error', 'invalid_input', 10, '2026-12-04 23:59:59+09'),
  -- 週外 (前後1秒)
  ('40400000-0000-4000-a000-000000000002', 'list_my_records', 'Claude', 'ok', null, 10, '2026-11-27 23:59:59+09'),
  ('40400000-0000-4000-a000-000000000002', 'list_my_records', 'Claude', 'ok', null, 10, '2026-12-05 00:00:00+09');

insert into qa_mcp_wr select 'after', public.generate_weekly_usage_report('2026-11-28');

select ok(
  not ((select result->'uncategorized_tables' from qa_mcp_wr where label = 'after') ? 'mcp_tool_calls'),
  'D-1: mcp_tool_calls は週次レポートの未分類に出ない');
select is(
  (select array_agg(t order by t) from jsonb_array_elements_text(
     (select result->'uncategorized_tables' from qa_mcp_wr where label = 'after')) t
    where t like 'mcp%'),
  null::text[], 'D-2: mcp で始まる新しいテーブル (レート制限など) も未分類に出ない');
select ok(
  exists (
    select 1
      from jsonb_each((select result->'metrics' from qa_mcp_wr where label = 'after')) a
      join jsonb_each((select result->'metrics' from qa_mcp_wr where label = 'before')) b using (key)
     where jsonb_typeof(a.value) = 'number' and jsonb_typeof(b.value) = 'number'
       and (a.value::text)::numeric - (b.value::text)::numeric = 3
       and a.key ~* 'mcp'),
  'D-3: 週内のツール呼び出し3件 (週外の2件は除く) を数える mcp の指標がある');
select is(
  (select result->'uncategorized_tables' from qa_mcp_wr where label = 'after'),
  '[]'::jsonb, 'D-4: 未分類テーブルは0件 (20_weekly_usage_report の K-1 と同じ条件)');

select * from finish();
rollback;
