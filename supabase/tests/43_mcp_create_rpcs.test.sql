-- =============================================================================
-- pgTAP: MCP の作成の RPC (PR2) — mcp_create_practice_log / mcp_create_competition_result
--
-- 仕様: docs/specs/mcp-server.md 2章 (無料プランの上限・上限を超えるリクエスト)・4章「作成」・13章 (PR2 の細部)
--   完了条件 A4 (上限)・A6 (冪等)・A7 (書き込み: 他人・チームの大会に付けられない)・A9 (保護者)・A22 (途中で拒否されたら親も残らない)
--   - SECURITY INVOKER・search_path = public。RLS・無料上限トリガ・保護者トリガをそのまま効かせる
--   - 書く行は全部 user_id = auth.uid()・created_via = 'mcp'。練習は個人の練習 (team_id null)
--   - 親の id が本人の行として既にあれば、何も書かずに既存の内容を already_saved: true で返す (上書きしない)
--   - 大会の {id} は本人の個人の大会 (user_id = 本人・team_id null) だけ。それ以外は ERRCODE P0002
--
-- ===== payload と返り値の形 (★ QA が決めた。apps/mcp/__tests__/fixtures/createRpcFake.ts と同じ) =====
-- mcp_create_practice_log(p_payload jsonb) returns jsonb
--   p_payload = { "practice": { "id", "date", "title", "place", "note" },
--                 "logs": [{ "id", "style", "swim_category", "distance", "rep_count", "set_count", "circle", "note",
--                            "times": [{ "id", "set_number", "rep_number", "time" }] }] }
--   返り値    = { "already_saved", "practice": { "id", "date", "title", "place", "note" },
--                 "logs": [{ "id", "style", "swim_category", "distance", "rep_count", "set_count", "circle", "note",
--                            "times": [{ "set_number", "rep_number", "time" }] }] }
-- mcp_create_competition_result(p_payload jsonb) returns jsonb
--   p_payload = { "competition": { "mode": "existing", "id" }
--                              | { "mode": "new", "id", "title", "date", "end_date", "place", "pool_type" },
--                 "records": [{ "id", "style_id", "time", "reaction_time", "note",
--                               "splits": [{ "id", "distance", "split_time" }] }] }
--   返り値    = { "already_saved", "competition": { "id", "title", "date", "end_date", "place", "pool_type" },
--                 "records": [{ "id", "style_id", "time", "reaction_time", "note", "splits": [{ "distance", "split_time" }] }] }
--   payload に user_id・team_id・created_via・pool_type (記録) が入っていても使わない
--   エラーは例外で返す (PostgREST の error の code / hint を Worker が plan_limit などに読み替える):
--     保護者 42501 (hint guardian_read_only)・無料の上限 23514 (hint practice_time_limit / split_time_limit)・使えない大会 P0002
--   返り値の配列の並びは問わない。このテストは id で引いて見る
--   created_at (13.1 裁定8): RPC が入力の順に clock_timestamp() で入れ、練習ログ・タイム・記録・ラップとも入力の順に厳密に増える
--   (アプリは created_at で並べる。同じトランザクションの now() のままだと並びが決まらない)
--
-- 呼び出しは public.qa_call で包む: 例外を {"error": SQLSTATE, "hint": ...} にして返し、PostgREST と同じく
-- 関数の中の書き込みを全部巻き戻す (例外のサブトランザクション)。関数がまだ無くても (42883) ファイルは止まらない。
--
-- 実行: bash supabase/tests/fixtures/run_pgtap.sh 43
--       (隔離 DB なら PGPORT=54399 bash supabase/tests/fixtures/run_pgtap.sh 43)
-- 全フィクスチャは rollback で消える。
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;

select plan(91);

create function public.qa_login_as(p_uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_uid::text, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

-- authenticated のロールで、sub の無い JWT (auth.uid() が NULL)
create function public.qa_login_without_sub() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('role', 'authenticated')::text, true);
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

-- RPC を呼び、結果 (か {"error", "hint", "message"}) を qa.<key> に残して返す
create function public.qa_call(p_key text, p_fn text, p_payload jsonb) returns jsonb language plpgsql as $$
declare
  v jsonb;
  v_state text;
  v_hint text;
  v_msg text;
begin
  begin
    execute format('select public.%I($1)', p_fn) into v using p_payload;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_hint = pg_exception_hint, v_msg = message_text;
    v := jsonb_build_object('error', v_state, 'hint', nullif(v_hint, ''), 'message', v_msg);
  end;
  perform set_config('qa.' || p_key, coalesce(v::text, 'null'), true);
  return v;
end $$;

create function public.qa_ret(p_key text) returns jsonb language sql as $$
  select current_setting('qa.' || p_key)::jsonb
$$;

create function public.qa_id(p_prefix text, p_n int) returns uuid language sql immutable as $$
  select (p_prefix || '-0000-4000-a000-' || lpad(p_n::text, 12, '0'))::uuid
$$;

-- 1つのログに n 件のタイムを持つ練習の payload (id は p_tag ごとに別)
create function public.qa_practice_with_times(p_tag int, p_n int) returns jsonb language sql as $$
  select jsonb_build_object(
    'practice', jsonb_build_object('id', public.qa_id('43433000', p_tag), 'date', '2026-12-09', 'title', 'QA 上限', 'place', null, 'note', null),
    'logs', jsonb_build_array(jsonb_build_object(
      'id', public.qa_id('43434000', p_tag), 'style', 'Fr', 'swim_category', 'Swim', 'distance', 50,
      'rep_count', p_n, 'set_count', 1, 'circle', null, 'note', null,
      'times', coalesce((select jsonb_agg(jsonb_build_object(
                  'id', public.qa_id('436' || lpad(p_tag::text, 5, '0'), i), 'set_number', 1, 'rep_number', i, 'time', 30 + i))
                from generate_series(1, p_n) i), '[]'::jsonb))))
$$;

