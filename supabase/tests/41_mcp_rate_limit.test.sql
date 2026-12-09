-- =============================================================================
-- pgTAP: MCP サーバのレート制限 RPC (1分 30回・1日 500回)
--
-- 仕様: docs/specs/mcp-server.md 5章 (3行目) / 完了条件 A13
--   既存の atomic_usage_reservation_rpc と同じ方式 (INSERT ... ON CONFLICT DO UPDATE ... WHERE count < limit)。
--   初期値 30回/分・500回/日。A13: 分・日の両方で効き、同時に呼ばれても上限を超えない。
--   Worker は service_role を持たない (A15) ので、本人の JWT (authenticated) で呼ぶ。
--
-- QA が決めたインターフェース (仕様に無い。Developer と合わせる。報告に書いた):
--   - RPC: public.reserve_mcp_tool_call() — 引数なし。対象は auth.uid() (他人の枠を消費させない)。
--          RETURNS TABLE (allowed boolean, limited_by text)。limited_by は拒否したとき 'minute' か 'day'、通したとき NULL
--   - カウンタのテーブル: public.mcp_rate_limits。列 user_id・window_type ('minute' | 'day')・count を持つ
--     (日の上限を確かめるために、テストが postgres で count を 499 に書き換える。ほかの列は決めない)
--   - 1分の上限で拒否された呼び出しは、日の枠を消費しない (AI の連続した再試行で1日の枠が尽きないように)
--   - カウンタの窓の始まりを window_start (timestamptz) に持つ。分は date_trunc('minute', now())、
--     日は日本時間の暦日の 0:00 (Contract 11章 裁定5「日の区切りは日本時間の暦日」)
--   - 保護者アカウントは MCP を使えない (裁定1)。mcp_rate_limits にも guardian_read_only_guard を付け、予約は拒否される
--
-- 「同時に呼ばれても上限を超えない」は、1つのトランザクションの pgTAP では並行させられない。
-- ここでは原子的な方式 (ON CONFLICT DO UPDATE ... WHERE) で書かれていることを関数本体で確かめ、
-- 並行の実測は fixtures/mcp_rate_limit_concurrency.sh (隔離 DB 専用) で行う。
--
-- 実行: bash supabase/tests/fixtures/run_pgtap.sh 41
--       (隔離 DB なら PGPORT=54399 bash supabase/tests/fixtures/run_pgtap.sh 41)
-- 全フィクスチャは rollback で消える。トランザクション内では now() が一定なので、全呼び出しが同じ1分に入る。
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;

select plan(42);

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

-- 今のロールで n 回呼び、通った回数と最後の結果を返す (plpgsql なので RPC が無くても作成はできる)
create function public.qa_rl_call_n(p_n int)
returns table (allowed_count int, last_allowed boolean, last_limited_by text)
language plpgsql as $$
declare
  r record;
  c int := 0;
begin
  for i in 1..p_n loop
    select * into r from public.reserve_mcp_tool_call();
    if r.allowed then
      c := c + 1;
    end if;
  end loop;
  return query select c, r.allowed, r.limited_by;
end $$;

-- 1回呼んで 'allowed=<bool>,limited_by=<text>' か 'error=<SQLSTATE>' を返す
create function public.qa_rl_once() returns text language plpgsql as $$
declare
  r record;
begin
  select * into r from public.reserve_mcp_tool_call();
  return 'allowed=' || coalesce(r.allowed::text, 'null') || ',limited_by=' || coalesce(r.limited_by, 'null');
exception when others then
  return 'error=' || sqlstate;
end $$;

