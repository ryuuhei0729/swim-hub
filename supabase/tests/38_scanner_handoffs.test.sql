-- =============================================================================
-- pgTAP: scanner_handoffs (SwimHub Scanner → SwimHub 解析結果の受け渡し)
--
-- 対象 migration:
--   20261208000000_add_scanner_handoffs.sql            (W1 テーブル・CHECK・RLS・GRANT・トリガ)
--   20261208000001_scanner_handoff_rpcs.sql            (W2 状態 RPC・consume RPC)
--   20261208000002_register_scanner_handoff_cleanup_cron.sql (W3 定期削除)
--   20261208000003_weekly_report_exclude_scanner_handoffs.sql (W4 週次レポートの除外)
-- 仕様: docs/specs/scanner-handoff.md (Sprint Contract v2) §1.2 / §1.4 / §1.5 / §1.8 / §1.9 / §1.10
-- 成功条件: §4 の 1〜9, 50 (DB 側)
--
-- 実行: bash supabase/tests/fixtures/run_pgtap.sh 37
--       (隔離 DB なら PGPORT=54399 bash supabase/tests/fixtures/run_pgtap.sh 37)
-- 全フィクスチャは rollback で消える。
--
-- 時刻: トランザクション内では now() が一定なので、期限切れの行は postgres で
-- expires_at を過去にずらして作る (クライアントは expires_at を書けない)。
-- 期限の境界 (§7.2-2): 有効 = expires_at > now()。expires_at = now() ちょうどは期限切れ
-- (状態 RPC は expired、SELECT・consume は不可、cron は消す)。同じトランザクションの now() で固定する。
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;

select plan(153);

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

-- 受け渡しデータの組み立て (実物の形: scanner の結果画面で直した後の値)
create function public.qa_sh_menu(
  p_distance jsonb default '100', p_rep jsonb default '6', p_set jsonb default '3',
  p_circle jsonb default '90', p_description jsonb default '"6x3x100 Hard"'
) returns jsonb language sql immutable as $$
  select jsonb_build_object('distance', p_distance, 'repCount', p_rep, 'setCount', p_set,
                            'circle', p_circle, 'description', p_description)
$$;

-- 1 人分。times は p_len 件 (値は 60.12 から少しずつずらす。3 件ごとに null を混ぜる)
create function public.qa_sh_swimmer(
  p_no jsonb default '1', p_name jsonb default '"山田太郎"', p_style jsonb default '"Fr"', p_len int default 18
) returns jsonb language sql immutable as $$
  select jsonb_build_object(
    'no', p_no, 'name', p_name, 'style', p_style,
    'times', coalesce((
      select jsonb_agg(case when i % 3 = 0 then 'null'::jsonb else to_jsonb(60.12 + i) end order by i)
      from generate_series(1, p_len) i), '[]'::jsonb))
$$;

-- n 人分 (no は 1..n、times は p_len 件、値は p_value 固定)
create function public.qa_sh_swimmers(p_n int, p_len int default 0, p_value numeric default 30.5)
returns jsonb language sql immutable as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'no', n, 'name', 'S' || n, 'style', 'Fr',
    'times', coalesce((select jsonb_agg(to_jsonb(p_value)) from generate_series(1, p_len)), '[]'::jsonb))
    order by n), '[]'::jsonb)
  from generate_series(1, p_n) n
$$;

-- 実物の形 (6 本 × 3 セット = 18 件に null を混ぜたもの、2 人)
create function public.qa_sh_real_swimmers() returns jsonb language sql immutable as $$
  select jsonb_build_array(
    public.qa_sh_swimmer('1', '"山田太郎"', '"Fr"', 18),
    public.qa_sh_swimmer('2', '""', '"IM"', 18))
$$;

-- plpgsql にしておく (sql 関数は作成時に本体を検証するので、未実装だとここで止まって何も走らない)
create function public.qa_sh_valid(p_menu jsonb, p_swimmers jsonb) returns boolean language plpgsql as $$
begin
  return public.scanner_handoff_payload_is_valid(p_menu, p_swimmers);
end $$;