-- 新しい大会と記録の payload。記録ごとのラップの距離を p_splits (記録 × ラップの2次元配列、0 は詰め物) で渡す
create function public.qa_new_competition(p_tag int, p_style_id int, p_splits int[][]) returns jsonb language sql as $$
  select jsonb_build_object(
    'competition', jsonb_build_object('mode', 'new', 'id', public.qa_id('43431000', p_tag), 'title', 'QA 上限の大会',
                                      'date', '2026-12-06', 'end_date', null, 'place', null, 'pool_type', 0),
    'records', (select jsonb_agg(jsonb_build_object(
        'id', public.qa_id('432' || lpad(p_tag::text, 3, '0') || lpad(r::text, 2, '0'), 1), 'style_id', p_style_id,
        'time', 150 + r, 'reaction_time', null, 'note', null,
        'splits', coalesce((select jsonb_agg(jsonb_build_object(
                      'id', public.qa_id('435' || lpad(p_tag::text, 3, '0') || lpad(r::text, 2, '0'), s),
                      'distance', p_splits[r][s], 'split_time', 30 * s))
                    from generate_series(1, array_length(p_splits, 2)) s where p_splits[r][s] > 0), '[]'::jsonb)) order by r)
      from generate_series(1, array_length(p_splits, 1)) r))
$$;

-- p_ids の順 (= 入力の順) に並べたとき、その表の created_at が厳密に増えていて、行が p_ids の数だけあるか
create function public.qa_created_in_order(p_table regclass, p_ids uuid[]) returns boolean language plpgsql as $$
declare
  v_n int;
  v_ok boolean;