-- -----------------------------------------------------------------------------
-- フィクスチャ (postgres)   ID: 4141xxxx-0000-4000-a000-0000000000NN
--   01 a (1分の上限) / 02 b (a と独立していること) / 03 c (1日の上限) / 04 g (保護者アカウント) / 05 admin (チーム T の管理者)
--   06 r (窓が巻き戻らないこと。Contract 12章 R2)
-- -----------------------------------------------------------------------------
insert into auth.users (id, email)
select ('41410000-0000-4000-a000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'qa-mcp-rl-' || n || '@example.test'
from generate_series(1, 6) n;
insert into public.users (id, name)
select id, email from auth.users where email like 'qa-mcp-rl-%@example.test'
on conflict (id) do nothing;
insert into public.teams (id, name, invite_code, created_by) values
  ('41411000-0000-4000-a000-000000000001', 'QA MCP RL T', 'QA-MCP-RL-T', '41410000-0000-4000-a000-000000000005');
insert into public.team_memberships (team_id, user_id, role, status, is_active, joined_at, is_swimmer) values
  ('41411000-0000-4000-a000-000000000001', '41410000-0000-4000-a000-000000000005', 'admin',    'approved', true, '2026-01-01', true),
  ('41411000-0000-4000-a000-000000000001', '41410000-0000-4000-a000-000000000004', 'guardian', 'approved', true, '2026-01-01', false);

-- =============================================================================
-- A. 構造・権限
-- =============================================================================
select has_function('public', 'reserve_mcp_tool_call', array[]::text[],
  'A-1: public.reserve_mcp_tool_call() がある (引数なし = 対象は auth.uid())');
select is(
  (select pg_get_function_result('public.reserve_mcp_tool_call()'::regprocedure)),
  'TABLE(allowed boolean, limited_by text)', 'A-2: 返り値は TABLE(allowed boolean, limited_by text)');
select ok(
  (select prosecdef from pg_proc where oid = 'public.reserve_mcp_tool_call()'::regprocedure),
  'A-3: SECURITY DEFINER (カウンタのテーブルは本人にも直接触らせない)');
select ok(
  exists (select 1 from pg_proc, unnest(proconfig) c
           where oid = 'public.reserve_mcp_tool_call()'::regprocedure and c like 'search_path=%'),
  'A-4: search_path が固定されている');
select ok(
  (select prosrc from pg_proc where oid = 'public.reserve_mcp_tool_call()'::regprocedure)
    ~* 'on\s+conflict[^;]*do\s+update[^;]*where',
  'A-5: INSERT ... ON CONFLICT DO UPDATE ... WHERE の1文で予約する (並行呼び出しで上限を超えない方式)');
select ok(
  has_function_privilege('authenticated', 'public.reserve_mcp_tool_call()', 'EXECUTE'),
  'A-6: authenticated は呼べる (Worker は本人の JWT で呼ぶ)');
select ok(
  not has_function_privilege('anon', 'public.reserve_mcp_tool_call()', 'EXECUTE'),
  'A-7: anon は呼べない');
select has_table('public', 'mcp_rate_limits', 'A-8: カウンタのテーブル public.mcp_rate_limits がある');
select ok(
  (select relrowsecurity from pg_class where oid = 'public.mcp_rate_limits'::regclass),
  'A-9: mcp_rate_limits は RLS が有効');
select ok(
  exists (select 1 from pg_trigger
           where tgrelid = 'public.mcp_rate_limits'::regclass and tgname = 'guardian_read_only_guard' and not tgisinternal),
  'A-10: guardian_read_only_guard トリガが付いている (保護者は MCP を使えない。裁定1)');

-- =============================================================================
-- B. 1分の上限 (30回)
-- =============================================================================
select public.qa_login_as('41410000-0000-4000-a000-000000000001');
select is(
  (select allowed_count from public.qa_rl_call_n(30)),
  30, 'B-1: 同じ1分の 30回目までは通る');
select is(public.qa_rl_once(), 'allowed=false,limited_by=minute', 'B-2: 31回目は 1分の上限で拒否される');
select is(public.qa_rl_once(), 'allowed=false,limited_by=minute', 'B-3: 32回目も拒否される (拒否が続く)');
select is((select allowed_count from public.qa_rl_call_n(5)), 0, 'B-4: さらに5回呼んでも1回も通らない');
select public.qa_logout();

-- 別の利用者の枠は独立している
select public.qa_login_as('41410000-0000-4000-a000-000000000002');
select is(public.qa_rl_once(), 'allowed=true,limited_by=null', 'B-5: a が上限でも b の1回目は通る');
select public.qa_logout();

-- 拒否された呼び出し (8回) は日の枠を消費しない: a の日のカウントは 30
select is(
  (select count from public.mcp_rate_limits
    where user_id = '41410000-0000-4000-a000-000000000001' and window_type = 'day'),
  30, 'B-6: 1分の上限で拒否された呼び出しは、日の枠を消費しない');
select is(
  (select count from public.mcp_rate_limits
    where user_id = '41410000-0000-4000-a000-000000000001' and window_type = 'minute'),
  30, 'B-7: 分のカウントは上限の 30 で止まる (拒否された分は数えない)');

-- =============================================================================
-- C. 1日の上限 (500回)
--    1つのトランザクションでは1分を進められないので、1回呼んだ後に postgres で日のカウントを 499 にし、
--    分のカウンタを消して「別の1分」の状態を作る
-- =============================================================================
select public.qa_login_as('41410000-0000-4000-a000-000000000003');
select is(public.qa_rl_once(), 'allowed=true,limited_by=null', 'C-1: c の1回目は通る');
select public.qa_logout();

update public.mcp_rate_limits set count = 499
 where user_id = '41410000-0000-4000-a000-000000000003' and window_type = 'day';
delete from public.mcp_rate_limits
 where user_id = '41410000-0000-4000-a000-000000000003' and window_type = 'minute';

select public.qa_login_as('41410000-0000-4000-a000-000000000003');
select is(public.qa_rl_once(), 'allowed=true,limited_by=null', 'C-2: 日の 500回目は通る');
select is(public.qa_rl_once(), 'allowed=false,limited_by=day', 'C-3: 日の 501回目は 1日の上限で拒否される');
select public.qa_logout();

delete from public.mcp_rate_limits
 where user_id = '41410000-0000-4000-a000-000000000003' and window_type = 'minute';
select public.qa_login_as('41410000-0000-4000-a000-000000000003');
select is(public.qa_rl_once(), 'allowed=false,limited_by=day', 'C-4: 分の枠が空いても、日の上限に達していれば拒否される');
select public.qa_logout();
select is(
  (select count from public.mcp_rate_limits
    where user_id = '41410000-0000-4000-a000-000000000003' and window_type = 'day'),
  500, 'C-5: 日のカウントは上限の 500 で止まる');

-- =============================================================================
-- D. カウンタを本人が直接いじれない (いじれると上限を自分で戻せる)
-- =============================================================================
select public.qa_login_as('41410000-0000-4000-a000-000000000001');
select ok(public.qa_try($$ select * from public.mcp_rate_limits $$) in ('rows=0', 'error=42501'),
  'D-1: 本人もカウンタを SELECT で読めない');
select ok(
  public.qa_try($$ update public.mcp_rate_limits set count = 0
                   where user_id = '41410000-0000-4000-a000-000000000001' $$) in ('rows=0', 'error=42501'),
  'D-2: 本人もカウンタを UPDATE で戻せない');
select ok(
  public.qa_try($$ delete from public.mcp_rate_limits
                   where user_id = '41410000-0000-4000-a000-000000000001' $$) in ('rows=0', 'error=42501'),
  'D-3: 本人もカウンタを DELETE で消せない');
select ok(
  public.qa_try($$ insert into public.mcp_rate_limits (user_id, window_type, count)
                   values ('41410000-0000-4000-a000-000000000002', 'minute', 30) $$) like 'error=%',
  'D-4: 他人のカウンタを INSERT で埋められない');
select public.qa_logout();
select is(
  (select count from public.mcp_rate_limits
    where user_id = '41410000-0000-4000-a000-000000000001' and window_type = 'minute'),
  30, 'D-5: D-2・D-3 の後もカウンタは 30 のまま');

-- =============================================================================
-- E. 認証の無い呼び出し・保護者アカウント
-- =============================================================================
select public.qa_login_anon();
select is(public.qa_rl_once(), 'error=42501', 'E-1: anon は呼べない (42501)');
select public.qa_logout();

-- authenticated だが sub が無い (auth.uid() = NULL)。通してはいけない
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
select set_config('role', 'authenticated', true);
select ok(
  public.qa_rl_once() in ('allowed=false,limited_by=null', 'allowed=false,limited_by=minute', 'allowed=false,limited_by=day')
  or public.qa_rl_once() like 'error=%',
  'E-2: auth.uid() が NULL なら通さない (エラーか allowed = false)');
select public.qa_logout();
select is(
  (select count(*)::int from public.mcp_rate_limits where user_id is null),
  0, 'E-3: auth.uid() が NULL の呼び出しでカウンタの行が作られない');

-- 保護者アカウントは MCP を使えない (裁定1)。予約は保護者のトリガで拒否される
select public.qa_login_as('41410000-0000-4000-a000-000000000004');
select is(public.qa_rl_once(), 'error=42501', 'E-4: 保護者アカウントは予約できない (guardian_read_only_guard で拒否)');
select public.qa_logout();

-- チームの管理者でも、メンバーの枠は消費されない (自分の枠だけが増える)
select public.qa_login_as('41410000-0000-4000-a000-000000000005');
select is(public.qa_rl_once(), 'allowed=true,limited_by=null', 'E-5: 管理者の1回目は通る');
select public.qa_logout();
select is(
  (select count(*)::int from public.mcp_rate_limits where user_id = '41410000-0000-4000-a000-000000000004'),
  0, 'E-6: 保護者 (g) のカウンタの行は無い (拒否された予約は何も残さず、同じチームの管理者の呼び出しでも増えない)');

-- =============================================================================
-- F. 窓の区切り (分は1分ごと、日は日本時間の暦日。裁定5)
-- =============================================================================
select is(
  (select window_start from public.mcp_rate_limits
    where user_id = '41410000-0000-4000-a000-000000000002' and window_type = 'minute'),
  date_trunc('minute', now()), 'F-1: 分の窓は date_trunc(minute, now()) から始まる');
select is(
  (select window_start from public.mcp_rate_limits
    where user_id = '41410000-0000-4000-a000-000000000002' and window_type = 'day'),
  (date_trunc('day', now() at time zone 'Asia/Tokyo')) at time zone 'Asia/Tokyo',
  'F-2: 日の窓は日本時間の今日の 0:00 から始まる (UTC の 0:00 ではない)');

-- c は C 節で日の上限 (500) に達している。その日の窓を日本時間の前日に動かす = 「日本時間で日付が変わった」状態
update public.mcp_rate_limits set window_start = window_start - interval '1 day'
 where user_id = '41410000-0000-4000-a000-000000000003' and window_type = 'day';
delete from public.mcp_rate_limits
 where user_id = '41410000-0000-4000-a000-000000000003' and window_type = 'minute';
select public.qa_login_as('41410000-0000-4000-a000-000000000003');
select is(public.qa_rl_once(), 'allowed=true,limited_by=null', 'F-3: 日本時間の前日の窓が上限でも、今日の窓では通る');
select public.qa_logout();
select is(
  (select count from public.mcp_rate_limits
    where user_id = '41410000-0000-4000-a000-000000000003' and window_type = 'day'
      and window_start = (date_trunc('day', now() at time zone 'Asia/Tokyo')) at time zone 'Asia/Tokyo'),
  1, 'F-4: 今日 (日本時間) の窓のカウントは 1 から始まる');

-- =============================================================================
-- G. 窓は巻き戻らない (Contract 12章 R2: window_start = GREATEST(今の窓, 新しい窓))
--    同時に走った別のトランザクション (now() がより新しい) が先に新しい窓を書いた状態を、
--    postgres で「now() より新しい窓」の行を置いて作る。古い now() の予約がそれを過去に戻さず、数え直しもしない
-- =============================================================================
insert into public.mcp_rate_limits (user_id, window_type, window_start, count) values
  ('41410000-0000-4000-a000-000000000006', 'minute', date_trunc('minute', now()) + interval '1 minute', 5),
  ('41410000-0000-4000-a000-000000000006', 'day',
   ((date_trunc('day', now() at time zone 'Asia/Tokyo')) at time zone 'Asia/Tokyo') + interval '1 day', 7);

select public.qa_login_as('41410000-0000-4000-a000-000000000006');
select is(public.qa_rl_once(), 'allowed=true,limited_by=null', 'G-1: 新しい窓の行があっても予約は通る (5 < 30・7 < 500)');
select public.qa_logout();
select is(
  (select window_start from public.mcp_rate_limits
    where user_id = '41410000-0000-4000-a000-000000000006' and window_type = 'minute'),
  date_trunc('minute', now()) + interval '1 minute',
  'G-2: 分の窓の始まりは新しい方のまま (古い now() の窓に巻き戻らない)');
select is(
  (select count from public.mcp_rate_limits
    where user_id = '41410000-0000-4000-a000-000000000006' and window_type = 'minute'),
  6, 'G-3: 分のカウントは数え直さず 5 → 6');
select is(
  (select window_start from public.mcp_rate_limits
    where user_id = '41410000-0000-4000-a000-000000000006' and window_type = 'day'),
  ((date_trunc('day', now() at time zone 'Asia/Tokyo')) at time zone 'Asia/Tokyo') + interval '1 day',
  'G-4: 日の窓の始まりも新しい方のまま');
select is(
  (select count from public.mcp_rate_limits
    where user_id = '41410000-0000-4000-a000-000000000006' and window_type = 'day'),
  8, 'G-5: 日のカウントは数え直さず 7 → 8');

select * from finish();
rollback;
