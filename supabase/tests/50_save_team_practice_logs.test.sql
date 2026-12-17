-- =============================================================================
-- pgTAP: 練習ログの代理入力の差分保存 RPC save_team_practice_logs (Sprint Contract fix5 D1、2026-12-17)
--
-- 契約 (fix5-checklist.md の「RPC の契約」と同じ):
--   public.save_team_practice_logs(p_practice_id uuid, p_logs jsonb, p_delete_log_ids uuid[] DEFAULT '{}') RETURNS jsonb
--   - p_logs の要素: { id (必須・クライアントが採番した uuid), user_id, style, swim_category, distance, rep_count,
--     set_count, circle (数 | null), note (文字列 | null), practice_times: [{set_number, rep_number, time}], tag_ids: [uuid] }
--   - id がこの練習の既存ログなら、そのログの列・タイム・タグだけを書き換える (id・video_path・video_thumbnail_path・
--     created_via・created_at・免除の行は変えない)。どこにも無い id なら、その id で新しく作る (再送で二重に作らない)
--   - 送られなかったログは触らない (暗黙の削除はしない)。削除は p_delete_log_ids に挙げたものだけ。
--     既に無い id の削除は何もしない (再送のため)
--   - 呼べるのはチーム練習のチームの現役の管理者だけ。個人練習は対象外
--   - 対象 (書き換え・作成・削除するログの持ち主) はそのチームの現役のメンバー (保護者を除く) だけ
--   - 別の練習のログ id・持ち主の違うログ id・タグの規則 (replace_practice_logs と同じ) に反するものが1つでもあれば全体を拒否
--   - 成功: {"success": true, "log_ids": [p_logs の順の id]}。失敗: 例外、または {"success": false, "error": ...}。
--     どちらでも DB は呼ぶ前のまま (途中まで書かない)
--   - 楽観ロックはしない (後勝ち)
--   - EXECUTE は authenticated・service_role だけ (PUBLIC・anon は剥奪)
--
-- 回帰テストのケース: TEAM-50 / OPS-11 / OPS-12 / OPS-13 / OPS-15 / OPS-17 / 境界条件 (認可・混入・ロールバック・再送・
--   Free の上限と免除・練習は残る)
-- 実行: bash supabase/tests/fixtures/run_pgtap.sh 50 (全フィクスチャは rollback で消える)
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;

select plan(73);

-- -----------------------------------------------------------------------------
-- ヘルパー
-- -----------------------------------------------------------------------------
create temp table qa50_snap (k text primary key, v text);

-- RPC を「ログインした利用者」として呼ぶ。例外は {"success":false,"raised":true} に変える。
-- RPC がまだ無い (undefined_function) ときは {"missing":true} を返し、拒否のテストが偽の緑にならないようにする
create function public.qa50_save(p_caller uuid, p_practice uuid, p_logs jsonb, p_deletes uuid[] default '{}', p_role text default 'authenticated')
returns jsonb language plpgsql as $$
declare
  v jsonb;
begin
  perform set_config('request.jwt.claims',
    case when p_caller is null then '' else json_build_object('sub', p_caller::text, 'role', p_role)::text end, true);
  perform set_config('role', p_role, true);
  begin
    v := public.save_team_practice_logs(p_practice, p_logs, p_deletes);
  exception
    when undefined_function then
      v := jsonb_build_object('success', false, 'missing', true, 'error', SQLERRM);
    when others then
      v := jsonb_build_object('success', false, 'raised', true, 'error', SQLERRM);
  end;
  perform set_config('request.jwt.claims', '', true);
  perform set_config('role', 'postgres', true);
  return coalesce(v, 'null'::jsonb);
end $$;

-- 成功した
create function public.qa50_ok(p jsonb) returns boolean language sql as $$
  select coalesce((p->>'success')::boolean, false)
$$;

-- 拒否された (RPC が存在して、成功しなかった)
create function public.qa50_rejected(p jsonb) returns boolean language sql as $$
  select not coalesce((p->>'missing')::boolean, false) and not coalesce((p->>'success')::boolean, false)
$$;

-- 1件のログの p_logs 要素
create function public.qa50_log(
  p_id uuid, p_user uuid, p_note text default null, p_circle numeric default null,
  p_times numeric[] default '{}', p_tags uuid[] default '{}', p_style text default 'Fr'
) returns jsonb language sql as $$
  select jsonb_build_object(
    'id', p_id, 'user_id', p_user, 'style', p_style, 'swim_category', 'Swim',
    'distance', 100, 'rep_count', greatest(coalesce(array_length(p_times, 1), 0), 4), 'set_count', 1,
    'circle', p_circle, 'note', p_note, 'tag_ids', to_jsonb(p_tags),
    'practice_times', coalesce((
      select jsonb_agg(jsonb_build_object('set_number', 1, 'rep_number', i, 'time', p_times[i]) order by i)
        from generate_subscripts(p_times, 1) i), '[]'::jsonb))
$$;

-- 1件のログの中身 (列・タグ・タイム・免除) を1つの文字列にする。無ければ 'MISSING'
create function public.qa50_sig(p_log uuid) returns text language sql as $$
  select coalesce((
    select concat_ws(' | ', pl.id, pl.user_id, pl.practice_id, pl.style, pl.swim_category, pl.distance, pl.rep_count, pl.set_count,
             coalesce(pl.circle::text, 'NULL'), coalesce(pl.note, 'NULL'),
             coalesce(pl.video_path, 'NULL'), coalesce(pl.video_thumbnail_path, 'NULL'), pl.created_via, pl.created_at,
             'tags=' || coalesce((select string_agg(plt.practice_tag_id::text, ',' order by plt.practice_tag_id::text)
                                    from public.practice_log_tags plt where plt.practice_log_id = pl.id), ''),
             'times=' || coalesce((select string_agg(pt.set_number || '-' || pt.rep_number || '=' || pt.time || '/' || pt.user_id, ','
                                                     order by pt.set_number, pt.rep_number)
                                     from public.practice_times pt where pt.practice_log_id = pl.id), ''),
             'exempt=' || coalesce((select e.allowed_count::text from public.practice_log_time_limit_exemptions e
                                     where e.practice_log_id = pl.id), 'NULL'))
      from public.practice_logs pl where pl.id = p_log), 'MISSING')
$$;

-- 直前の保存 (qa50_res の k) が成功していれば v、失敗していれば NULL。実装が無いうちに「変わらない」系が偽の緑にならないようにする
create temp table qa50_res (k text primary key, r jsonb);
create function public.qa50_after(p_key text, v text) returns text language sql as $$
  select case when coalesce((select public.qa50_ok(r) from qa50_res where k = p_key), false) then v end