-- -----------------------------------------------------------------------------
-- フィクスチャ (postgres = BYPASSRLS)   ID: 3737xxxx-0000-4000-a000-0000000000NN
--   ユーザー (37370000-...-0000000000NN)
--     01 owner   チーム T の管理者 / チーム R の一般メンバー。受け渡しの持ち主
--     02 other   別アカウント
--     03 guard   チーム T の保護者アカウント
--     04 limit   件数上限の検証用
--     05 check   CHECK の検証用
--     06 gone    ユーザー削除 (CASCADE) の検証用
--     07 radmin  チーム R の管理者
--   練習 (37372000-...)
--     01 owner の個人練習            02 owner の別の個人練習
--     03 チーム T の練習 (owner が管理者) 04 チーム R の練習 (owner は一般メンバー)
--     05 other の個人練習            06 owner の個人練習 (削除して SET NULL を見る)
--   練習ログ (37373000-...)
--     ログ id = H_IND (37374000-...-000000000002): owner / 練習 01
--     37373000-...-000000000005: other / 練習 05
--     37373000-...-000000000022: owner / 練習 02
-- -----------------------------------------------------------------------------
insert into auth.users (id, email)
select ('37370000-0000-4000-a000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'qa-sh-' || n || '@example.test'
from generate_series(1, 7) n;

insert into public.users (id, name)
select id, email from auth.users where email like 'qa-sh-%@example.test'
on conflict (id) do nothing;

insert into public.teams (id, name, invite_code, created_by) values
  ('37371000-0000-4000-a000-000000000001', 'QA SH T', 'QA-SH-T', '37370000-0000-4000-a000-000000000001'),
  ('37371000-0000-4000-a000-000000000002', 'QA SH R', 'QA-SH-R', '37370000-0000-4000-a000-000000000007');

insert into public.team_memberships (team_id, user_id, role, status, is_active, joined_at, is_swimmer) values
  ('37371000-0000-4000-a000-000000000001', '37370000-0000-4000-a000-000000000001', 'admin',    'approved', true, '2026-01-01', true),
  ('37371000-0000-4000-a000-000000000001', '37370000-0000-4000-a000-000000000003', 'guardian', 'approved', true, '2026-01-01', false),
  ('37371000-0000-4000-a000-000000000002', '37370000-0000-4000-a000-000000000007', 'admin',    'approved', true, '2026-01-01', true),
  ('37371000-0000-4000-a000-000000000002', '37370000-0000-4000-a000-000000000001', 'user',     'approved', true, '2026-01-01', true);

insert into public.practices (id, user_id, team_id, date) values
  ('37372000-0000-4000-a000-000000000001', '37370000-0000-4000-a000-000000000001', null, '2026-12-06'),
  ('37372000-0000-4000-a000-000000000002', '37370000-0000-4000-a000-000000000001', null, '2026-12-05'),
  ('37372000-0000-4000-a000-000000000003', '37370000-0000-4000-a000-000000000001', '37371000-0000-4000-a000-000000000001', '2026-12-06'),
  ('37372000-0000-4000-a000-000000000004', '37370000-0000-4000-a000-000000000007', '37371000-0000-4000-a000-000000000002', '2026-12-06'),
  ('37372000-0000-4000-a000-000000000005', '37370000-0000-4000-a000-000000000002', null, '2026-12-06'),
  ('37372000-0000-4000-a000-000000000006', '37370000-0000-4000-a000-000000000001', null, '2026-12-04');

insert into public.practice_logs (id, user_id, practice_id, style, rep_count, set_count, distance) values
  ('37374000-0000-4000-a000-000000000002', '37370000-0000-4000-a000-000000000001', '37372000-0000-4000-a000-000000000001', 'Fr', 6, 3, 100),
  ('37373000-0000-4000-a000-000000000005', '37370000-0000-4000-a000-000000000002', '37372000-0000-4000-a000-000000000005', 'Fr', 1, 1, 50),
  ('37373000-0000-4000-a000-000000000022', '37370000-0000-4000-a000-000000000001', '37372000-0000-4000-a000-000000000002', 'Fr', 1, 1, 50);

-- =============================================================================
-- A. 構造 (列・既定値・RLS・index・トリガ) — 成功条件 1, 2, 5
-- =============================================================================
select has_table('public', 'scanner_handoffs', 'A-1: public.scanner_handoffs がある');
select columns_are('public', 'scanner_handoffs',
  array['id', 'user_id', 'menu', 'swimmers', 'created_at', 'expires_at', 'consumed_at', 'consumed_practice_id'],
  'A-2: 列は契約 §1.1 のとおり (余計な列が無い)');
select ok(
  (select relrowsecurity from pg_class where oid = 'public.scanner_handoffs'::regclass),
  'A-3: RLS が有効');
select is(
  (select count(*)::int from pg_policies
    where schemaname = 'public' and tablename = 'scanner_handoffs' and cmd in ('UPDATE', 'DELETE', 'ALL')),
  0, 'A-4: UPDATE / DELETE (ALL も) のポリシーは作らない');
select ok(
  exists (select 1 from pg_trigger
    where tgrelid = 'public.scanner_handoffs'::regclass and tgname = 'guardian_read_only_guard' and not tgisinternal),
  'A-5: guardian_read_only_guard トリガが付いている');
select ok(
  exists (select 1 from pg_indexes where schemaname = 'public' and tablename = 'scanner_handoffs'
    and indexdef ~* '\(user_id, expires_at\)'),
  'A-6: (user_id, expires_at) の index がある');
select ok(
  exists (select 1 from pg_indexes where schemaname = 'public' and tablename = 'scanner_handoffs'
    and indexdef ~* '\(expires_at\)'),
  'A-7: (expires_at) の index がある (定期削除用)');
select fk_ok('public', 'scanner_handoffs', 'user_id', 'public', 'users', 'id',
  'A-8: user_id → users(id)');
select fk_ok('public', 'scanner_handoffs', 'consumed_practice_id', 'public', 'practices', 'id',
  'A-9: consumed_practice_id → practices(id)');

-- =============================================================================
-- B. 形の検証関数 scanner_handoff_payload_is_valid (§1.2) — 成功条件 3, 50
--    境界は scanner の validateScanResult / scan-timesheet と同じ値
--    (distance 1〜4000、repCount 1〜50、setCount 1〜20)
-- =============================================================================
select ok(public.qa_sh_valid(public.qa_sh_menu(), public.qa_sh_real_swimmers()),
  'B-1: 実物の形 (6本×3セット=18件に null を混ぜた 2 人) は通る');
select is(
  (select provolatile::text from pg_proc where oid = 'public.scanner_handoff_payload_is_valid(jsonb, jsonb)'::regprocedure),
  'i', 'B-2: IMMUTABLE');

-- menu.distance
select ok(public.qa_sh_valid(public.qa_sh_menu(p_distance => '1'), '[]'), 'B-3: distance 1 は通る');
select ok(public.qa_sh_valid(public.qa_sh_menu(p_distance => '4000'), '[]'), 'B-4: distance 4000 は通る');
select ok(not public.qa_sh_valid(public.qa_sh_menu(p_distance => '0'), '[]'), 'B-5: distance 0 は拒否');
select ok(not public.qa_sh_valid(public.qa_sh_menu(p_distance => '4001'), '[]'), 'B-6: distance 4001 は拒否');
select ok(not public.qa_sh_valid(public.qa_sh_menu(p_distance => '-50'), '[]'), 'B-7: distance 負数は拒否');
select ok(not public.qa_sh_valid(public.qa_sh_menu(p_distance => '100.5'), '[]'), 'B-8: distance 小数は拒否');
select ok(not public.qa_sh_valid(public.qa_sh_menu(p_distance => '"100"'), '[]'), 'B-9: distance 文字列は拒否 (例外ではなく false)');
select ok(not public.qa_sh_valid(public.qa_sh_menu(p_distance => 'null'), '[]'), 'B-10: distance null は拒否');
select ok(not public.qa_sh_valid(public.qa_sh_menu() - 'distance', '[]'), 'B-11: distance 欠落は拒否');

-- menu.repCount / setCount
select ok(public.qa_sh_valid(public.qa_sh_menu(p_rep => '50', p_set => '1'), '[]'), 'B-12: repCount 50 は通る');
select ok(not public.qa_sh_valid(public.qa_sh_menu(p_rep => '51'), '[]'), 'B-13: repCount 51 は拒否');
select ok(not public.qa_sh_valid(public.qa_sh_menu(p_rep => '0'), '[]'), 'B-14: repCount 0 は拒否');
select ok(public.qa_sh_valid(public.qa_sh_menu(p_rep => '1', p_set => '20'), '[]'), 'B-15: setCount 20 は通る');
select ok(not public.qa_sh_valid(public.qa_sh_menu(p_set => '21'), '[]'), 'B-16: setCount 21 は拒否');
select ok(not public.qa_sh_valid(public.qa_sh_menu(p_set => '0'), '[]'), 'B-17: setCount 0 は拒否');

-- menu.circle (null または 0 < x <= 3600)
select ok(public.qa_sh_valid(public.qa_sh_menu(p_circle => 'null'), '[]'), 'B-18: circle null は通る');
select ok(public.qa_sh_valid(public.qa_sh_menu(p_circle => '3600'), '[]'), 'B-19: circle 3600 は通る');
select ok(public.qa_sh_valid(public.qa_sh_menu(p_circle => '75.5'), '[]'), 'B-20: circle 小数 (75.5) は通る');
select ok(not public.qa_sh_valid(public.qa_sh_menu(p_circle => '0'), '[]'), 'B-21: circle 0 は拒否');
select ok(not public.qa_sh_valid(public.qa_sh_menu(p_circle => '3600.01'), '[]'), 'B-22: circle 3600.01 は拒否');
select ok(not public.qa_sh_valid(public.qa_sh_menu(p_circle => '"1:30"'), '[]'), 'B-23: circle 文字列は拒否');

-- menu.description (文字列 500 文字以下、無ければ空とみなす)
select ok(public.qa_sh_valid(public.qa_sh_menu(p_description => to_jsonb(repeat('あ', 500))), '[]'),
  'B-24: description 500 文字 (マルチバイト) は通る');
select ok(not public.qa_sh_valid(public.qa_sh_menu(p_description => to_jsonb(repeat('a', 501))), '[]'),
  'B-25: description 501 文字は拒否');
select ok(public.qa_sh_valid(public.qa_sh_menu() - 'description', '[]'), 'B-26: description が無くても通る');
select ok(not public.qa_sh_valid(public.qa_sh_menu(p_description => '123'), '[]'), 'B-27: description 数値は拒否');

-- menu の形とサイズ
select ok(not public.qa_sh_valid('[]'::jsonb, '[]'), 'B-28: menu が配列なら拒否');
select ok(not public.qa_sh_valid('"menu"'::jsonb, '[]'), 'B-29: menu が文字列なら拒否');
select ok(not public.qa_sh_valid(public.qa_sh_menu() || jsonb_build_object('x', repeat('a', 4100)), '[]'),
  'B-30: menu のサイズが 4096 バイトを超えたら拒否');

-- swimmers の形・件数・サイズ
select ok(not public.qa_sh_valid(public.qa_sh_menu(), '{}'::jsonb), 'B-31: swimmers がオブジェクトなら拒否');
select ok(public.qa_sh_valid(public.qa_sh_menu(), public.qa_sh_swimmers(200)), 'B-32: 選手 200 件は通る');
select ok(not public.qa_sh_valid(public.qa_sh_menu(), public.qa_sh_swimmers(201)), 'B-33: 選手 201 件は拒否');
-- サイズ: 50本×20セット=1000 件 × 30 人で 256KB を超える (前提も確かめる)
select ok(octet_length(public.qa_sh_swimmers(30, 1000, 12345.67)::text) > 262144,
  'B-34 (前提): 30 人 × 1000 件は 256KB を超える');
select ok(not public.qa_sh_valid(public.qa_sh_menu(p_rep => '50', p_set => '20'), public.qa_sh_swimmers(30, 1000, 12345.67)),
  'B-35: swimmers のサイズが 256KB を超えたら拒否 (件数・times の長さは範囲内)');
select ok(octet_length(public.qa_sh_swimmers(25, 1000, 12345.67)::text) <= 262144
          and public.qa_sh_valid(public.qa_sh_menu(p_rep => '50', p_set => '20'), public.qa_sh_swimmers(25, 1000, 12345.67)),
  'B-36: 256KB 以下 (25 人 × 1000 件) なら通る');

-- swimmers[]
select ok(not public.qa_sh_valid(public.qa_sh_menu(), '["x"]'), 'B-37: 選手が文字列なら拒否');
select ok(public.qa_sh_valid(public.qa_sh_menu(), jsonb_build_array(public.qa_sh_swimmer(p_no => '1000'))),
  'B-38: no 1000 は通る');
select ok(not public.qa_sh_valid(public.qa_sh_menu(), jsonb_build_array(public.qa_sh_swimmer(p_no => '0'))),
  'B-39: no 0 は拒否');
select ok(not public.qa_sh_valid(public.qa_sh_menu(), jsonb_build_array(public.qa_sh_swimmer(p_no => '1001'))),
  'B-40: no 1001 は拒否');
select ok(not public.qa_sh_valid(public.qa_sh_menu(), jsonb_build_array(public.qa_sh_swimmer(p_no => '1.5'))),
  'B-41: no 小数は拒否');
select ok(not public.qa_sh_valid(public.qa_sh_menu(),
    jsonb_build_array(public.qa_sh_swimmer(p_no => '3'), public.qa_sh_swimmer(p_no => '3', p_name => '"別人"'))),
  'B-42: no の重複は拒否');
select ok(public.qa_sh_valid(public.qa_sh_menu(), jsonb_build_array(public.qa_sh_swimmer(p_name => to_jsonb(repeat('名', 100))))),
  'B-43: name 100 文字は通る');
select ok(not public.qa_sh_valid(public.qa_sh_menu(), jsonb_build_array(public.qa_sh_swimmer(p_name => to_jsonb(repeat('名', 101))))),
  'B-44: name 101 文字は拒否');
select ok(public.qa_sh_valid(public.qa_sh_menu(), jsonb_build_array(public.qa_sh_swimmer(p_name => '""'))),
  'B-45: name 空文字は通る');
select ok(not public.qa_sh_valid(public.qa_sh_menu(), jsonb_build_array(public.qa_sh_swimmer(p_name => '12'))),
  'B-46: name 数値は拒否');
select ok(
  (select bool_and(public.qa_sh_valid(public.qa_sh_menu(), jsonb_build_array(public.qa_sh_swimmer(p_style => to_jsonb(s)))))
     from unnest(array['Fr', 'Br', 'Ba', 'Fly', 'IM']) s),
  'B-47: style 5 種 (Fr / Br / Ba / Fly / IM) は通る');
select ok(not public.qa_sh_valid(public.qa_sh_menu(), jsonb_build_array(public.qa_sh_swimmer(p_style => '"XX"'))),
  'B-48: style "XX" は拒否');
select ok(not public.qa_sh_valid(public.qa_sh_menu(), jsonb_build_array(public.qa_sh_swimmer(p_style => '"fr"'))),
  'B-49: style の小文字 "fr" は DB では拒否 (送る側が正規化する)');
select ok(not public.qa_sh_valid(public.qa_sh_menu(),
    jsonb_build_array(jsonb_set(public.qa_sh_swimmer(), '{times}', '"30.5"'))),
  'B-50: times が配列でなければ拒否');

-- times[] (長さ <= repCount × setCount、各要素は null または 0 < x < 36000)
select ok(public.qa_sh_valid(public.qa_sh_menu(p_rep => '6', p_set => '3'), jsonb_build_array(public.qa_sh_swimmer(p_len => 18))),
  'B-51: times 18 件 (= 6×3) は通る');
select ok(not public.qa_sh_valid(public.qa_sh_menu(p_rep => '6', p_set => '3'), jsonb_build_array(public.qa_sh_swimmer(p_len => 19))),
  'B-52: times 19 件 (> 6×3) は拒否');
select ok(public.qa_sh_valid(public.qa_sh_menu(p_rep => '6', p_set => '3'), jsonb_build_array(public.qa_sh_swimmer(p_len => 0))),
  'B-53: times 0 件は通る');
select ok(public.qa_sh_valid(public.qa_sh_menu(p_rep => '50', p_set => '20'), public.qa_sh_swimmers(1, 1000)),
  'B-54: times 1000 件 (= 50×20) は通る');
select ok(public.qa_sh_valid(public.qa_sh_menu(p_rep => '1', p_set => '1'),
    jsonb_build_array(jsonb_set(public.qa_sh_swimmer(), '{times}', '[35999.99]'))),
  'B-55: タイム 35999.99 は通る');
select ok(not public.qa_sh_valid(public.qa_sh_menu(p_rep => '1', p_set => '1'),
    jsonb_build_array(jsonb_set(public.qa_sh_swimmer(), '{times}', '[36000]'))),
  'B-56: タイム 36000 は拒否');
select ok(not public.qa_sh_valid(public.qa_sh_menu(p_rep => '1', p_set => '1'),
    jsonb_build_array(jsonb_set(public.qa_sh_swimmer(), '{times}', '[0]'))),
  'B-57: タイム 0 は拒否');
select ok(not public.qa_sh_valid(public.qa_sh_menu(p_rep => '1', p_set => '1'),
    jsonb_build_array(jsonb_set(public.qa_sh_swimmer(), '{times}', '[-1]'))),
  'B-58: タイム負数は拒否');
select ok(not public.qa_sh_valid(public.qa_sh_menu(p_rep => '1', p_set => '1'),
    jsonb_build_array(jsonb_set(public.qa_sh_swimmer(), '{times}', '["30.5"]'))),
  'B-59: タイム文字列は拒否');
select ok(public.qa_sh_valid(public.qa_sh_menu(p_rep => '2', p_set => '1'),
    jsonb_build_array(jsonb_set(public.qa_sh_swimmer(), '{times}', '[null, 0.01]'))),
  'B-60: タイム null と 0.01 は通る');

-- =============================================================================
-- C. INSERT (CHECK の配線・列 GRANT・RLS) — 成功条件 1, 2, 3
-- =============================================================================
select public.qa_login_as('37370000-0000-4000-a000-000000000005');
select lives_ok(
  $$ insert into public.scanner_handoffs (id, menu, swimmers)
     values ('37374000-0000-4000-a000-000000000501', public.qa_sh_menu(), public.qa_sh_real_swimmers()) $$,
  'C-1: id / menu / swimmers だけを指定した INSERT は通る');
select public.qa_logout();
select is(
  (select user_id from public.scanner_handoffs where id = '37374000-0000-4000-a000-000000000501'),
  '37370000-0000-4000-a000-000000000005'::uuid, 'C-2: user_id は auth.uid() が入る');
select ok(
  (select expires_at = created_at + interval '24 hours' and consumed_at is null and consumed_practice_id is null
     from public.scanner_handoffs where id = '37374000-0000-4000-a000-000000000501'),
  'C-3: expires_at は作成から 24 時間後、consumed_* は NULL');

select public.qa_login_as('37370000-0000-4000-a000-000000000005');
select throws_ok(
  $$ insert into public.scanner_handoffs (id, menu, swimmers)
     values (gen_random_uuid(), public.qa_sh_menu(p_distance => '4001'), '[]') $$,
  '23514', null, 'C-4: distance 4001 の INSERT は CHECK で拒否 (23514)');
select throws_ok(
  $$ insert into public.scanner_handoffs (id, menu, swimmers)
     values (gen_random_uuid(), '[]'::jsonb, '[]') $$,
  '23514', null, 'C-5: menu が配列の INSERT は CHECK で拒否');
select throws_ok(
  $$ insert into public.scanner_handoffs (id, menu, swimmers)
     values (gen_random_uuid(), public.qa_sh_menu(), jsonb_build_array(public.qa_sh_swimmer(p_len => 19))) $$,
  '23514', null, 'C-6: times が rep×set を超える INSERT は CHECK で拒否');
select throws_ok(
  $$ insert into public.scanner_handoffs (id, menu, swimmers)
     values (gen_random_uuid(), public.qa_sh_menu(), public.qa_sh_swimmers(201)) $$,
  '23514', null, 'C-7: 選手 201 件の INSERT は CHECK で拒否');
select throws_ok(
  $$ insert into public.scanner_handoffs (id, menu, swimmers)
     values (gen_random_uuid(), public.qa_sh_menu(p_rep => '50', p_set => '20'), public.qa_sh_swimmers(30, 1000, 12345.67)) $$,
  '23514', null, 'C-8: 256KB を超える INSERT は CHECK で拒否');
select throws_ok(
  $$ insert into public.scanner_handoffs (id, menu, swimmers)
     values ('37374000-0000-4000-a000-000000000501', public.qa_sh_menu(), public.qa_sh_real_swimmers()) $$,
  '23505', null, 'C-9: 同じ id の再送は主キー重複 (23505。scanner は成功扱いにする)');

-- 列 GRANT: id / menu / swimmers 以外は指定できない
select throws_ok(
  $$ insert into public.scanner_handoffs (id, user_id, menu, swimmers)
     values (gen_random_uuid(), '37370000-0000-4000-a000-000000000005', public.qa_sh_menu(), '[]') $$,
  '42501', null, 'C-10: user_id を (自分でも) 指定した INSERT は拒否');
select throws_ok(
  $$ insert into public.scanner_handoffs (id, user_id, menu, swimmers)
     values (gen_random_uuid(), '37370000-0000-4000-a000-000000000002', public.qa_sh_menu(), '[]') $$,
  '42501', null, 'C-11: 他人の user_id を指定した INSERT は拒否');
select throws_ok(
  $$ insert into public.scanner_handoffs (id, menu, swimmers, expires_at)
     values (gen_random_uuid(), public.qa_sh_menu(), '[]', now() + interval '365 days') $$,
  '42501', null, 'C-12: expires_at を指定した INSERT は拒否');
select throws_ok(
  $$ insert into public.scanner_handoffs (id, menu, swimmers, created_at)
     values (gen_random_uuid(), public.qa_sh_menu(), '[]', now()) $$,
  '42501', null, 'C-13: created_at を指定した INSERT は拒否');
select throws_ok(
  $$ insert into public.scanner_handoffs (id, menu, swimmers, consumed_at)
     values (gen_random_uuid(), public.qa_sh_menu(), '[]', now()) $$,
  '42501', null, 'C-14: consumed_at を指定した INSERT は拒否');
select throws_ok(
  $$ insert into public.scanner_handoffs (id, menu, swimmers, consumed_practice_id)
     values (gen_random_uuid(), public.qa_sh_menu(), '[]', '37372000-0000-4000-a000-000000000001') $$,
  '42501', null, 'C-15: consumed_practice_id を指定した INSERT は拒否');

-- UPDATE / DELETE は権限ごと無い
select throws_ok(
  $$ update public.scanner_handoffs set consumed_at = now() where id = '37374000-0000-4000-a000-000000000501' $$,
  '42501', null, 'C-16: authenticated は UPDATE できない (consumed_at を直接書けない)');
select throws_ok(
  $$ update public.scanner_handoffs set expires_at = now() + interval '30 days' $$,
  '42501', null, 'C-17: authenticated は expires_at を延ばせない');
select throws_ok(
  $$ delete from public.scanner_handoffs where id = '37374000-0000-4000-a000-000000000501' $$,
  '42501', null, 'C-18: authenticated は DELETE できない');

-- anon
select public.qa_login_anon();
select throws_ok($$ select count(*) from public.scanner_handoffs $$, '42501', null, 'C-19: anon は SELECT できない');
select throws_ok(
  $$ insert into public.scanner_handoffs (id, menu, swimmers) values (gen_random_uuid(), public.qa_sh_menu(), '[]') $$,
  '42501', null, 'C-20: anon は INSERT できない');
select public.qa_logout();

-- =============================================================================
-- D. 保護者・件数上限 — 成功条件 5
-- =============================================================================
select public.qa_login_as('37370000-0000-4000-a000-000000000003');
select throws_ok(
  $$ insert into public.scanner_handoffs (id, menu, swimmers) values (gen_random_uuid(), public.qa_sh_menu(), '[]') $$,
  '42501', 'guardian accounts are read-only', 'D-1: 保護者アカウントは INSERT できない');

select public.qa_login_as('37370000-0000-4000-a000-000000000004');
select lives_ok(
  $$ do $d$ begin
       for i in 1..50 loop
         insert into public.scanner_handoffs (id, menu, swimmers)
         values (('37374000-0000-4000-a000-' || lpad((4000 + i)::text, 12, '0'))::uuid,
                 public.qa_sh_menu(), public.qa_sh_real_swimmers());
       end loop;
     end $d$ $$,
  'D-2: 未期限切れが 50 件になるまでは入れられる');
select public.qa_logout();
select is((select count(*)::int from public.scanner_handoffs where user_id = '37370000-0000-4000-a000-000000000004'),
  50, 'D-3 (前提): 50 件入っている');
select public.qa_login_as('37370000-0000-4000-a000-000000000004');
select throws_ok(
  $$ insert into public.scanner_handoffs (id, menu, swimmers)
     values ('37374000-0000-4000-a000-000000004051', public.qa_sh_menu(), public.qa_sh_real_swimmers()) $$,
  'P0001', null, 'D-4: 未期限切れが 50 件あると 51 件目は拒否 (ERRCODE P0001。§7.2-3)');
select public.qa_logout();
update public.scanner_handoffs set expires_at = now() - interval '1 minute'
  where id = '37374000-0000-4000-a000-000000004001';
select public.qa_login_as('37370000-0000-4000-a000-000000000004');
select lives_ok(
  $$ insert into public.scanner_handoffs (id, menu, swimmers)
     values ('37374000-0000-4000-a000-000000004051', public.qa_sh_menu(), public.qa_sh_real_swimmers()) $$,
  'D-5: 1 件が期限切れになれば (未期限切れ 49 件) また入れられる (期限切れは数えない)');
select throws_ok(
  $$ insert into public.scanner_handoffs (id, menu, swimmers)
     values ('37374000-0000-4000-a000-000000004052', public.qa_sh_menu(), public.qa_sh_real_swimmers()) $$,
  'P0001', null, 'D-5b (前提): また 50 件になったので 52 件目は拒否');
select public.qa_logout();
update public.scanner_handoffs set expires_at = now()
  where id = '37374000-0000-4000-a000-000000004002';
select public.qa_login_as('37370000-0000-4000-a000-000000000004');
select lives_ok(
  $$ insert into public.scanner_handoffs (id, menu, swimmers)
     values ('37374000-0000-4000-a000-000000004052', public.qa_sh_menu(), public.qa_sh_real_swimmers()) $$,
  'D-5c: expires_at = now() ちょうどの行は期限切れとして数えない (§7.2-2)');
select public.qa_login_as('37370000-0000-4000-a000-000000000005');
select lives_ok(
  $$ insert into public.scanner_handoffs (id, menu, swimmers)
     values ('37374000-0000-4000-a000-000000000502', public.qa_sh_menu(), public.qa_sh_real_swimmers()) $$,
  'D-6: 上限はユーザーごと (別のユーザーは入れられる)');
select public.qa_logout();

-- =============================================================================
-- E. 受け渡しのフィクスチャ (owner = 01、other = 02 が自分で INSERT する)
--   H1     37374000-...-000000000001  チームの consume 用
--   H_IND  37374000-...-000000000002  個人の consume 用 (ログ id と同じ)
--   H_LOG  37374000-...-000000000003  p_practice_log_id の forbidden 用
--   H_FORB 37374000-...-000000000004  練習の forbidden 用
--   H_EXP  37374000-...-000000000005  期限切れ (未使用)
--   H_EC   37374000-...-000000000006  期限切れ + 使用済み
--   H_OK   37374000-...-000000000007  有効
--   H_FK   37374000-...-000000000008  consumed_practice_id の SET NULL 用
--   H_EQ   37374000-...-000000000009  expires_at = now() ちょうど (期限切れ。§7.2-2)
--   H_GT   37374000-...-000000000010  expires_at = now() + 1 マイクロ秒 (有効)
--   H_B    37374000-...-000000000101  other の有効な行
--   H_BEC  37374000-...-000000000102  other の期限切れ + 使用済み
-- =============================================================================
select public.qa_login_as('37370000-0000-4000-a000-000000000001');
insert into public.scanner_handoffs (id, menu, swimmers)
select ('37374000-0000-4000-a000-' || lpad(n::text, 12, '0'))::uuid, public.qa_sh_menu(), public.qa_sh_real_swimmers()
from generate_series(1, 10) n;
select public.qa_login_as('37370000-0000-4000-a000-000000000002');
insert into public.scanner_handoffs (id, menu, swimmers) values
  ('37374000-0000-4000-a000-000000000101', public.qa_sh_menu(), public.qa_sh_real_swimmers()),
  ('37374000-0000-4000-a000-000000000102', public.qa_sh_menu(), public.qa_sh_real_swimmers());
select public.qa_logout();
update public.scanner_handoffs set expires_at = now() - interval '1 second'
  where id in ('37374000-0000-4000-a000-000000000005', '37374000-0000-4000-a000-000000000006',
               '37374000-0000-4000-a000-000000000102');
update public.scanner_handoffs set expires_at = now()
  where id = '37374000-0000-4000-a000-000000000009';
update public.scanner_handoffs set expires_at = now() + interval '1 microsecond'
  where id = '37374000-0000-4000-a000-000000000010';
update public.scanner_handoffs
  set consumed_at = now() - interval '2 hours', consumed_practice_id = '37372000-0000-4000-a000-000000000001'
  where id in ('37374000-0000-4000-a000-000000000006', '37374000-0000-4000-a000-000000000102');

-- =============================================================================
-- F. SELECT (RLS: 自分の、未使用・未期限切れの行だけ) — 成功条件 1, 4
-- =============================================================================
select public.qa_login_as('37370000-0000-4000-a000-000000000001');
select is(
  (select array_agg(id order by id) from public.scanner_handoffs),
  array(select ('37374000-0000-4000-a000-' || lpad(n::text, 12, '0'))::uuid from unnest(array[1, 2, 3, 4, 7, 8, 10]) n order by 1),
  'F-1: 自分の有効な行だけが見える (期限切れ・使用済み・他人の行は見えない)');
select is_empty(
  $$ select 1 from public.scanner_handoffs where id = '37374000-0000-4000-a000-000000000005' $$,
  'F-2: 期限切れの自分の行は SELECT できない');
select is_empty(
  $$ select 1 from public.scanner_handoffs where id = '37374000-0000-4000-a000-000000000006' $$,
  'F-3: 使用済み (かつ期限切れ) の自分の行は SELECT できない');
select is_empty(
  $$ select 1 from public.scanner_handoffs where id = '37374000-0000-4000-a000-000000000101' $$,
  'F-4: 他人の有効な行は SELECT できない');
select is_empty(
  $$ select 1 from public.scanner_handoffs where id = '37374000-0000-4000-a000-000000000009' $$,
  'F-5: expires_at = now() ちょうどの自分の行は SELECT できない (有効 = expires_at > now())');
select isnt_empty(
  $$ select 1 from public.scanner_handoffs where id = '37374000-0000-4000-a000-000000000010' $$,
  'F-6: expires_at = now() + 1 マイクロ秒の自分の行は SELECT できる');

-- =============================================================================
-- G. 状態 RPC get_scanner_handoff_status (§1.4) — 成功条件 6
--    優先順位: not_found → other_account → consumed → expired → ok
-- =============================================================================
select public.qa_logout();
select function_returns('public', 'get_scanner_handoff_status', array['uuid'], 'text',
  'G-1: 返り値は text だけ (行の中身を返さない)');
select is_definer('public', 'get_scanner_handoff_status', array['uuid'], 'G-2: SECURITY DEFINER');
select ok(
  (select array_to_string(proconfig, ',') from pg_proc where oid = 'public.get_scanner_handoff_status(uuid)'::regprocedure) ~ 'search_path=',
  'G-3: search_path を固定している');
select ok(
  not has_function_privilege('anon', 'public.get_scanner_handoff_status(uuid)', 'execute')
  and has_function_privilege('authenticated', 'public.get_scanner_handoff_status(uuid)', 'execute'),
  'G-4: anon は実行できず、authenticated は実行できる');

select public.qa_login_as('37370000-0000-4000-a000-000000000001');
select is(public.get_scanner_handoff_status('37374000-0000-4000-a000-000000000007'), 'ok', 'G-5: 自分の有効な行は ok');
select is(public.get_scanner_handoff_status('37374000-0000-4000-a000-0000000009ff'), 'not_found', 'G-6: 行が無ければ not_found');
select is(public.get_scanner_handoff_status('37374000-0000-4000-a000-000000000101'), 'other_account', 'G-7: 他人の行は other_account');
select is(public.get_scanner_handoff_status('37374000-0000-4000-a000-000000000102'), 'other_account',
  'G-8: 他人の行は期限切れ・使用済みでも other_account (other_account が先)');
select is(public.get_scanner_handoff_status('37374000-0000-4000-a000-000000000005'), 'expired', 'G-9: 自分の期限切れの行は expired');
select is(public.get_scanner_handoff_status('37374000-0000-4000-a000-000000000006'), 'consumed',
  'G-10: 自分の使用済みの行は期限切れでも consumed (consumed が先)');
select is(public.get_scanner_handoff_status('37374000-0000-4000-a000-000000000009'), 'expired',
  'G-12: expires_at = now() ちょうどは expired (expires_at <= now())');
select is(public.get_scanner_handoff_status('37374000-0000-4000-a000-000000000010'), 'ok',
  'G-13: expires_at = now() + 1 マイクロ秒は ok');
select public.qa_login_anon();
select throws_ok($$ select public.get_scanner_handoff_status('37374000-0000-4000-a000-000000000007') $$,
  '42501', null, 'G-11: anon は実行できない');
select public.qa_logout();

-- =============================================================================
-- H. consume RPC consume_scanner_handoff (§1.5) — 成功条件 7
-- =============================================================================
select is_definer('public', 'consume_scanner_handoff', array['uuid', 'uuid', 'uuid'], 'H-1: SECURITY DEFINER');
select function_returns('public', 'consume_scanner_handoff', array['uuid', 'uuid', 'uuid'], 'text', 'H-2: 返り値は text');
select ok(
  not has_function_privilege('anon', 'public.consume_scanner_handoff(uuid, uuid, uuid)', 'execute')
  and has_function_privilege('authenticated', 'public.consume_scanner_handoff(uuid, uuid, uuid)', 'execute'),
  'H-3: anon は実行できず、authenticated は実行できる');

select public.qa_login_as('37370000-0000-4000-a000-000000000001');
-- チーム (管理者の練習)。p_practice_log_id は省略できる
select is(public.consume_scanner_handoff('37374000-0000-4000-a000-000000000001', '37372000-0000-4000-a000-000000000003'),
  'ok', 'H-4: 管理者のチーム練習で consume → ok');
select public.qa_logout();
select ok(
  (select consumed_at is not null and consumed_practice_id = '37372000-0000-4000-a000-000000000003'
     from public.scanner_handoffs where id = '37374000-0000-4000-a000-000000000001'),
  'H-5: consumed_at と consumed_practice_id が入る');
select public.qa_login_as('37370000-0000-4000-a000-000000000001');
select is(public.consume_scanner_handoff('37374000-0000-4000-a000-000000000001', '37372000-0000-4000-a000-000000000003'),
  'already', 'H-6: 同じ練習で 2 回目は already (冪等)');
select is(public.consume_scanner_handoff('37374000-0000-4000-a000-000000000001', '37372000-0000-4000-a000-000000000001'),
  'consumed', 'H-7: 別の練習で使用済みなら consumed');
select public.qa_logout();
select is((select consumed_practice_id from public.scanner_handoffs where id = '37374000-0000-4000-a000-000000000001'),
  '37372000-0000-4000-a000-000000000003'::uuid, 'H-8: consumed のとき consumed_practice_id は書き換わらない');

-- 個人 (ログ ID = handoff ID)
select public.qa_login_as('37370000-0000-4000-a000-000000000001');
select is(public.consume_scanner_handoff('37374000-0000-4000-a000-000000000002', '37372000-0000-4000-a000-000000000001',
                                         '37374000-0000-4000-a000-000000000002'),
  'ok', 'H-9: 自分の個人練習 + その練習の自分のログで consume → ok');

-- p_practice_log_id の検証 (保存されていないログでは consume できない)
select is(public.consume_scanner_handoff('37374000-0000-4000-a000-000000000003', '37372000-0000-4000-a000-000000000001',
                                         '37373000-0000-4000-a000-000000000005'),
  'forbidden', 'H-10: 他人のログを渡すと forbidden');
select is(public.consume_scanner_handoff('37374000-0000-4000-a000-000000000003', '37372000-0000-4000-a000-000000000001',
                                         '37373000-0000-4000-a000-000000000022'),
  'forbidden', 'H-11: 別の練習の自分のログを渡すと forbidden');
select is(public.consume_scanner_handoff('37374000-0000-4000-a000-000000000003', '37372000-0000-4000-a000-000000000001',
                                         '37373000-0000-4000-a000-0000000009ff'),
  'forbidden', 'H-12: 存在しないログを渡すと forbidden');

-- 練習の認可
select is(public.consume_scanner_handoff('37374000-0000-4000-a000-000000000004', '37372000-0000-4000-a000-000000000005'),
  'forbidden', 'H-13: 他人の個人練習は forbidden');
select is(public.consume_scanner_handoff('37374000-0000-4000-a000-000000000004', '37372000-0000-4000-a000-000000000004'),
  'forbidden', 'H-14: 管理者でないチームの練習は forbidden');
select is(public.consume_scanner_handoff('37374000-0000-4000-a000-000000000004', '37372000-0000-4000-a000-0000000009ff'),
  'forbidden', 'H-15: 存在しない練習は forbidden');
select public.qa_logout();
select ok(
  (select bool_and(consumed_at is null and consumed_practice_id is null) from public.scanner_handoffs
    where id in ('37374000-0000-4000-a000-000000000003', '37374000-0000-4000-a000-000000000004')),
  'H-16: forbidden のときは claim されない');

-- 状態ごとの返り値
select public.qa_login_as('37370000-0000-4000-a000-000000000001');
select is(public.consume_scanner_handoff('37374000-0000-4000-a000-000000000005', '37372000-0000-4000-a000-000000000001'),
  'expired', 'H-17: 期限切れは expired');
select is(public.consume_scanner_handoff('37374000-0000-4000-a000-000000000101', '37372000-0000-4000-a000-000000000001'),
  'other_account', 'H-18: 他人の行は other_account');
select is(public.consume_scanner_handoff('37374000-0000-4000-a000-0000000009ff', '37372000-0000-4000-a000-000000000001'),
  'not_found', 'H-19: 行が無ければ not_found');
select is(public.consume_scanner_handoff('37374000-0000-4000-a000-000000000009', '37372000-0000-4000-a000-000000000001'),
  'expired', 'H-19b: expires_at = now() ちょうどは expired (claim は expires_at > now() のときだけ)');
select public.qa_logout();
select ok(
  (select consumed_at is null from public.scanner_handoffs where id = '37374000-0000-4000-a000-000000000005')
  and (select consumed_at is null from public.scanner_handoffs where id = '37374000-0000-4000-a000-000000000101')
  and (select consumed_at is null from public.scanner_handoffs where id = '37374000-0000-4000-a000-000000000009'),
  'H-20: expired (境界を含む) / other_account のときは claim されない');

-- 管理者でなくなったら consume できない (認可は呼び出し時点の is_team_admin)
update public.team_memberships set is_active = false, left_at = '2026-12-01'
  where team_id = '37371000-0000-4000-a000-000000000001' and user_id = '37370000-0000-4000-a000-000000000001';
select public.qa_login_as('37370000-0000-4000-a000-000000000001');
select is(public.consume_scanner_handoff('37374000-0000-4000-a000-000000000004', '37372000-0000-4000-a000-000000000003'),
  'forbidden', 'H-21: 退会した管理者はチーム練習で consume できない');
select public.qa_logout();
update public.team_memberships set is_active = true, left_at = null
  where team_id = '37371000-0000-4000-a000-000000000001' and user_id = '37370000-0000-4000-a000-000000000001';

-- consume 後は自分でも SELECT できない
select public.qa_login_as('37370000-0000-4000-a000-000000000001');
select is_empty(
  $$ select 1 from public.scanner_handoffs where id = '37374000-0000-4000-a000-000000000002' $$,
  'H-22: consume 済みの行は自分でも SELECT できない');
select is(public.get_scanner_handoff_status('37374000-0000-4000-a000-000000000002'), 'consumed',
  'H-23: consume 済みの状態は consumed');

-- consumed_practice_id は練習の削除で NULL になる (ON DELETE SET NULL)
select public.qa_login_as('37370000-0000-4000-a000-000000000001');
select is(public.consume_scanner_handoff('37374000-0000-4000-a000-000000000008', '37372000-0000-4000-a000-000000000006'),
  'ok', 'H-24 (前提): 練習 06 で consume');
select public.qa_logout();
delete from public.practices where id = '37372000-0000-4000-a000-000000000006';
select ok(
  (select consumed_at is not null and consumed_practice_id is null
     from public.scanner_handoffs where id = '37374000-0000-4000-a000-000000000008'),
  'H-25: 練習を消すと consumed_practice_id は NULL (consumed_at は残る)');

-- ユーザー削除で受け渡しも消える (ON DELETE CASCADE)
select public.qa_login_as('37370000-0000-4000-a000-000000000006');
insert into public.scanner_handoffs (id, menu, swimmers)
  values ('37374000-0000-4000-a000-000000000601', public.qa_sh_menu(), '[]');
select public.qa_logout();
delete from public.users where id = '37370000-0000-4000-a000-000000000006';
select is_empty(
  $$ select 1 from public.scanner_handoffs where id = '37374000-0000-4000-a000-000000000601' $$,
  'H-26: ユーザーを消すと受け渡しも消える (CASCADE)');

-- =============================================================================
-- I. 定期削除 cleanup-scanner-handoffs (§1.9) — 成功条件 8
--    登録されたジョブの SQL そのものを実行して前後を比べる (式をテストに写さない)
-- =============================================================================
create function public.qa_sh_run_cleanup_job() returns void language plpgsql as $$
declare v_cmd text;
begin
  select command into v_cmd from cron.job where jobname = 'cleanup-scanner-handoffs';
  if v_cmd is null then
    raise exception 'cleanup-scanner-handoffs が cron.job に無い';
  end if;
  execute v_cmd;
end $$;

-- 期限切れの使用済み (H1 は consume 済み) を作る
update public.scanner_handoffs set expires_at = now() - interval '1 second'
  where id = '37374000-0000-4000-a000-000000000001';

select case when exists (select 1 from pg_extension where extname = 'pg_cron')
  then collect_tap(
    is((select count(*)::int from cron.job where jobname = 'cleanup-scanner-handoffs'), 1,
      'I-1: cleanup-scanner-handoffs が 1 件だけ登録されている'),
    is((select schedule from cron.job where jobname = 'cleanup-scanner-handoffs'), '17 * * * *',
      'I-2: スケジュールは毎時 17 分'),
    ok((select command from cron.job where jobname = 'cleanup-scanner-handoffs') ~* 'scanner_handoffs'
       and (select command from cron.job where jobname = 'cleanup-scanner-handoffs') !~* '(invoke_|net\.http|vault)',
      'I-3: ジョブは scanner_handoffs の SQL だけ (Edge Function・vault を呼ばない)')
  )
  else collect_tap(skip('pg_cron 無効環境のためジョブ登録の検証をスキップ', 3))
end;

-- cron は postgres で、JWT 無し (auth.uid() = NULL) で動く。保護者トリガで止まらないこと
select public.qa_logout();
select case when exists (select 1 from pg_extension where extname = 'pg_cron')
  then collect_tap(
    lives_ok($$ select public.qa_sh_run_cleanup_job() $$, 'I-4: ジョブの DELETE は保護者トリガで止まらない'),
    is_empty($$ select 1 from public.scanner_handoffs where id in (
               '37374000-0000-4000-a000-000000000005', '37374000-0000-4000-a000-000000004001') $$,
      'I-5: 期限切れの未使用の行は消える'),
    is_empty($$ select 1 from public.scanner_handoffs where id in (
               '37374000-0000-4000-a000-000000000009', '37374000-0000-4000-a000-000000004002') $$,
      'I-5b: expires_at = now() ちょうどの行も消える (expires_at <= now()。§7.2-2)'),
    is_empty($$ select 1 from public.scanner_handoffs where id in (
               '37374000-0000-4000-a000-000000000001', '37374000-0000-4000-a000-000000000006',
               '37374000-0000-4000-a000-000000000102') $$,
      'I-6: 期限切れの使用済みの行も消える'),
    is((select count(*)::int from public.scanner_handoffs where id in (
          '37374000-0000-4000-a000-000000000007', '37374000-0000-4000-a000-000000000101',
          '37374000-0000-4000-a000-000000000002', '37374000-0000-4000-a000-000000000501',
          '37374000-0000-4000-a000-000000000010')), 5,
      'I-7: 有効な行 (未使用・使用済みとも、期限内。now() + 1 マイクロ秒を含む) は残る')
  )
  else collect_tap(skip('pg_cron 無効環境のため定期削除の実行をスキップ', 5))
end;

-- =============================================================================
-- J. 週次レポート (§1.10) — 成功条件 9 (既存 pgTAP 20 の K-1〜K-3 と併せて)
-- =============================================================================
select ok(
  pg_get_functiondef('public.generate_weekly_usage_report(date)'::regprocedure) ~ '''scanner_handoffs''',
  'J-1: generate_weekly_usage_report に scanner_handoffs が載っている');
select ok(
  not ((public.generate_weekly_usage_report('2026-10-31'))->'uncategorized_tables' ? 'scanner_handoffs'),
  'J-2: scanner_handoffs は未分類テーブルに出ない');

select * from finish();
rollback;