begin
  execute format(
    'select count(*)::int, coalesce(bool_and(prev < created_at), true)
       from (select created_at, lag(created_at) over (order by array_position($1, id)) prev
               from %s where id = any($1)) t', p_table)
    into v_n, v_ok using p_ids;
  return v_n = array_length(p_ids, 1) and v_ok;
end $$;

-- -----------------------------------------------------------------------------
-- フィクスチャ (postgres)   ID: 4343xxxx-0000-4000-a000-0000000000NN
--   ユーザー 01 swimmer (無料・チーム T の管理者) / 02 other (無料) / 03 guardian (チーム T の保護者) / 04 premium
--   大会 (43431000): 01 本人の個人の大会 (長水路) / 02 他人の個人の大会 / 03 チーム T の大会 (user_id は 01)
-- -----------------------------------------------------------------------------
insert into auth.users (id, email)
select public.qa_id('43430000', n), 'qa-mcp-create-' || n || '@example.test' from generate_series(1, 4) n;
insert into public.users (id, name)
select id, email from auth.users where email like 'qa-mcp-create-%@example.test'
on conflict (id) do nothing;

update public.user_subscriptions set plan = 'premium', status = 'active', premium_expires_at = null
where id = public.qa_id('43430000', 4);

insert into public.teams (id, name, invite_code, created_by) values
  (public.qa_id('43438000', 1), 'QA MCP CREATE T', 'QA-MCP-CREATE-T', public.qa_id('43430000', 1));
insert into public.team_memberships (team_id, user_id, role, status, is_active, joined_at, is_swimmer) values
  (public.qa_id('43438000', 1), public.qa_id('43430000', 1), 'admin',    'approved', true, '2026-01-01', true),
  (public.qa_id('43438000', 1), public.qa_id('43430000', 3), 'guardian', 'approved', true, '2026-01-01', false);

insert into public.competitions (id, user_id, created_by, team_id, title, date, pool_type) values
  (public.qa_id('43431000', 1), public.qa_id('43430000', 1), public.qa_id('43430000', 1), null, 'QA 本人の長水路の大会', '2026-11-01', 1),
  (public.qa_id('43431000', 2), public.qa_id('43430000', 2), public.qa_id('43430000', 2), null, 'QA 他人の大会', '2026-11-02', 0),
  (public.qa_id('43431000', 3), public.qa_id('43430000', 1), public.qa_id('43430000', 1), public.qa_id('43438000', 1), 'QA チームの大会', '2026-11-03', 0);

-- =============================================================================
-- A. 関数の定義 (12)
-- =============================================================================
select ok(to_regprocedure('public.mcp_create_practice_log(jsonb)') is not null, 'A-1: mcp_create_practice_log(jsonb) がある');
select ok(to_regprocedure('public.mcp_create_competition_result(jsonb)') is not null, 'A-2: mcp_create_competition_result(jsonb) がある');
select is((select prorettype::regtype::text from pg_proc where oid = to_regprocedure('public.mcp_create_practice_log(jsonb)')),
  'jsonb', 'A-3: mcp_create_practice_log は jsonb を返す');
select is((select prorettype::regtype::text from pg_proc where oid = to_regprocedure('public.mcp_create_competition_result(jsonb)')),
  'jsonb', 'A-4: mcp_create_competition_result は jsonb を返す');
select is((select prosecdef from pg_proc where oid = to_regprocedure('public.mcp_create_practice_log(jsonb)')),
  false, 'A-5: mcp_create_practice_log は SECURITY INVOKER (RLS と上限トリガを効かせる)');
select is((select prosecdef from pg_proc where oid = to_regprocedure('public.mcp_create_competition_result(jsonb)')),
  false, 'A-6: mcp_create_competition_result は SECURITY INVOKER');
select ok(coalesce((select proconfig @> array['search_path=public'] from pg_proc where oid = to_regprocedure('public.mcp_create_practice_log(jsonb)')), false),
  'A-7: mcp_create_practice_log の search_path = public');
select ok(coalesce((select proconfig @> array['search_path=public'] from pg_proc where oid = to_regprocedure('public.mcp_create_competition_result(jsonb)')), false),
  'A-8: mcp_create_competition_result の search_path = public');
select ok(coalesce((select has_function_privilege('authenticated', oid, 'execute') from pg_proc where oid = to_regprocedure('public.mcp_create_practice_log(jsonb)')), false),
  'A-9: authenticated は mcp_create_practice_log を実行できる');
select ok(coalesce((select has_function_privilege('authenticated', oid, 'execute') from pg_proc where oid = to_regprocedure('public.mcp_create_competition_result(jsonb)')), false),
  'A-10: authenticated は mcp_create_competition_result を実行できる');
select ok(not coalesce((select has_function_privilege('anon', oid, 'execute') from pg_proc where oid = to_regprocedure('public.mcp_create_practice_log(jsonb)')), true),
  'A-11: anon は mcp_create_practice_log を実行できない');
select ok(not coalesce((select has_function_privilege('anon', oid, 'execute') from pg_proc where oid = to_regprocedure('public.mcp_create_competition_result(jsonb)')), true),
  'A-12: anon は mcp_create_competition_result を実行できない');

-- =============================================================================
-- B. 練習の作成 (本人・無料・上限内) (13)
--   練習 P1 = 43433000-...-001: ログ L1 (Fr Swim 100m 2本×1・サークル 90・タイム 2件) / L2 (Br Kick 50m 4本×1・タイムなし)
-- =============================================================================
select public.qa_login_as(public.qa_id('43430000', 1));
select public.qa_call('b1', 'mcp_create_practice_log', jsonb_build_object(
  'practice', jsonb_build_object('id', public.qa_id('43433000', 1), 'date', '2026-12-09', 'title', 'QA 朝練', 'place', 'QA プール', 'note', null),
  'logs', jsonb_build_array(
    jsonb_build_object('id', public.qa_id('43434000', 1), 'style', 'Fr', 'swim_category', 'Swim', 'distance', 100,
      'rep_count', 2, 'set_count', 1, 'circle', 90, 'note', 'ハード',
      'times', jsonb_build_array(
        jsonb_build_object('id', public.qa_id('43436000', 1), 'set_number', 1, 'rep_number', 1, 'time', 70.12),
        jsonb_build_object('id', public.qa_id('43436000', 2), 'set_number', 1, 'rep_number', 2, 'time', 71.00))),
    jsonb_build_object('id', public.qa_id('43434000', 2), 'style', 'Br', 'swim_category', 'Kick', 'distance', 50,
      'rep_count', 4, 'set_count', 1, 'circle', null, 'note', null, 'times', '[]'::jsonb)))) is not null;
-- payload に他人の user_id・チームの team_id・created_via = app を混ぜても使わない
select public.qa_call('b2', 'mcp_create_practice_log', jsonb_build_object(
  'practice', jsonb_build_object('id', public.qa_id('43433000', 2), 'date', '2026-12-10', 'title', 'QA 混ぜもの', 'place', null, 'note', null,
                                 'user_id', public.qa_id('43430000', 2), 'team_id', public.qa_id('43438000', 1), 'created_via', 'app'),
  'logs', jsonb_build_array(jsonb_build_object('id', public.qa_id('43434000', 3), 'style', 'Fly', 'swim_category', 'Swim', 'distance', 50,
      'rep_count', 1, 'set_count', 1, 'circle', null, 'note', null, 'user_id', public.qa_id('43430000', 2), 'created_via', 'app',
      'times', jsonb_build_array(jsonb_build_object('id', public.qa_id('43436000', 3), 'set_number', 1, 'rep_number', 1, 'time', 31.5,
                                                    'user_id', public.qa_id('43430000', 2))))))) is not null;
select public.qa_logout();

select is(public.qa_ret('b1') ->> 'error', null, 'B-1: 練習の作成が例外にならない');
select is(public.qa_ret('b1') ->> 'already_saved', 'false', 'B-2: 初回は already_saved: false');
select is((select array_agg(k order by k) from jsonb_object_keys(public.qa_ret('b1')) k),
  array['already_saved', 'logs', 'practice'], 'B-3: 返り値の最上位のキーは already_saved・practice・logs');
select ok(public.qa_ret('b1') @> jsonb_build_object('practice', jsonb_build_object(
    'id', public.qa_id('43433000', 1), 'date', '2026-12-09', 'title', 'QA 朝練', 'place', 'QA プール', 'note', null)),
  'B-4: 返り値の practice は作った練習');
select ok(public.qa_ret('b1') @> jsonb_build_object('logs', jsonb_build_array(
    jsonb_build_object('id', public.qa_id('43434000', 1), 'style', 'Fr', 'swim_category', 'Swim', 'distance', 100,
      'rep_count', 2, 'set_count', 1, 'circle', 90, 'note', 'ハード',
      'times', jsonb_build_array(jsonb_build_object('set_number', 1, 'rep_number', 1, 'time', 70.12),
                                 jsonb_build_object('set_number', 1, 'rep_number', 2, 'time', 71.00))),
    jsonb_build_object('id', public.qa_id('43434000', 2), 'style', 'Br', 'swim_category', 'Kick', 'times', '[]'::jsonb))),
  'B-5: 返り値の logs は作ったログとタイム');
select is(jsonb_array_length(public.qa_ret('b1') -> 'logs'), 2, 'B-6: 返り値の logs は 2件');
select is(
  (select row(user_id, team_id, created_via, date, title)::text from public.practices where id = public.qa_id('43433000', 1)),
  row(public.qa_id('43430000', 1), null::uuid, 'mcp', '2026-12-09'::date, 'QA 朝練')::text,
  'B-7: 練習は本人 (auth.uid()) の個人の練習で created_via = mcp');
select is(
  (select array_agg(row(id, user_id, created_via, style, swim_category::text, distance, rep_count, set_count, circle::float8, note)::text order by id)
     from public.practice_logs where practice_id = public.qa_id('43433000', 1)),
  array[
    row(public.qa_id('43434000', 1), public.qa_id('43430000', 1), 'mcp', 'Fr', 'Swim', 100, 2, 1, 90::float8, 'ハード')::text,
    row(public.qa_id('43434000', 2), public.qa_id('43430000', 1), 'mcp', 'Br', 'Kick', 50, 4, 1, null::float8, null::text)::text],
  'B-8: ログは payload の id で、本人・created_via = mcp');
select is(
  (select array_agg(row(id, user_id, set_number, rep_number, time::float8)::text order by id)
     from public.practice_times where practice_log_id = public.qa_id('43434000', 1)),
  array[
    row(public.qa_id('43436000', 1), public.qa_id('43430000', 1), 1, 1, 70.12::float8)::text,
    row(public.qa_id('43436000', 2), public.qa_id('43430000', 1), 1, 2, 71::float8)::text],
  'B-9: タイムは payload の id で、本人のもの');
select is(public.qa_ret('b2') ->> 'error', null, 'B-10: 余計なキーを混ぜた payload でも作成できる');
select is(
  (select row(user_id, team_id, created_via)::text from public.practices where id = public.qa_id('43433000', 2)),
  row(public.qa_id('43430000', 1), null::uuid, 'mcp')::text,
  'B-11: payload の user_id・team_id・created_via は使わない (本人・個人・mcp)');
select is(
  (select row(user_id, created_via)::text from public.practice_logs where id = public.qa_id('43434000', 3)),
  row(public.qa_id('43430000', 1), 'mcp')::text, 'B-12: ログの user_id・created_via も payload の値を使わない');
select is((select user_id from public.practice_times where id = public.qa_id('43436000', 3)),
  public.qa_id('43430000', 1), 'B-13: タイムの user_id も payload の値を使わない');

-- =============================================================================
-- C. 練習の冪等 (A6) (8)
-- =============================================================================
select public.qa_login_as(public.qa_id('43430000', 1));
-- 同じ id で、タイトル・タイム・ログを変えて再送する
select public.qa_call('c1', 'mcp_create_practice_log', jsonb_build_object(
  'practice', jsonb_build_object('id', public.qa_id('43433000', 1), 'date', '2026-12-31', 'title', 'QA 書き換え', 'place', null, 'note', null),
  'logs', jsonb_build_array(
    jsonb_build_object('id', public.qa_id('43434000', 1), 'style', 'Fr', 'swim_category', 'Swim', 'distance', 100,
      'rep_count', 2, 'set_count', 1, 'circle', 90, 'note', 'ハード',
      'times', jsonb_build_array(jsonb_build_object('id', public.qa_id('43436000', 1), 'set_number', 1, 'rep_number', 1, 'time', 99.99))),
    jsonb_build_object('id', public.qa_id('43434000', 9), 'style', 'Ba', 'swim_category', 'Swim', 'distance', 50,
      'rep_count', 1, 'set_count', 1, 'circle', null, 'note', null, 'times', '[]'::jsonb)))) is not null;
select public.qa_logout();

select is(public.qa_ret('c1') ->> 'error', null, 'C-1: 再送は例外にならない');
select is(public.qa_ret('c1') ->> 'already_saved', 'true', 'C-2: 再送は already_saved: true');
select is(public.qa_ret('c1') #>> '{practice,title}', 'QA 朝練', 'C-3: 返り値は保存済みの内容 (依頼のタイトルではない)');
select is(jsonb_array_length(public.qa_ret('c1') -> 'logs'), 2, 'C-4: 返り値のログは保存済みの 2件');
select is((select row(title, date)::text from public.practices where id = public.qa_id('43433000', 1)),
  row('QA 朝練', '2026-12-09'::date)::text, 'C-5: 練習を上書きしない');
select is((select count(*)::int from public.practice_logs where practice_id = public.qa_id('43433000', 1)), 2,
  'C-6: ログは増えない (依頼の 3つ目のログ 43434000-...-009 は作らない)');
select is((select time from public.practice_times where id = public.qa_id('43436000', 1)), 70.12::numeric,
  'C-7: タイムを上書きしない');

-- 別の利用者が、01 の練習の id を payload に入れても、01 の内容は返らず何も書かない
select public.qa_login_as(public.qa_id('43430000', 2));
select public.qa_call('c2', 'mcp_create_practice_log', jsonb_build_object(
  'practice', jsonb_build_object('id', public.qa_id('43433000', 1), 'date', '2026-12-09', 'title', 'QA 乗っ取り', 'place', null, 'note', null),
  'logs', jsonb_build_array(jsonb_build_object('id', public.qa_id('43434000', 10), 'style', 'Fr', 'swim_category', 'Swim', 'distance', 50,
      'rep_count', 1, 'set_count', 1, 'circle', null, 'note', null, 'times', '[]'::jsonb)))) is not null;
select public.qa_logout();
select ok(public.qa_ret('c2') ->> 'error' is not null
          and public.qa_ret('c2') -> 'practice' is null
          and (select count(*) from public.practice_logs where id = public.qa_id('43434000', 10)) = 0,
  'C-8: 他人の練習の id では、already_saved で他人の内容を返さず、例外で何も書かない');

-- =============================================================================
-- D. 無料プランの上限と、途中で拒否されたら親も残らないこと (A4・A22) (14)
-- =============================================================================
select public.qa_login_as(public.qa_id('43430000', 1));
select public.qa_call('d1', 'mcp_create_practice_log', public.qa_practice_with_times(11, 19)) is not null;
select public.qa_call('d2', 'mcp_create_practice_log', public.qa_practice_with_times(12, 18)) is not null;
-- 200m Fr (style_id 4): ゴール以外のラップ 4件 / ゴールを含む 4件 (数えるのは 3件)
select public.qa_call('d3', 'mcp_create_competition_result', public.qa_new_competition(21, 4, array[[25, 50, 75, 100]])) is not null;
select public.qa_call('d4', 'mcp_create_competition_result', public.qa_new_competition(22, 4, array[[50, 100, 150, 200]])) is not null;
-- 1つ目の記録は上限内、2つ目が上限を超える: 1つ目も大会も残らない
select public.qa_call('d5', 'mcp_create_competition_result', public.qa_new_competition(23, 4, array[[50, 100, 150, 0], [25, 50, 75, 100]])) is not null;
select public.qa_logout();

select is(public.qa_ret('d1') - 'message', '{"error": "23514", "hint": "practice_time_limit"}'::jsonb,
  'D-1: 無料で 19件のタイムは上限のトリガで例外 (23514・practice_time_limit)');
select is((select count(*)::int from public.practices where id = public.qa_id('43433000', 11)), 0,
  'D-2: 拒否されたら親の練習も残らない (A22)');
select is((select count(*)::int from public.practice_logs where id = public.qa_id('43434000', 11)), 0,
  'D-3: 拒否されたらログも残らない');
select is((select count(*)::int from public.practice_times where practice_log_id = public.qa_id('43434000', 11)), 0,
  'D-4: 拒否されたらタイムも残らない (上限内の 18件も)');
select is(public.qa_ret('d2') ->> 'already_saved', 'false', 'D-5: 無料で 18件ちょうどは作成できる');
select is((select count(*)::int from public.practice_times where practice_log_id = public.qa_id('43434000', 12)), 18,
  'D-6: 18件のタイムが保存される');
select is(public.qa_ret('d3') - 'message', '{"error": "23514", "hint": "split_time_limit"}'::jsonb,
  'D-7: 無料でゴール以外のラップ 4件は上限のトリガで例外 (23514・split_time_limit)');
select is((select count(*)::int from public.competitions where id = public.qa_id('43431000', 21)), 0,
  'D-8: 拒否されたら新しい大会も残らない (A22)');
select is((select count(*)::int from public.records where id = public.qa_id('43202101', 1)), 0,
  'D-9: 拒否されたら記録も残らない');
select is(public.qa_ret('d4') ->> 'already_saved', 'false', 'D-10: ゴールを含む 4件 (数えるのは 3件) は作成できる');
select is((select count(*)::int from public.split_times where record_id = public.qa_id('43202201', 1)), 4,
  'D-11: ラップ 4件 (ゴールを含む) が保存される');
select is(public.qa_ret('d5') ->> 'error', '23514', 'D-12: 2つ目の記録が上限を超えると例外');
select is(
  (select count(*)::int from public.records where id in (public.qa_id('43202301', 1), public.qa_id('43202302', 1)))
  + (select count(*)::int from public.competitions where id = public.qa_id('43431000', 23)),
  0, 'D-13: 上限内だった1つ目の記録も、大会も残らない (A22)');

-- Premium は上限なし
select public.qa_login_as(public.qa_id('43430000', 4));
select public.qa_call('d6', 'mcp_create_practice_log', public.qa_practice_with_times(13, 19)) is not null;
select public.qa_call('d7', 'mcp_create_competition_result', public.qa_new_competition(24, 4, array[[25, 50, 75, 100]])) is not null;
select public.qa_logout();
select is(
  array[public.qa_ret('d6') ->> 'already_saved', public.qa_ret('d7') ->> 'already_saved',
        (select count(*)::text from public.practice_times where practice_log_id = public.qa_id('43434000', 13)),
        (select count(*)::text from public.split_times where record_id = public.qa_id('43202401', 1))],
  array['false', 'false', '19', '4'],
  'D-14: Premium は 19件のタイムも、ゴール以外のラップ 4件も作成できる');

-- =============================================================================
-- E. 保護者アカウント (A9) (4)
-- =============================================================================
select public.qa_login_as(public.qa_id('43430000', 3));
select public.qa_call('e1', 'mcp_create_practice_log', public.qa_practice_with_times(31, 1)) is not null;
select public.qa_call('e2', 'mcp_create_competition_result', public.qa_new_competition(31, 2, array[[0]])) is not null;
select public.qa_logout();
select is(public.qa_ret('e1') - 'message', '{"error": "42501", "hint": "guardian_read_only"}'::jsonb,
  'E-1: 保護者の練習の作成は 42501 (guardian_read_only)');
select is((select count(*)::int from public.practices where id = public.qa_id('43433000', 31)), 0, 'E-2: 保護者の練習は残らない');
select is(public.qa_ret('e2') - 'message', '{"error": "42501", "hint": "guardian_read_only"}'::jsonb,
  'E-3: 保護者の大会記録の作成は 42501 (guardian_read_only)');
select is((select count(*)::int from public.competitions where id = public.qa_id('43431000', 31)), 0, 'E-4: 保護者の大会は残らない');

-- =============================================================================
-- F. 大会記録の作成 (13章・A7 の書き込み・A6) (20)
-- =============================================================================
select public.qa_login_as(public.qa_id('43430000', 1));
-- F1: 新しい長水路の大会に 100m Br (ラップ 2件) と 50m Fr
select public.qa_call('f1', 'mcp_create_competition_result', jsonb_build_object(
  'competition', jsonb_build_object('mode', 'new', 'id', public.qa_id('43431000', 41), 'title', 'QA 冬季公認記録会',
                                    'date', '2026-12-06', 'end_date', '2026-12-07', 'place', 'QA 辰巳', 'pool_type', 1),
  'records', jsonb_build_array(
    jsonb_build_object('id', public.qa_id('43432000', 41), 'style_id', 10, 'time', 62.34, 'reaction_time', 0.65, 'note', 'QA メモ',
      'pool_type', 0, 'team_id', public.qa_id('43438000', 1), 'is_relaying', true,
      'splits', jsonb_build_array(
        jsonb_build_object('id', public.qa_id('43435000', 41), 'distance', 50, 'split_time', 29.5),
        jsonb_build_object('id', public.qa_id('43435000', 42), 'distance', 100, 'split_time', 62.34))),
    jsonb_build_object('id', public.qa_id('43432000', 42), 'style_id', 2, 'time', 26.8, 'reaction_time', null, 'note', null,
      'splits', '[]'::jsonb)))) is not null;
-- F2: 本人の個人の大会 (長水路) に付ける。payload の大会の title・pool_type と記録の pool_type は使わない
select public.qa_call('f2', 'mcp_create_competition_result', jsonb_build_object(
  'competition', jsonb_build_object('mode', 'existing', 'id', public.qa_id('43431000', 1), 'title', 'QA 書き換え', 'pool_type', 0),
  'records', jsonb_build_array(jsonb_build_object('id', public.qa_id('43432000', 43), 'style_id', 3, 'time', 58.0,
      'reaction_time', null, 'note', null, 'pool_type', 0, 'splits', '[]'::jsonb)))) is not null;
-- F3〜F5: 使えない大会
select public.qa_call('f3', 'mcp_create_competition_result', jsonb_build_object(
  'competition', jsonb_build_object('mode', 'existing', 'id', public.qa_id('43431000', 2)),
  'records', jsonb_build_array(jsonb_build_object('id', public.qa_id('43432000', 44), 'style_id', 3, 'time', 58.0,
      'reaction_time', null, 'note', null, 'splits', '[]'::jsonb)))) is not null;
select public.qa_call('f4', 'mcp_create_competition_result', jsonb_build_object(
  'competition', jsonb_build_object('mode', 'existing', 'id', public.qa_id('43431000', 3)),
  'records', jsonb_build_array(jsonb_build_object('id', public.qa_id('43432000', 45), 'style_id', 3, 'time', 58.0,
      'reaction_time', null, 'note', null, 'splits', '[]'::jsonb)))) is not null;
select public.qa_call('f5', 'mcp_create_competition_result', jsonb_build_object(
  'competition', jsonb_build_object('mode', 'existing', 'id', public.qa_id('43431000', 99)),
  'records', jsonb_build_array(jsonb_build_object('id', public.qa_id('43432000', 46), 'style_id', 3, 'time', 58.0,
      'reaction_time', null, 'note', null, 'splits', '[]'::jsonb)))) is not null;
select public.qa_logout();

select is(public.qa_ret('f1') ->> 'already_saved', 'false', 'F-1: 新しい大会の作成は already_saved: false');
select is((select array_agg(k order by k) from jsonb_object_keys(public.qa_ret('f1')) k),
  array['already_saved', 'competition', 'records'], 'F-2: 返り値の最上位のキーは already_saved・competition・records');
select ok(public.qa_ret('f1') @> jsonb_build_object('competition', jsonb_build_object(
    'id', public.qa_id('43431000', 41), 'title', 'QA 冬季公認記録会', 'date', '2026-12-06', 'end_date', '2026-12-07',
    'place', 'QA 辰巳', 'pool_type', 1)),
  'F-3: 返り値の competition は作った大会');
select ok(public.qa_ret('f1') @> jsonb_build_object('records', jsonb_build_array(
    jsonb_build_object('id', public.qa_id('43432000', 41), 'style_id', 10, 'time', 62.34, 'reaction_time', 0.65, 'note', 'QA メモ',
      'splits', jsonb_build_array(jsonb_build_object('distance', 50, 'split_time', 29.5), jsonb_build_object('distance', 100, 'split_time', 62.34))),
    jsonb_build_object('id', public.qa_id('43432000', 42), 'style_id', 2, 'time', 26.8, 'splits', '[]'::jsonb))),
  'F-4: 返り値の records は作った記録とラップ');
select is(
  (select row(user_id, team_id, created_via, pool_type, title)::text from public.competitions where id = public.qa_id('43431000', 41)),
  row(public.qa_id('43430000', 1), null::uuid, 'mcp', 1::smallint, 'QA 冬季公認記録会')::text,
  'F-5: 新しい大会は本人の個人の大会で created_via = mcp');
select is(
  (select array_agg(row(id, user_id, competition_id, team_id, pool_type, is_relaying, created_via)::text order by id)
     from public.records where competition_id = public.qa_id('43431000', 41)),
  array[
    row(public.qa_id('43432000', 41), public.qa_id('43430000', 1), public.qa_id('43431000', 41), null::uuid, 1::smallint, false, 'mcp')::text,
    row(public.qa_id('43432000', 42), public.qa_id('43430000', 1), public.qa_id('43431000', 41), null::uuid, 1::smallint, false, 'mcp')::text],
  'F-6: 記録は本人・大会の水路 (payload の pool_type 0 ではない)・team_id なし・引き継ぎなし・created_via = mcp');
select is((select count(*)::int from public.split_times where record_id = public.qa_id('43432000', 41)), 2, 'F-7: ラップが 2件保存される');
select is(public.qa_ret('f2') ->> 'already_saved', 'false', 'F-8: 本人の個人の大会に付けられる');
select is((select pool_type from public.records where id = public.qa_id('43432000', 43)), 1::smallint,
  'F-9: 既存の大会に付けた記録の水路は、その大会の水路 (長水路)');
select is((select row(title, pool_type, created_via)::text from public.competitions where id = public.qa_id('43431000', 1)),
  row('QA 本人の長水路の大会', 1::smallint, 'app')::text, 'F-10: 既存の大会は書き換えない (title・水路・created_via)');
select is(public.qa_ret('f3') ->> 'error', 'P0002', 'F-11: 他人の個人の大会は P0002');
select is(public.qa_ret('f4') ->> 'error', 'P0002', 'F-12: チームの大会は (user_id が本人でも) P0002');
select is(public.qa_ret('f5') ->> 'error', 'P0002', 'F-13: 無い大会は P0002');
select is((select count(*)::int from public.records where id in (public.qa_id('43432000', 44), public.qa_id('43432000', 45), public.qa_id('43432000', 46))), 0,
  'F-14: 使えない大会への記録は1件も残らない');

-- 冪等: 同じ payload の再送 (新しい大会・既存の大会)、タイムを変えた再送
select public.qa_login_as(public.qa_id('43430000', 1));
select public.qa_call('f6', 'mcp_create_competition_result', jsonb_build_object(
  'competition', jsonb_build_object('mode', 'new', 'id', public.qa_id('43431000', 41), 'title', 'QA 書き換え',
                                    'date', '2026-12-06', 'end_date', null, 'place', null, 'pool_type', 0),
  'records', jsonb_build_array(
    jsonb_build_object('id', public.qa_id('43432000', 41), 'style_id', 10, 'time', 99.99, 'reaction_time', null, 'note', null,
      'splits', '[]'::jsonb),
    jsonb_build_object('id', public.qa_id('43432000', 42), 'style_id', 2, 'time', 26.8, 'reaction_time', null, 'note', null,
      'splits', '[]'::jsonb)))) is not null;
select public.qa_call('f7', 'mcp_create_competition_result', jsonb_build_object(
  'competition', jsonb_build_object('mode', 'existing', 'id', public.qa_id('43431000', 1)),
  'records', jsonb_build_array(jsonb_build_object('id', public.qa_id('43432000', 43), 'style_id', 3, 'time', 57.0,
      'reaction_time', null, 'note', null, 'splits', '[]'::jsonb)))) is not null;
select public.qa_logout();
select is(public.qa_ret('f6') ->> 'already_saved', 'true', 'F-15: 新しい大会の再送は already_saved: true');
select is(
  array[(select title from public.competitions where id = public.qa_id('43431000', 41)),
        (select pool_type::text from public.competitions where id = public.qa_id('43431000', 41)),
        (select time::float8::text from public.records where id = public.qa_id('43432000', 41)),
        (select count(*)::text from public.split_times where record_id = public.qa_id('43432000', 41))],
  array['QA 冬季公認記録会', '1', '62.34', '2'],
  'F-16: 再送で大会・記録・ラップを上書きしない (ラップも消さない)');
select is(public.qa_ret('f6') #>> '{competition,title}', 'QA 冬季公認記録会', 'F-17: 再送の返り値は保存済みの内容');
select is(public.qa_ret('f7') ->> 'already_saved', 'true', 'F-18: 既存の大会に付けた記録の再送も already_saved: true');
select is((select row(count(*), max(time)::float8)::text from public.records where competition_id = public.qa_id('43431000', 1)),
  row(1::bigint, 58::float8)::text, 'F-19: 既存の大会の記録は増えず、タイムも上書きしない');
select is((select count(*)::int from public.competitions where title = 'QA 書き換え'), 0, 'F-20: 再送の依頼の大会名はどこにも書かれない');

-- =============================================================================
-- H. created_at は入力の順に厳密に増える (13.1 裁定8) (4)
--   id の順と入力の順をわざと食い違わせる (入力: 63 → 61 → 62)。id 順や同じ now() では赤になる
-- =============================================================================
select public.qa_login_as(public.qa_id('43430000', 1));
select public.qa_call('h1', 'mcp_create_practice_log', jsonb_build_object(
  'practice', jsonb_build_object('id', public.qa_id('43433000', 61), 'date', '2026-12-11', 'title', 'QA 並び順', 'place', null, 'note', null),
  'logs', (select jsonb_agg(jsonb_build_object(
      'id', public.qa_id('43434000', l), 'style', 'Fr', 'swim_category', 'Swim', 'distance', 50,
      'rep_count', 2, 'set_count', 1, 'circle', null, 'note', null,
      'times', jsonb_build_array(
        jsonb_build_object('id', public.qa_id('43436000', l + 10), 'set_number', 1, 'rep_number', 1, 'time', 31.0),
        jsonb_build_object('id', public.qa_id('43436000', l + 13), 'set_number', 1, 'rep_number', 2, 'time', 31.5)))
      order by o)
    from unnest(array[63, 61, 62]) with ordinality u(l, o)))) is not null;
select public.qa_call('h2', 'mcp_create_competition_result', jsonb_build_object(
  'competition', jsonb_build_object('mode', 'new', 'id', public.qa_id('43431000', 61), 'title', 'QA 並び順の大会',
                                    'date', '2026-12-11', 'end_date', null, 'place', null, 'pool_type', 0),
  'records', (select jsonb_agg(jsonb_build_object(
      'id', public.qa_id('43432000', r), 'style_id', 10, 'time', 60 + o, 'reaction_time', null, 'note', null,
      'splits', jsonb_build_array(
        jsonb_build_object('id', public.qa_id('43435000', r), 'distance', 50, 'split_time', 29.0),
        jsonb_build_object('id', public.qa_id('43435000', r + 3), 'distance', 100, 'split_time', 60 + o)))
      order by o)
    from unnest(array[63, 61, 62]) with ordinality u(r, o)))) is not null;
select public.qa_logout();

select ok(public.qa_created_in_order('public.practice_logs',
    array[public.qa_id('43434000', 63), public.qa_id('43434000', 61), public.qa_id('43434000', 62)]),
  'H-1: 練習ログの created_at が入力の順 (63 → 61 → 62) に厳密に増える');
select ok(public.qa_created_in_order('public.practice_times',
    array[public.qa_id('43436000', 73), public.qa_id('43436000', 76), public.qa_id('43436000', 71),
          public.qa_id('43436000', 74), public.qa_id('43436000', 72), public.qa_id('43436000', 75)]),
  'H-2: 練習タイムの created_at が入力の順 (ログ 63 の 1本目・2本目 → ログ 61 → ログ 62) に厳密に増える');
select ok(public.qa_created_in_order('public.records',
    array[public.qa_id('43432000', 63), public.qa_id('43432000', 61), public.qa_id('43432000', 62)]),
  'H-3: 記録の created_at が入力の順 (63 → 61 → 62) に厳密に増える');
select ok(public.qa_created_in_order('public.split_times',
    array[public.qa_id('43435000', 63), public.qa_id('43435000', 66), public.qa_id('43435000', 61),
          public.qa_id('43435000', 64), public.qa_id('43435000', 62), public.qa_id('43435000', 65)]),
  'H-4: ラップの created_at が入力の順 (記録 63 の 50m・100m → 記録 61 → 記録 62) に厳密に増える');

-- =============================================================================
-- I. 同じ id の記録のまま大会の指定を変えた再送 (13.2 の2行目) (8)
--   保存済みのときは、payload の大会ではなく、保存済みの記録が実際に入っている大会 (と水路) を返す。
--   Phase B で、既存→新規は大会が null (Worker が TypeError)、新規→既存は記録の入っていない大会を返した
-- =============================================================================
select public.qa_login_as(public.qa_id('43430000', 1));
-- I1: 本人の長水路の大会 (43431000-001) に記録 91 を作る → 同じ記録 91 を「新しい大会 091」の指定で再送
select public.qa_call('i1a', 'mcp_create_competition_result', jsonb_build_object(
  'competition', jsonb_build_object('mode', 'existing', 'id', public.qa_id('43431000', 1)),
  'records', jsonb_build_array(jsonb_build_object('id', public.qa_id('43432000', 91), 'style_id', 10, 'time', 63.0,
      'reaction_time', null, 'note', null, 'splits', '[]'::jsonb)))) is not null;
select public.qa_call('i1b', 'mcp_create_competition_result', jsonb_build_object(
  'competition', jsonb_build_object('mode', 'new', 'id', public.qa_id('43431000', 91), 'title', 'QA 言い直した大会',
                                    'date', '2026-11-01', 'end_date', null, 'place', null, 'pool_type', 0),
  'records', jsonb_build_array(jsonb_build_object('id', public.qa_id('43432000', 91), 'style_id', 10, 'time', 63.0,
      'reaction_time', null, 'note', null, 'splits', '[]'::jsonb)))) is not null;
-- I2: 新しい短水路の大会 092 に記録 92 を作る → 同じ記録 92 を「既存の長水路の大会 001」の指定で再送
select public.qa_call('i2a', 'mcp_create_competition_result', jsonb_build_object(
  'competition', jsonb_build_object('mode', 'new', 'id', public.qa_id('43431000', 92), 'title', 'QA 短水路の新しい大会',
                                    'date', '2026-12-06', 'end_date', null, 'place', null, 'pool_type', 0),
  'records', jsonb_build_array(jsonb_build_object('id', public.qa_id('43432000', 92), 'style_id', 10, 'time', 62.1,
      'reaction_time', null, 'note', null, 'splits', '[]'::jsonb)))) is not null;
select public.qa_call('i2b', 'mcp_create_competition_result', jsonb_build_object(
  'competition', jsonb_build_object('mode', 'existing', 'id', public.qa_id('43431000', 1)),
  'records', jsonb_build_array(jsonb_build_object('id', public.qa_id('43432000', 92), 'style_id', 10, 'time', 62.1,
      'reaction_time', null, 'note', null, 'splits', '[]'::jsonb)))) is not null;
select public.qa_logout();

select is(array[public.qa_ret('i1a') ->> 'already_saved', public.qa_ret('i1b') ->> 'error', public.qa_ret('i1b') ->> 'already_saved'],
  array['false', null, 'true'], 'I-1: 既存の大会で作った記録を、新しい大会の指定で再送すると already_saved: true (例外にしない)');
select is(public.qa_ret('i1b') #>> '{competition,id}', public.qa_id('43431000', 1)::text,
  'I-2: 返す大会は、記録が実際に入っている既存の大会 (payload の新しい大会でも null でもない)');
select is(public.qa_ret('i1b') #>> '{competition,pool_type}', '1', 'I-3: 返す水路は、記録が入っている大会の水路 (長水路)');
select is(
  array[(select count(*)::text from public.competitions where id = public.qa_id('43431000', 91)),
        (select competition_id::text from public.records where id = public.qa_id('43432000', 91))],
  array['0', public.qa_id('43431000', 1)::text], 'I-4: 新しい大会は作らず、記録も動かさない');
select is(array[public.qa_ret('i2a') ->> 'already_saved', public.qa_ret('i2b') ->> 'error', public.qa_ret('i2b') ->> 'already_saved'],
  array['false', null, 'true'], 'I-5: 新しい大会で作った記録を、既存の大会の指定で再送すると already_saved: true');
select is(public.qa_ret('i2b') #>> '{competition,id}', public.qa_id('43431000', 92)::text,
  'I-6: 返す大会は、記録が実際に入っている新しい大会 (payload の既存の大会ではない)');
select is(public.qa_ret('i2b') #>> '{competition,pool_type}', '0', 'I-7: 返す水路は、記録が入っている大会の水路 (短水路)');
select is((select competition_id::text from public.records where id = public.qa_id('43432000', 92)),
  public.qa_id('43431000', 92)::text, 'I-8: 記録は元の大会のまま (既存の大会へ移さない)');

-- =============================================================================
-- J. competition.mode が無い・不正な payload は invalid_parameter_value (22023) で拒否し、何も書かない (13.3) (3)
-- =============================================================================
select public.qa_login_as(public.qa_id('43430000', 1));
select public.qa_call('j1', 'mcp_create_competition_result', jsonb_build_object(
  'competition', jsonb_build_object('id', public.qa_id('43431000', 95), 'title', 'QA mode なし', 'date', '2026-12-06',
                                    'end_date', null, 'place', null, 'pool_type', 0),
  'records', jsonb_build_array(jsonb_build_object('id', public.qa_id('43432000', 95), 'style_id', 10, 'time', 62.0,
      'reaction_time', null, 'note', null, 'splits', '[]'::jsonb)))) is not null;
select public.qa_call('j2', 'mcp_create_competition_result', jsonb_build_object(
  'competition', jsonb_build_object('mode', 'NEW', 'id', public.qa_id('43431000', 96), 'title', 'QA mode が大文字',
                                    'date', '2026-12-06', 'end_date', null, 'place', null, 'pool_type', 0),
  'records', jsonb_build_array(jsonb_build_object('id', public.qa_id('43432000', 96), 'style_id', 10, 'time', 62.0,
      'reaction_time', null, 'note', null, 'splits', '[]'::jsonb)))) is not null;
select public.qa_logout();
select is(public.qa_ret('j1') ->> 'error', '22023', 'J-1: competition.mode が無い payload は 22023 (invalid_parameter_value)');
select is(public.qa_ret('j2') ->> 'error', '22023', 'J-2: competition.mode が existing・new 以外 (NEW) は 22023');
select is(
  (select count(*)::int from public.records where id in (public.qa_id('43432000', 95), public.qa_id('43432000', 96)))
  + (select count(*)::int from public.competitions where id in (public.qa_id('43431000', 95), public.qa_id('43431000', 96))),
  0, 'J-3: mode が不正な呼び出しでは、大会も記録も書かない');

-- =============================================================================
-- G. 本人が分からない呼び出し (5)
-- =============================================================================
select public.qa_login_without_sub();
select public.qa_call('g1', 'mcp_create_practice_log', public.qa_practice_with_times(51, 1)) is not null;
select public.qa_call('g2', 'mcp_create_competition_result', public.qa_new_competition(51, 2, array[[0]])) is not null;
select public.qa_logout();
select ok(public.qa_ret('g1') ->> 'error' is not null, 'G-1: auth.uid() が無い呼び出しは例外 (user_id が NULL の練習を作らない)');
select is((select count(*)::int from public.practices where id = public.qa_id('43433000', 51)), 0, 'G-2: その練習は残らない');
select ok(public.qa_ret('g2') ->> 'error' is not null
          and (select count(*) from public.competitions where id = public.qa_id('43431000', 51)) = 0,
  'G-3: auth.uid() が無い大会記録の作成も例外で、何も残らない');

select public.qa_login_anon();
select public.qa_call('g3', 'mcp_create_practice_log', public.qa_practice_with_times(52, 1)) is not null;
select public.qa_logout();
select is(public.qa_ret('g3') ->> 'error', '42501', 'G-4: anon は呼べない (実行権限なし)');
select is((select count(*)::int from public.practices where id = public.qa_id('43433000', 52)), 0, 'G-5: anon の呼び出しで何も残らない');

select * from finish();
rollback;