$$;

-- 練習のログ全部
create function public.qa50_practice_sig(p_practice uuid) returns text language sql as $$
  select coalesce(string_agg(public.qa50_sig(pl.id), E'\n' order by pl.id::text), '')
    from public.practice_logs pl where pl.practice_id = p_practice
$$;

-- -----------------------------------------------------------------------------
-- フィクスチャ (5050....-...-0000000000NN)
--   01 チーム T の管理者 (Free)   02 A   03 B   04 E   05 H   06 G   (02〜06 は T の泳者)
--   07 F (T から除名済み)          08 N (T の非泳者)                 09 T の保護者アカウント
--   10 どのチームにも入っていない人  11 P (T の Premium の泳者)        12 チーム U の管理者
--   13 T の元管理者 (除名済み)      14 V (動画付きのログを持つ)        15 M (MCP で作られたログを持つ)
-- 練習: P1 T のチーム練習 (主な舞台)  P2 T の別のチーム練習  P3 01 の個人練習  P4 U のチーム練習
-- -----------------------------------------------------------------------------
insert into auth.users (id, email)
select ('50500000-0000-4000-a000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'qa-stpl-' || n || '@example.test'
from generate_series(1, 15) n;

insert into public.users (id, name)
select id, email from auth.users where email like 'qa-stpl-%@example.test'
on conflict (id) do nothing;

update public.user_subscriptions set plan = 'premium', status = 'active', premium_expires_at = null
where id = '50500000-0000-4000-a000-000000000011';

insert into public.teams (id, name, invite_code, created_by) values
  ('50501000-0000-4000-a000-000000000001', 'QA STPL T', 'QA-STPL-T', '50500000-0000-4000-a000-000000000001'),
  ('50501000-0000-4000-a000-000000000002', 'QA STPL U', 'QA-STPL-U', '50500000-0000-4000-a000-000000000012');

insert into public.team_memberships (team_id, user_id, role, status, is_active, joined_at, left_at, is_swimmer) values
  ('50501000-0000-4000-a000-000000000001', '50500000-0000-4000-a000-000000000001', 'admin', 'approved', true,  '2026-01-01', null, true),
  ('50501000-0000-4000-a000-000000000001', '50500000-0000-4000-a000-000000000002', 'user',  'approved', true,  '2026-01-01', null, true),
  ('50501000-0000-4000-a000-000000000001', '50500000-0000-4000-a000-000000000003', 'user',  'approved', true,  '2026-01-01', null, true),
  ('50501000-0000-4000-a000-000000000001', '50500000-0000-4000-a000-000000000004', 'user',  'approved', true,  '2026-01-01', null, true),
  ('50501000-0000-4000-a000-000000000001', '50500000-0000-4000-a000-000000000005', 'user',  'approved', true,  '2026-01-01', null, true),
  ('50501000-0000-4000-a000-000000000001', '50500000-0000-4000-a000-000000000006', 'user',  'approved', true,  '2026-01-01', null, true),
  ('50501000-0000-4000-a000-000000000001', '50500000-0000-4000-a000-000000000007', 'user',  'approved', false, '2026-01-01', '2026-12-01', true),
  ('50501000-0000-4000-a000-000000000001', '50500000-0000-4000-a000-000000000008', 'user',  'approved', true,  '2026-01-01', null, false),
  ('50501000-0000-4000-a000-000000000001', '50500000-0000-4000-a000-000000000011', 'user',  'approved', true,  '2026-01-01', null, true),
  ('50501000-0000-4000-a000-000000000001', '50500000-0000-4000-a000-000000000013', 'admin', 'approved', false, '2026-01-01', '2026-12-01', true),
  ('50501000-0000-4000-a000-000000000001', '50500000-0000-4000-a000-000000000014', 'user',  'approved', true,  '2026-01-01', null, true),
  ('50501000-0000-4000-a000-000000000001', '50500000-0000-4000-a000-000000000015', 'user',  'approved', true,  '2026-01-01', null, true),
  ('50501000-0000-4000-a000-000000000002', '50500000-0000-4000-a000-000000000012', 'admin', 'approved', true,  '2026-01-01', null, true);
-- 保護者アカウントは運用者 (auth.uid() なし) が作る
insert into public.team_memberships (team_id, user_id, role, status, is_active, joined_at, is_swimmer) values
  ('50501000-0000-4000-a000-000000000001', '50500000-0000-4000-a000-000000000009', 'guardian', 'approved', true, '2026-01-01', false);

insert into public.practices (id, user_id, team_id, date) values
  ('50502000-0000-4000-a000-000000000001', '50500000-0000-4000-a000-000000000001', '50501000-0000-4000-a000-000000000001', '2026-12-10'),
  ('50502000-0000-4000-a000-000000000002', '50500000-0000-4000-a000-000000000001', '50501000-0000-4000-a000-000000000001', '2026-12-11'),
  ('50502000-0000-4000-a000-000000000003', '50500000-0000-4000-a000-000000000001', null,                                   '2026-12-12'),
  ('50502000-0000-4000-a000-000000000004', '50500000-0000-4000-a000-000000000012', '50501000-0000-4000-a000-000000000002', '2026-12-13');

-- タグ: A・E・H・G のタグ / 誰からも見えない 10 のタグ
insert into public.practice_tags (id, user_id, name, color) values
  ('50504000-0000-4000-a000-000000000002', '50500000-0000-4000-a000-000000000002', 'Aタグ', '#222222'),
  ('50504000-0000-4000-a000-000000000004', '50500000-0000-4000-a000-000000000004', 'Eタグ', '#444444'),
  ('50504000-0000-4000-a000-000000000005', '50500000-0000-4000-a000-000000000005', 'Hタグ', '#555555'),
  ('50504000-0000-4000-a000-000000000006', '50500000-0000-4000-a000-000000000006', 'Gタグ', '#666666'),
  ('50504000-0000-4000-a000-000000000010', '50500000-0000-4000-a000-000000000010', '部外者タグ', '#101010');

-- P1 のログ (ログ id の末尾 = 持ち主の番号)。created_at は過去の固定値 (入れ直すと変わるので見分けられる)
--   A: メモ・タグあり・サークル 0      B: メモなし・サークル null       E・H: メモ・タグ違い (TEAM-50)
--   F: 除名済み    N: 非泳者    P: Premium の本人が19件入れたログ (免除 19)
--   V: 動画付き    M: MCP で作られた
insert into public.practice_logs (id, user_id, practice_id, style, swim_category, rep_count, set_count, distance, circle, note,
                                  video_path, video_thumbnail_path, created_via, created_at) values
  ('50503000-0000-4000-a000-000000000002', '50500000-0000-4000-a000-000000000002', '50502000-0000-4000-a000-000000000001', 'Fr', 'Swim', 4, 1, 100, 0,    'Aのメモ',     null, null, 'app', '2026-12-10 10:00+09'),
  ('50503000-0000-4000-a000-000000000003', '50500000-0000-4000-a000-000000000003', '50502000-0000-4000-a000-000000000001', 'Fr', 'Swim', 4, 1, 100, null, null,          null, null, 'app', '2026-12-10 10:00+09'),
  ('50503000-0000-4000-a000-000000000004', '50500000-0000-4000-a000-000000000004', '50502000-0000-4000-a000-000000000001', 'Fr', 'Swim', 4, 1, 100, 90,   'Eのメモ',     null, null, 'app', '2026-12-10 10:00+09'),
  ('50503000-0000-4000-a000-000000000005', '50500000-0000-4000-a000-000000000005', '50502000-0000-4000-a000-000000000001', 'Fr', 'Swim', 4, 1, 100, 90,   'Hの秘密メモ', null, null, 'app', '2026-12-10 10:00+09'),
  ('50503000-0000-4000-a000-000000000007', '50500000-0000-4000-a000-000000000007', '50502000-0000-4000-a000-000000000001', 'Fr', 'Swim', 4, 1, 100, 90,   'Fのメモ',     null, null, 'app', '2026-12-10 10:00+09'),
  ('50503000-0000-4000-a000-000000000008', '50500000-0000-4000-a000-000000000008', '50502000-0000-4000-a000-000000000001', 'Fr', 'Swim', 4, 1, 100, 90,   'Nのメモ',     null, null, 'app', '2026-12-10 10:00+09'),
  ('50503000-0000-4000-a000-000000000011', '50500000-0000-4000-a000-000000000011', '50502000-0000-4000-a000-000000000001', 'Fr', 'Swim', 19, 1, 50, 60,   'Pのメモ',     null, null, 'app', '2026-12-10 10:00+09'),
  ('50503000-0000-4000-a000-000000000014', '50500000-0000-4000-a000-000000000014', '50502000-0000-4000-a000-000000000001', 'Fr', 'Swim', 4, 1, 100, 90,   'Vのメモ',
     'videos/50500000-0000-4000-a000-000000000014/practice-logs/50503000-0000-4000-a000-000000000014.mp4',
     'thumbnails/50500000-0000-4000-a000-000000000014/practice-logs/50503000-0000-4000-a000-000000000014.jpg', 'app', '2026-12-10 10:00+09'),
  ('50503000-0000-4000-a000-000000000015', '50500000-0000-4000-a000-000000000015', '50502000-0000-4000-a000-000000000001', 'Fr', 'Swim', 4, 1, 100, 90,   'Mのメモ',     null, null, 'mcp', '2026-12-10 10:00+09'),
  -- P2 の B のログ (別の練習のログ id の混入に使う)
  ('50503000-0000-4000-a000-000000000021', '50500000-0000-4000-a000-000000000003', '50502000-0000-4000-a000-000000000002', 'Fr', 'Swim', 4, 1, 100, 90,   'P2のB',       null, null, 'app', '2026-12-11 10:00+09');

insert into public.practice_log_tags (practice_log_id, practice_tag_id) values
  ('50503000-0000-4000-a000-000000000002', '50504000-0000-4000-a000-000000000002'),
  ('50503000-0000-4000-a000-000000000004', '50504000-0000-4000-a000-000000000004'),
  ('50503000-0000-4000-a000-000000000005', '50504000-0000-4000-a000-000000000005');

insert into public.practice_times (practice_log_id, user_id, set_number, rep_number, time) values
  ('50503000-0000-4000-a000-000000000002', '50500000-0000-4000-a000-000000000002', 1, 1, 60.50),
  ('50503000-0000-4000-a000-000000000002', '50500000-0000-4000-a000-000000000002', 1, 2, 61.00),
  ('50503000-0000-4000-a000-000000000003', '50500000-0000-4000-a000-000000000003', 1, 1, 70.00),
  ('50503000-0000-4000-a000-000000000004', '50500000-0000-4000-a000-000000000004', 1, 1, 75.00),
  ('50503000-0000-4000-a000-000000000005', '50500000-0000-4000-a000-000000000005', 1, 1, 76.00),
  ('50503000-0000-4000-a000-000000000007', '50500000-0000-4000-a000-000000000007', 1, 1, 77.00),
  ('50503000-0000-4000-a000-000000000021', '50500000-0000-4000-a000-000000000003', 1, 1, 79.00);
-- P (Premium) の19件と、その免除
insert into public.practice_times (practice_log_id, user_id, set_number, rep_number, time)
select '50503000-0000-4000-a000-000000000011', '50500000-0000-4000-a000-000000000011', 1, n, 30 + n from generate_series(1, 19) n;
insert into public.practice_log_time_limit_exemptions (practice_log_id, allowed_count)
values ('50503000-0000-4000-a000-000000000011', 19);

-- 書き込みの起きない呼び出しの比較元
insert into qa50_snap values
  ('p1', public.qa50_practice_sig('50502000-0000-4000-a000-000000000001')),
  ('p2', public.qa50_practice_sig('50502000-0000-4000-a000-000000000002'));

-- 何度も使う payload: B のタイムだけを 69.00 に直したもの
create function public.qa50_b_edit() returns jsonb language sql as $$
  select jsonb_build_array(public.qa50_log('50503000-0000-4000-a000-000000000003', '50500000-0000-4000-a000-000000000003',
                                           null, null, array[69.00]))
$$;

-- =============================================================================
-- 0. 関数と権限
-- =============================================================================
select has_function('public', 'save_team_practice_logs', array['uuid', 'jsonb', 'uuid[]'],
  '0-1: save_team_practice_logs(uuid, jsonb, uuid[]) がある');
select ok(case when to_regprocedure('public.save_team_practice_logs(uuid, jsonb, uuid[])') is null then false
              else not has_function_privilege('anon', to_regprocedure('public.save_team_practice_logs(uuid, jsonb, uuid[])'), 'execute') end,
  '0-2: anon は save_team_practice_logs を実行できない');
select ok(case when to_regprocedure('public.save_team_practice_logs(uuid, jsonb, uuid[])') is null then false
              else has_function_privilege('authenticated', to_regprocedure('public.save_team_practice_logs(uuid, jsonb, uuid[])'), 'execute') end,
  '0-3: authenticated は save_team_practice_logs を実行できる');
select ok(to_regprocedure('public.save_team_practice_logs(uuid, jsonb, uuid[])') is not null and not exists (
    select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
     where p.oid = to_regprocedure('public.save_team_practice_logs(uuid, jsonb, uuid[])') and a.grantee = 0 and a.privilege_type = 'EXECUTE'),
  '0-4: PUBLIC に EXECUTE が残っていない');
select ok(coalesce((select p.prosecdef from pg_proc p where p.oid = to_regprocedure('public.save_team_practice_logs(uuid, jsonb, uuid[])')), false),
  '0-5: SECURITY DEFINER で定義されている');
select has_function('public', 'replace_practice_logs', array['uuid', 'jsonb'],
  '0-6: 旧 replace_practice_logs は残っている (旧クライアント・scanner の経路のため)');

-- =============================================================================
-- 1. 認可: 拒否され、何も書かれない
-- =============================================================================
select ok(public.qa50_rejected(public.qa50_save('50500000-0000-4000-a000-000000000002', '50502000-0000-4000-a000-000000000001', public.qa50_b_edit()))
          and public.qa50_practice_sig('50502000-0000-4000-a000-000000000001') = (select v from qa50_snap where k = 'p1'),
  '1-1: 一般メンバー (A) は呼べず、何も書かれない');
select ok(public.qa50_rejected(public.qa50_save('50500000-0000-4000-a000-000000000013', '50502000-0000-4000-a000-000000000001', public.qa50_b_edit()))
          and public.qa50_practice_sig('50502000-0000-4000-a000-000000000001') = (select v from qa50_snap where k = 'p1'),
  '1-2: 除名された元管理者は呼べず、何も書かれない');
select ok(public.qa50_rejected(public.qa50_save('50500000-0000-4000-a000-000000000012', '50502000-0000-4000-a000-000000000001', public.qa50_b_edit()))
          and public.qa50_practice_sig('50502000-0000-4000-a000-000000000001') = (select v from qa50_snap where k = 'p1'),
  '1-3: 別のチーム (U) の管理者は呼べず、何も書かれない');
select ok(public.qa50_rejected(public.qa50_save('50500000-0000-4000-a000-000000000010', '50502000-0000-4000-a000-000000000001', public.qa50_b_edit()))
          and public.qa50_practice_sig('50502000-0000-4000-a000-000000000001') = (select v from qa50_snap where k = 'p1'),
  '1-4: チームに入っていない人は呼べず、何も書かれない');
select ok(public.qa50_rejected(public.qa50_save(null, '50502000-0000-4000-a000-000000000001', public.qa50_b_edit()))
          and public.qa50_practice_sig('50502000-0000-4000-a000-000000000001') = (select v from qa50_snap where k = 'p1'),
  '1-5: 未ログイン (auth.uid() なし) は呼べず、何も書かれない');
select ok(public.qa50_rejected(public.qa50_save(null, '50502000-0000-4000-a000-000000000001', public.qa50_b_edit(), '{}', 'anon'))
          and public.qa50_practice_sig('50502000-0000-4000-a000-000000000001') = (select v from qa50_snap where k = 'p1'),
  '1-6: anon ロールでは呼べず、何も書かれない');
select ok(public.qa50_rejected(public.qa50_save('50500000-0000-4000-a000-000000000001', '50502000-0000-4000-a000-000000000003',
            jsonb_build_array(public.qa50_log('50503000-0000-4000-a000-000000000031', '50500000-0000-4000-a000-000000000001', '個人', null, array[50.00]))))
          and not exists (select 1 from public.practice_logs where practice_id = '50502000-0000-4000-a000-000000000003'),
  '1-7: 個人練習には使えない (所有者でも拒否され、ログは作られない)');
select ok(public.qa50_rejected(public.qa50_save('50500000-0000-4000-a000-000000000001', '5050ffff-0000-4000-a000-000000000001', public.qa50_b_edit()))
          and public.qa50_practice_sig('50502000-0000-4000-a000-000000000001') = (select v from qa50_snap where k = 'p1'),
  '1-8: 存在しない練習 id は拒否される');

-- =============================================================================
-- 2. 混入の拒否 (管理者 01 が呼ぶ): 全体が拒否され、何も書かれない
-- =============================================================================
select ok(public.qa50_rejected(public.qa50_save('50500000-0000-4000-a000-000000000001', '50502000-0000-4000-a000-000000000001',
            public.qa50_b_edit() || jsonb_build_array(public.qa50_log('50503000-0000-4000-a000-000000000021', '50500000-0000-4000-a000-000000000003', '乗っ取り', null, array[1.00]))))
          and public.qa50_practice_sig('50502000-0000-4000-a000-000000000001') = (select v from qa50_snap where k = 'p1')
          and public.qa50_practice_sig('50502000-0000-4000-a000-000000000002') = (select v from qa50_snap where k = 'p2'),
  '2-1: 別の練習 (P2) のログ id を p_logs に混ぜると拒否され、P1・P2 とも変わらない');
select ok(public.qa50_rejected(public.qa50_save('50500000-0000-4000-a000-000000000001', '50502000-0000-4000-a000-000000000001',
            jsonb_build_array(public.qa50_log('50503000-0000-4000-a000-000000000003', '50500000-0000-4000-a000-000000000004', null, null, array[69.00]))))
          and public.qa50_practice_sig('50502000-0000-4000-a000-000000000001') = (select v from qa50_snap where k = 'p1'),
  '2-2: 既存ログ (B) の id に別の user_id (E) を付けると拒否される (持ち主の付け替えはできない)');
select ok(public.qa50_rejected(public.qa50_save('50500000-0000-4000-a000-000000000001', '50502000-0000-4000-a000-000000000001',
            public.qa50_b_edit(), array['50503000-0000-4000-a000-000000000021']::uuid[]))
          and public.qa50_practice_sig('50502000-0000-4000-a000-000000000001') = (select v from qa50_snap where k = 'p1')
          and public.qa50_practice_sig('50502000-0000-4000-a000-000000000002') = (select v from qa50_snap where k = 'p2'),
  '2-3: 別の練習 (P2) のログ id を削除に混ぜると拒否され、どちらの練習も変わらない');
select ok(public.qa50_rejected(public.qa50_save('50500000-0000-4000-a000-000000000001', '50502000-0000-4000-a000-000000000001',
            public.qa50_b_edit() || jsonb_build_array(public.qa50_log('50503000-0000-4000-a000-000000000041', '50500000-0000-4000-a000-000000000009', null, null, array[50.00]))))
          and public.qa50_practice_sig('50502000-0000-4000-a000-000000000001') = (select v from qa50_snap where k = 'p1'),
  '2-4: 保護者アカウントのログを混ぜると拒否される');
select ok(public.qa50_rejected(public.qa50_save('50500000-0000-4000-a000-000000000001', '50502000-0000-4000-a000-000000000001',
            public.qa50_b_edit() || jsonb_build_array(public.qa50_log('50503000-0000-4000-a000-000000000042', '50500000-0000-4000-a000-000000000007', null, null, array[50.00]))))
          and public.qa50_practice_sig('50502000-0000-4000-a000-000000000001') = (select v from qa50_snap where k = 'p1'),
  '2-5: 除名された人 (F) の新しいログを混ぜると拒否される');
select ok(public.qa50_rejected(public.qa50_save('50500000-0000-4000-a000-000000000001', '50502000-0000-4000-a000-000000000001',
            public.qa50_b_edit() || jsonb_build_array(public.qa50_log('50503000-0000-4000-a000-000000000007', '50500000-0000-4000-a000-000000000007', '書き換え', 90, array[77.00]))))
          and public.qa50_practice_sig('50502000-0000-4000-a000-000000000001') = (select v from qa50_snap where k = 'p1'),
  '2-6: 除名された人 (F) の既存ログの書き換えを混ぜると拒否される');
select ok(public.qa50_rejected(public.qa50_save('50500000-0000-4000-a000-000000000001', '50502000-0000-4000-a000-000000000001',
            public.qa50_b_edit(), array['50503000-0000-4000-a000-000000000007']::uuid[]))
          and public.qa50_practice_sig('50502000-0000-4000-a000-000000000001') = (select v from qa50_snap where k = 'p1'),
  '2-7: 除名された人 (F) のログの削除を混ぜると拒否される (除名者のログを消す手段は作らない)');
select ok(public.qa50_rejected(public.qa50_save('50500000-0000-4000-a000-000000000001', '50502000-0000-4000-a000-000000000001',
            public.qa50_b_edit() || jsonb_build_array(public.qa50_log('50503000-0000-4000-a000-000000000043', '50500000-0000-4000-a000-000000000010', null, null, array[50.00]))))
          and public.qa50_practice_sig('50502000-0000-4000-a000-000000000001') = (select v from qa50_snap where k = 'p1'),
  '2-8: チームに入っていない人のログを混ぜると拒否される');
select ok(public.qa50_rejected(public.qa50_save('50500000-0000-4000-a000-000000000001', '50502000-0000-4000-a000-000000000001',
            jsonb_build_array(public.qa50_log('50503000-0000-4000-a000-000000000003', '50500000-0000-4000-a000-000000000003', null, null, array[69.00],
                                              array['50504000-0000-4000-a000-000000000010']::uuid[]))))
          and public.qa50_practice_sig('50502000-0000-4000-a000-000000000001') = (select v from qa50_snap where k = 'p1'),
  '2-9: 見えないタグ (部外者のタグ) を付けると拒否される');
select ok(public.qa50_rejected(public.qa50_save('50500000-0000-4000-a000-000000000001', '50502000-0000-4000-a000-000000000001',
            public.qa50_b_edit() || public.qa50_b_edit()))
          and public.qa50_practice_sig('50502000-0000-4000-a000-000000000001') = (select v from qa50_snap where k = 'p1'),
  '2-10: 同じ id を p_logs に2回入れると拒否される');
select ok(public.qa50_rejected(public.qa50_save('50500000-0000-4000-a000-000000000001', '50502000-0000-4000-a000-000000000001',
            public.qa50_b_edit(), array['50503000-0000-4000-a000-000000000003']::uuid[]))
          and public.qa50_practice_sig('50502000-0000-4000-a000-000000000001') = (select v from qa50_snap where k = 'p1'),
  '2-11: 同じ id を書き換えと削除の両方に入れると拒否される');
select ok(public.qa50_rejected(public.qa50_save('50500000-0000-4000-a000-000000000001', '50502000-0000-4000-a000-000000000001',
            jsonb_build_array(public.qa50_log('50503000-0000-4000-a000-000000000021', '50500000-0000-4000-a000-000000000006', 'G の新規のつもり', null, array[50.00]))))
          and public.qa50_practice_sig('50502000-0000-4000-a000-000000000002') = (select v from qa50_snap where k = 'p2'),
  '2-12: 新しいログの id が別の練習の既存ログ id と同じなら拒否される (P2 のログは変わらない)');

-- =============================================================================
-- 3. ロールバック: 前半が正しくても、途中で失敗したら全体が書かれない
-- =============================================================================
select ok(public.qa50_rejected(public.qa50_save('50500000-0000-4000-a000-000000000001', '50502000-0000-4000-a000-000000000001',
            public.qa50_b_edit() || jsonb_build_array(
              jsonb_set(public.qa50_log('50503000-0000-4000-a000-000000000044', '50500000-0000-4000-a000-000000000006', null, null, array[50.00]),
                        '{practice_times,0,time}', '"abc"'::jsonb))))
          and public.qa50_practice_sig('50502000-0000-4000-a000-000000000001') = (select v from qa50_snap where k = 'p1'),
  '3-1: 2件目のタイムが数値でないと失敗し、1件目 (B) の書き換えも残らない');
select ok(public.qa50_rejected(public.qa50_save('50500000-0000-4000-a000-000000000001', '50502000-0000-4000-a000-000000000001',
            public.qa50_b_edit() || jsonb_build_array(public.qa50_log('50503000-0000-4000-a000-000000000045', '50500000-0000-4000-a000-000000000006', null, null,
                                                                      (select array_agg(40 + n::numeric) from generate_series(1, 19) n)))))
          and public.qa50_practice_sig('50502000-0000-4000-a000-000000000001') = (select v from qa50_snap where k = 'p1'),
  '3-2: Free の管理者が新しいログに19件入れると上限で失敗し、1件目 (B) の書き換えも残らない');
select ok(public.qa50_save('50500000-0000-4000-a000-000000000001', '50502000-0000-4000-a000-000000000001',
            public.qa50_b_edit() || jsonb_build_array(public.qa50_log('50503000-0000-4000-a000-000000000045', '50500000-0000-4000-a000-000000000006', null, null,
                                                                      (select array_agg(40 + n::numeric) from generate_series(1, 19) n))))::text
          like '%PREMIUM_REQUIRED%',
  '3-3: 上限で失敗したときは PREMIUM_REQUIRED が分かる形で返る (画面が上限の案内を出せる)');

-- =============================================================================
-- 4. 差分保存 (TEAM-50 / OPS-11 / OPS-12 / OPS-13): B を直し、G を足す。送らなかったログは何も変わらない
-- =============================================================================
insert into qa50_snap
select 'log-' || pl.id, public.qa50_sig(pl.id) from public.practice_logs pl
 where pl.practice_id = '50502000-0000-4000-a000-000000000001';

insert into qa50_res
select 'r4', public.qa50_save('50500000-0000-4000-a000-000000000001', '50502000-0000-4000-a000-000000000001',
  public.qa50_b_edit() || jsonb_build_array(
    public.qa50_log('50503000-0000-4000-a000-000000000061', '50500000-0000-4000-a000-000000000006', 'Eのメモ', 90, array[80.00],
                    array['50504000-0000-4000-a000-000000000004']::uuid[])));

select ok(public.qa50_ok((select r from qa50_res where k = 'r4')), '4-1: 管理者の差分保存が成功する');
select is((select r->'log_ids' from qa50_res where k = 'r4'),
  '["50503000-0000-4000-a000-000000000003", "50503000-0000-4000-a000-000000000061"]'::jsonb,
  '4-2: 戻り値の log_ids は p_logs の順の id (既存ログは同じ id、新しいログはクライアントが決めた id)');
select is((select string_agg(pt.time::text, ',' order by pt.rep_number) from public.practice_times pt
            where pt.practice_log_id = '50503000-0000-4000-a000-000000000003'), '69.00',
  '4-3: B のタイムは送った内容 (69.00 の1件) に入れ替わる');
select is(public.qa50_after('r4', (select count(*)::text from public.practice_logs where user_id = '50500000-0000-4000-a000-000000000003'
             and practice_id = '50502000-0000-4000-a000-000000000001')), '1',
  '4-4: B のログは同じ id のまま1件 (入れ直しで増えない)');
select is(public.qa50_after('r4', (select coalesce(circle::text, 'NULL') from public.practice_logs where id = '50503000-0000-4000-a000-000000000003')), 'NULL',
  '4-5: B のサークルは送った null のまま (90 にならない。OPS-12)');
select ok((select user_id = '50500000-0000-4000-a000-000000000006' and note = 'Eのメモ' and circle = 90 and created_via = 'app'
             from public.practice_logs where id = '50503000-0000-4000-a000-000000000061'),
  '4-6: G のログは指定した id で、G のメニューの値 (メモ・サークル) で作られる (TEAM-50)');
select is((select string_agg(practice_tag_id::text, ',') from public.practice_log_tags where practice_log_id = '50503000-0000-4000-a000-000000000061'),
  '50504000-0000-4000-a000-000000000004', '4-7: G のログにはメニューのタグ (Eタグ) が付く');
select is((select string_agg(pt.time || '/' || pt.user_id, ',') from public.practice_times pt where pt.practice_log_id = '50503000-0000-4000-a000-000000000061'),
  '80.00/50500000-0000-4000-a000-000000000006', '4-8: G のタイムは G 名義で入る');
select is(public.qa50_after('r4', public.qa50_sig('50503000-0000-4000-a000-000000000004')), (select v from qa50_snap where k = 'log-50503000-0000-4000-a000-000000000004'),
  '4-9: E のログ (メモ・タグ・タイム・id) は変わらない (TEAM-50)');
select is(public.qa50_after('r4', public.qa50_sig('50503000-0000-4000-a000-000000000005')), (select v from qa50_snap where k = 'log-50503000-0000-4000-a000-000000000005'),
  '4-10: H のログ (秘密のメモ・タグ・タイム・id) は変わらない (TEAM-50)');
select is(public.qa50_after('r4', public.qa50_sig('50503000-0000-4000-a000-000000000002')), (select v from qa50_snap where k = 'log-50503000-0000-4000-a000-000000000002'),
  '4-11: A のログ (メモ・タグ・タイム・サークル 0・id) は変わらない (OPS-11・OPS-12)');
select is(public.qa50_after('r4', public.qa50_sig('50503000-0000-4000-a000-000000000014')), (select v from qa50_snap where k = 'log-50503000-0000-4000-a000-000000000014'),
  '4-12: 動画付きのログ (V) は video_path・サムネイル・id とも変わらない (OPS-13)');
select is(public.qa50_after('r4', public.qa50_sig('50503000-0000-4000-a000-000000000015')), (select v from qa50_snap where k = 'log-50503000-0000-4000-a000-000000000015'),
  '4-13: MCP で作られたログ (M) は created_via=mcp・id とも変わらない (OPS-13)');
select is(public.qa50_after('r4', public.qa50_sig('50503000-0000-4000-a000-000000000007') || public.qa50_sig('50503000-0000-4000-a000-000000000008')),
  (select v from qa50_snap where k = 'log-50503000-0000-4000-a000-000000000007') || (select v from qa50_snap where k = 'log-50503000-0000-4000-a000-000000000008'),
  '4-14: 除名者 F・非泳者 N のログは変わらない (OPS-43・OPS-47)');
select is(public.qa50_after('r4', public.qa50_sig('50503000-0000-4000-a000-000000000011')), (select v from qa50_snap where k = 'log-50503000-0000-4000-a000-000000000011'),
  '4-15: Free の管理者の保存でも、送らなかった Premium の本人の19件のログは変わらず、上限エラーにもならない');
select is((select count(*)::int from public.practice_logs where practice_id = '50502000-0000-4000-a000-000000000001'), 10,
  '4-16: P1 のログは 9 件 + G の 1 件 = 10 件 (暗黙の削除はしない)');
select is(public.qa50_after('r4', public.qa50_practice_sig('50502000-0000-4000-a000-000000000002')), (select v from qa50_snap where k = 'p2'),
  '4-17: 別の練習 (P2) は変わらない');

-- =============================================================================
-- 5. 送ったログでも、id・動画・作成経路・作成日時・免除は保たれる
-- =============================================================================
select ok(public.qa50_ok(public.qa50_save('50500000-0000-4000-a000-000000000001', '50502000-0000-4000-a000-000000000001',
            jsonb_build_array(
              public.qa50_log('50503000-0000-4000-a000-000000000014', '50500000-0000-4000-a000-000000000014', 'Vのメモ (管理者が直した)', 90, array[]::numeric[]),
              public.qa50_log('50503000-0000-4000-a000-000000000015', '50500000-0000-4000-a000-000000000015', 'Mのメモ (管理者が直した)', 90, array[]::numeric[])))),
  '5-1: 動画付きのログと MCP のログのメモを管理者が直して保存できる');
select ok((select note = 'Vのメモ (管理者が直した)'
               and video_path = 'videos/50500000-0000-4000-a000-000000000014/practice-logs/50503000-0000-4000-a000-000000000014.mp4'
               and video_thumbnail_path = 'thumbnails/50500000-0000-4000-a000-000000000014/practice-logs/50503000-0000-4000-a000-000000000014.jpg'
               and created_at = '2026-12-10 10:00+09'
             from public.practice_logs where id = '50503000-0000-4000-a000-000000000014'),
  '5-2: 直した動画付きのログも、同じ id のまま video_path・サムネイル・created_at が残る (OPS-13)');
select ok((select note = 'Mのメモ (管理者が直した)' and created_via = 'mcp' and created_at = '2026-12-10 10:00+09'
             from public.practice_logs where id = '50503000-0000-4000-a000-000000000015'),
  '5-3: 直した MCP のログも created_via=mcp・created_at が残る (OPS-13)');
insert into qa50_res select 'r54', public.qa50_save('50500000-0000-4000-a000-000000000001', '50502000-0000-4000-a000-000000000001',
            jsonb_build_array(jsonb_set(jsonb_set(
              public.qa50_log('50503000-0000-4000-a000-000000000011', '50500000-0000-4000-a000-000000000011', 'Pのメモ (管理者が直した)', 60,
                              (select array_agg(30 + n::numeric) from generate_series(1, 19) n)),
              '{distance}', '50'), '{rep_count}', '19')));
select ok(public.qa50_ok((select r from qa50_res where k = 'r54')),
  '5-4: Free の管理者が、Premium の本人の19件のログを19件のまま直して保存できる (免除が id ごと残る)');
select is(public.qa50_after('r54', (select allowed_count::text from public.practice_log_time_limit_exemptions where practice_log_id = '50503000-0000-4000-a000-000000000011')), '19',
  '5-5: P のログの免除 (19) は残る');

-- =============================================================================
-- 6. 後勝ち (OPS-17): 管理者が触っていない人の分は書き換えない。触った人の分は管理者の内容になる
-- =============================================================================
-- 管理者が画面を開いた後に、A が自分の 1 本目を 63.00 に直す
update public.practice_times set time = 63.00
 where practice_log_id = '50503000-0000-4000-a000-000000000002' and set_number = 1 and rep_number = 1;
insert into qa50_res select 'r61', public.qa50_save('50500000-0000-4000-a000-000000000001', '50502000-0000-4000-a000-000000000001',
            jsonb_build_array(public.qa50_log('50503000-0000-4000-a000-000000000003', '50500000-0000-4000-a000-000000000003', null, null, array[68.00])));
select ok(public.qa50_ok((select r from qa50_res where k = 'r61'))
          and (select time from public.practice_times where practice_log_id = '50503000-0000-4000-a000-000000000003') = 68.00,
  '6-1: 管理者が B だけ直して保存できる');
select is(public.qa50_after('r61', (select time::text from public.practice_times where practice_log_id = '50503000-0000-4000-a000-000000000002' and rep_number = 1)), '63.00',
  '6-2: A が直した 63.00 はそのまま (管理者は A を送っていない)');
insert into qa50_res select 'r63', public.qa50_save('50500000-0000-4000-a000-000000000001', '50502000-0000-4000-a000-000000000001',
            jsonb_build_array(public.qa50_log('50503000-0000-4000-a000-000000000002', '50500000-0000-4000-a000-000000000002', 'Aのメモ', 0, array[65.00, 61.00],
                                              array['50504000-0000-4000-a000-000000000002']::uuid[])));
select ok(public.qa50_ok((select r from qa50_res where k = 'r63')),
  '6-3: 管理者が A の行も直していたら、確認なしで保存できる (楽観ロックなし)');
select is((select string_agg(time::text, ',' order by rep_number) from public.practice_times where practice_log_id = '50503000-0000-4000-a000-000000000002'),
  '65.00,61.00', '6-4: A のタイムは後から保存した管理者の内容になる (後勝ち)');
select is(public.qa50_after('r63', (select circle::text from public.practice_logs where id = '50503000-0000-4000-a000-000000000002')), '0.00',
  '6-5: 送ったサークル 0 は 0 のまま保存される (null や 90 にしない)');

-- =============================================================================
-- 7. 再送で二重に作らない
-- =============================================================================
select ok(public.qa50_ok(public.qa50_save('50500000-0000-4000-a000-000000000001', '50502000-0000-4000-a000-000000000001',
            jsonb_build_array(public.qa50_log('50503000-0000-4000-a000-000000000062', '50500000-0000-4000-a000-000000000005', 'H の2本目', null, array[55.00]))))
          and public.qa50_ok(public.qa50_save('50500000-0000-4000-a000-000000000001', '50502000-0000-4000-a000-000000000001',
            jsonb_build_array(public.qa50_log('50503000-0000-4000-a000-000000000062', '50500000-0000-4000-a000-000000000005', 'H の2本目', null, array[55.00])))),
  '7-1: 同じ新しいログを2回送っても (応答が失われた再送)、どちらも成功する');
select is((select count(*)::int from public.practice_logs where user_id = '50500000-0000-4000-a000-000000000005'
             and practice_id = '50502000-0000-4000-a000-000000000001'), 2,
  '7-2: H のログは元の1件 + 新しい1件 = 2件 (再送で3件にならない。同じ人の同じメニュー2件 (#n) も持てる)');
select is((select count(*)::int from public.practice_times where practice_log_id = '50503000-0000-4000-a000-000000000062'), 1,
  '7-3: 再送してもタイムは重ならない (1件)');
select ok(public.qa50_ok(public.qa50_save('50500000-0000-4000-a000-000000000001', '50502000-0000-4000-a000-000000000001',
            '[]'::jsonb, array['5050ffff-0000-4000-a000-000000000099']::uuid[])),
  '7-4: 既に無い id の削除は何もせず成功する (削除の再送)');
select ok(public.qa50_ok(public.qa50_save('50500000-0000-4000-a000-000000000001', '50502000-0000-4000-a000-000000000001', '[]'::jsonb)),
  '7-5: 何も送らない呼び出しは何もせず成功する');

-- =============================================================================
-- 8. 明示した削除 (OPS-15): 挙げたログだけが消え、練習そのものは残る
-- =============================================================================
delete from qa50_snap where k like 'log-%';
insert into qa50_snap
select 'log-' || pl.id, public.qa50_sig(pl.id) from public.practice_logs pl
 where pl.practice_id = '50502000-0000-4000-a000-000000000001';

select ok(public.qa50_ok(public.qa50_save('50500000-0000-4000-a000-000000000001', '50502000-0000-4000-a000-000000000001',
            '[]'::jsonb, array['50503000-0000-4000-a000-000000000004']::uuid[])),
  '8-1: 対象から外した E のログの削除だけを送って成功する');
select ok(not exists (select 1 from public.practice_logs where id = '50503000-0000-4000-a000-000000000004')
          and not exists (select 1 from public.practice_times where practice_log_id = '50503000-0000-4000-a000-000000000004'),
  '8-2: E のログとそのタイムが消える');
select is((select string_agg(public.qa50_sig(pl.id), E'\n' order by pl.id::text) from public.practice_logs pl
            where pl.practice_id = '50502000-0000-4000-a000-000000000001'),
  (select string_agg(v, E'\n' order by k) from qa50_snap where k like 'log-%' and k <> 'log-50503000-0000-4000-a000-000000000004'),
  '8-3: E 以外のログ (B・H・G などのメモ・タグ・タイム) は何も変わらない');
insert into qa50_res select 'r84', public.qa50_save('50500000-0000-4000-a000-000000000001', '50502000-0000-4000-a000-000000000001',
            '[]'::jsonb,
            (select array_agg(pl.id) from public.practice_logs pl
              where pl.practice_id = '50502000-0000-4000-a000-000000000001'
                and pl.user_id not in ('50500000-0000-4000-a000-000000000007')));
select ok(public.qa50_ok((select r from qa50_res where k = 'r84')),
  '8-4: 編集できる人のログを全部削除して保存できる');
select ok(public.qa50_ok((select r from qa50_res where k = 'r84')) and exists (select 1 from public.practices where id = '50502000-0000-4000-a000-000000000001'),
  '8-5: ログを全部消しても、チーム練習そのものは残る');
select is((select string_agg(user_id::text, ',') from public.practice_logs where practice_id = '50502000-0000-4000-a000-000000000001'),
  '50500000-0000-4000-a000-000000000007', '8-6: 除名者 F のログだけが残る (削除に挙げていないので触らない)');
select is(public.qa50_after('r84', public.qa50_practice_sig('50502000-0000-4000-a000-000000000002')), (select v from qa50_snap where k = 'p2'),
  '8-7: 最後まで、別の練習 (P2) は変わらない');

-- =============================================================================
-- 9. 免除の行が無いまま 19 件以上を持つログ (auth.uid() の無い経路で入ったもの) の引き継ぎ (2026-12-17 追加)
--    書き換える前の「免除と、0 秒超のタイムの件数の大きい方」が 18 を超えていれば免除として引き継ぐ。増やしすぎない
-- =============================================================================
insert into public.practices (id, user_id, team_id, date) values
  ('50502000-0000-4000-a000-000000000005', '50500000-0000-4000-a000-000000000001', '50501000-0000-4000-a000-000000000001', '2026-12-14');
insert into public.practice_logs (id, user_id, practice_id, style, swim_category, rep_count, set_count, distance, circle, note, created_at) values
  ('50503000-0000-4000-a000-000000000091', '50500000-0000-4000-a000-000000000002', '50502000-0000-4000-a000-000000000005', 'Fr', 'Swim', 19, 1, 50, null, '19件 (免除なし)', '2026-12-14 10:00+09'),
  ('50503000-0000-4000-a000-000000000092', '50500000-0000-4000-a000-000000000003', '50502000-0000-4000-a000-000000000005', 'Fr', 'Swim', 23, 1, 50, null, '18件 + 空欄5', '2026-12-14 10:00+09');
-- 運用者 (auth.uid() なし) が入れるので、トリガは件数を見ず、免除の行も作られない
insert into public.practice_times (practice_log_id, user_id, set_number, rep_number, time)
select '50503000-0000-4000-a000-000000000091', '50500000-0000-4000-a000-000000000002', 1, n, 30 + n from generate_series(1, 19) n;
insert into public.practice_times (practice_log_id, user_id, set_number, rep_number, time)
select '50503000-0000-4000-a000-000000000092', '50500000-0000-4000-a000-000000000003', 1, n, case when n <= 18 then 30 + n else 0 end from generate_series(1, 23) n;

insert into qa50_res select 'r91', public.qa50_save('50500000-0000-4000-a000-000000000001', '50502000-0000-4000-a000-000000000005',
  jsonb_build_array(jsonb_set(jsonb_set(
    public.qa50_log('50503000-0000-4000-a000-000000000091', '50500000-0000-4000-a000-000000000002', '19件 (管理者が直した)', null,
                    (select array_agg(30 + n::numeric) from generate_series(1, 19) n)),
    '{distance}', '50'), '{rep_count}', '19')));
select ok(public.qa50_ok((select r from qa50_res where k = 'r91')),
  '9-1: 免除の行が無いまま19件あるログを、Free の管理者が19件のまま直して保存できる (PREMIUM_REQUIRED にならない)');
select is(public.qa50_after('r91', (select allowed_count::text from public.practice_log_time_limit_exemptions
                                     where practice_log_id = '50503000-0000-4000-a000-000000000091')), '19',
  '9-2: そのログに、書き換える前の件数 (19) の免除が引き継がれる');
select ok(public.qa50_rejected(public.qa50_save('50500000-0000-4000-a000-000000000001', '50502000-0000-4000-a000-000000000005',
            jsonb_build_array(jsonb_set(
              public.qa50_log('50503000-0000-4000-a000-000000000091', '50500000-0000-4000-a000-000000000002', '20件にする', null,
                              (select array_agg(30 + n::numeric) from generate_series(1, 20) n)),
              '{distance}', '50'))))
          and (select count(*) from public.practice_times where practice_log_id = '50503000-0000-4000-a000-000000000091') = 19,
  '9-3: 引き継いだ免除 (19) を超える20件にはできない (免除が増えすぎない)。19件のまま');
select ok(public.qa50_rejected(public.qa50_save('50500000-0000-4000-a000-000000000001', '50502000-0000-4000-a000-000000000005',
            jsonb_build_array(jsonb_set(
              public.qa50_log('50503000-0000-4000-a000-000000000092', '50500000-0000-4000-a000-000000000003', '19件にする', null,
                              (select array_agg(30 + n::numeric) from generate_series(1, 19) n)),
              '{distance}', '50')))),
  '9-4: 空欄 (0 秒) を数えないので、18件 + 空欄5 のログは免除にならず、Free の管理者は19件にできない');
select ok(not exists (select 1 from public.practice_log_time_limit_exemptions where practice_log_id = '50503000-0000-4000-a000-000000000092'),
  '9-5: 18件 + 空欄5 のログに免除の行は作られない');

select * from finish();
rollback;
