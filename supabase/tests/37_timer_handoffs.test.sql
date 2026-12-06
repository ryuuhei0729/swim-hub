-- =============================================================================
-- pgTAP: SwimHub Timer → SwimHub の受け渡し (timer_handoffs・状態 RPC・定期削除の起動)
--
-- 仕様: docs/specs/timer-handoff.md (Sprint Contract v1)
--   §1.1 受け渡しデータ / §1.3 状態 RPC / §2 W1・W2 / §4 成功条件 1〜6・9 (DB 部分)
--
-- 観点:
--   T-01〜06: 構造 (RLS 有効・anon 権限なし・authenticated の DELETE なし・列単位 GRANT)      … 条件 1・2
--   R-01〜11: RLS (他人の行は見えない・更新できない、anon は何もできない、本人の INSERT)       … 条件 1
--   C-01〜04: expires_at / created_at は INSERT で指定できない、他の列は UPDATE できない      … 条件 2
--   P-01〜08: video_path / video_thumbnail_path は自分の id の規約パスだけ                   … 条件 3
--   U-01〜05: consumed_record_id に他人の記録は入れられない、使用済み・期限切れは更新できない  … 条件 4
--   G-01〜02: 保護者アカウントは INSERT / UPDATE できない                                     … 条件 5
--   S-01〜12: 状態 RPC が 5 つの状態を返し、行の中身を返さない。anon は実行できない           … 条件 6
--   V-01〜10: §1.1 の値の CHECK (距離・タイム・スプリット件数・メモ長) の境界                 … §1.1
--   N-01〜05: invoke_timer_handoff_cleanup は cron 専用・cron 登録・vault が無いと何も送らない … 条件 9
--
-- 「拒否される」UPDATE の検証は、RLS で 0 行になる実装とエラーにする実装のどちらでも通るように、
-- qa_try で実行してから postgres で行が変わっていないことを見る (実装の拒否方法を固定しない)。
--
-- vault の secret 名は、weekly-report の weekly_report_cron_secret に倣い
-- project_url / timer_handoff_cleanup_cron_secret とする (QA が決めたインターフェース。報告に記載)。
--
-- 実行: ローカル Supabase (migration 適用済み) で
--         bash supabase/tests/fixtures/run_pgtap.sh 37
--       フィクスチャは rollback で消える。
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;

select plan(65);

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

-- 実行して、行数かエラーコードを返す (拒否の仕方を問わずに「変わっていない」ことを後で確かめる)
create function public.qa_try(p_sql text) returns text language plpgsql as $$
declare
  n bigint;
begin
  execute p_sql;
  get diagnostics n = row_count;
  return 'rows=' || n;
exception when others then
  return 'error=' || sqlstate;
end $$;

-- -----------------------------------------------------------------------------
-- フィクスチャ (postgres = BYPASSRLS)
--   a  本人 (team1 の管理者。保護者ではない)
--   b  他人
--   g  team1 の保護者
--   記録: ra1 / ra2 = a の記録、rb1 = b の記録
--   受け渡し (postgres で直接入れる):
--     ha_fresh / ha_fresh2 / ha_fresh3 / ha_fresh4 = a の未使用・期限内
--     ha_expired  = a の未使用・期限切れ
--     ha_consumed = a の使用済み (ra1)・期限内
--     hb_fresh    = b の未使用・期限内
--     hg_fresh    = g の未使用・期限内
-- -----------------------------------------------------------------------------
insert into auth.users (id, email) values
  ('c3700000-0000-4000-a000-00000000000a', 'qa-th-a@example.test'),
  ('c3700000-0000-4000-a000-00000000000b', 'qa-th-b@example.test'),
  ('c3700000-0000-4000-a000-00000000000c', 'qa-th-g@example.test');
insert into public.users (id, name)
select id, email from auth.users where email like 'qa-th-%@example.test'
on conflict (id) do nothing;

insert into public.teams (id, name, invite_code, created_by) values
  ('d3700000-0000-4000-a000-000000000001', 'QA TimerHandoff Team', 'QA-TH-T1', 'c3700000-0000-4000-a000-00000000000a');
insert into public.team_memberships (team_id, user_id, role, status, is_active, is_swimmer, joined_at) values
  ('d3700000-0000-4000-a000-000000000001', 'c3700000-0000-4000-a000-00000000000a', 'admin',    'approved', true, true,  '2026-01-01'),
  ('d3700000-0000-4000-a000-000000000001', 'c3700000-0000-4000-a000-00000000000c', 'guardian', 'approved', true, false, '2026-01-01');

insert into public.records (id, user_id, competition_id, team_id, style_id, "time", pool_type, is_relaying) values
  ('e3700000-0000-4000-a000-0000000000a1', 'c3700000-0000-4000-a000-00000000000a', null, null, 1, 30.00, 0, false),
  ('e3700000-0000-4000-a000-0000000000a2', 'c3700000-0000-4000-a000-00000000000a', null, null, 1, 31.00, 0, false),
  ('e3700000-0000-4000-a000-0000000000b1', 'c3700000-0000-4000-a000-00000000000b', null, null, 1, 32.00, 0, false);

insert into public.timer_handoffs (id, user_id, finish_time, expires_at, consumed_at, consumed_record_id) values
  ('f3700000-0000-4000-a000-0000000000a1', 'c3700000-0000-4000-a000-00000000000a', 30.12, now() + interval '23 hours', null, null),
  ('f3700000-0000-4000-a000-0000000000a2', 'c3700000-0000-4000-a000-00000000000a', 30.12, now() + interval '23 hours', null, null),
  ('f3700000-0000-4000-a000-0000000000a3', 'c3700000-0000-4000-a000-00000000000a', 30.12, now() - interval '1 minute', null, null),
  ('f3700000-0000-4000-a000-0000000000a4', 'c3700000-0000-4000-a000-00000000000a', 30.12, now() + interval '23 hours', now(), 'e3700000-0000-4000-a000-0000000000a1'),
  ('f3700000-0000-4000-a000-0000000000a5', 'c3700000-0000-4000-a000-00000000000a', 30.12, now() + interval '23 hours', null, null),
  ('f3700000-0000-4000-a000-0000000000a6', 'c3700000-0000-4000-a000-00000000000a', 30.12, now() + interval '23 hours', null, null),
  ('f3700000-0000-4000-a000-0000000000b1', 'c3700000-0000-4000-a000-00000000000b', 30.12, now() + interval '23 hours', null, null),
  ('f3700000-0000-4000-a000-0000000000c1', 'c3700000-0000-4000-a000-00000000000c', 30.12, now() + interval '23 hours', null, null),
  -- 状態 RPC の優先順位 (Contract v1.1 §7) 用
  ('f3700000-0000-4000-a000-0000000000a7', 'c3700000-0000-4000-a000-00000000000a', 30.12, now() - interval '1 minute', now() - interval '2 hours', 'e3700000-0000-4000-a000-0000000000a2'),
  ('f3700000-0000-4000-a000-0000000000b2', 'c3700000-0000-4000-a000-00000000000b', 30.12, now() - interval '1 minute', null, null),
  ('f3700000-0000-4000-a000-0000000000b3', 'c3700000-0000-4000-a000-00000000000b', 30.12, now() + interval '23 hours', now(), 'e3700000-0000-4000-a000-0000000000b1');

-- =============================================================================
-- T. 構造 (条件 1・2)
-- =============================================================================
select ok(
  (select relrowsecurity from pg_class where oid = 'public.timer_handoffs'::regclass),
  'T-01: timer_handoffs は RLS が有効');
select ok(
  (select bool_and(not has_table_privilege('anon', 'public.timer_handoffs', p))
   from unnest(array['SELECT','INSERT','UPDATE','DELETE']) p),
  'T-02: anon は SELECT / INSERT / UPDATE / DELETE の権限を持たない');
select ok(
  not has_table_privilege('authenticated', 'public.timer_handoffs', 'DELETE'),
  'T-03: authenticated は DELETE の権限を持たない');
select is(
  (select array_agg(column_name::text order by column_name)
   from information_schema.columns
   where table_schema = 'public' and table_name = 'timer_handoffs'
     and has_column_privilege('authenticated', 'public.timer_handoffs', column_name, 'UPDATE')),
  array['consumed_at', 'consumed_record_id'],
  'T-04: authenticated が UPDATE できる列は consumed_at / consumed_record_id だけ');
select ok(
  not has_column_privilege('authenticated', 'public.timer_handoffs', 'expires_at', 'INSERT')
  and not has_column_privilege('authenticated', 'public.timer_handoffs', 'created_at', 'INSERT'),
  'T-05: authenticated は expires_at / created_at を INSERT で指定できない (列 GRANT に無い)');
-- INSERT ポリシーは consumed_record_id の持ち主を見ない (UPDATE ポリシーだけが見る)。
-- 他人の記録を紐づけた「使用済み」の行を INSERT で作れないことは、列 GRANT だけが守っている
select ok(
  not has_column_privilege('authenticated', 'public.timer_handoffs', 'consumed_at', 'INSERT')
  and not has_column_privilege('authenticated', 'public.timer_handoffs', 'consumed_record_id', 'INSERT'),
  'T-05b: authenticated は consumed_at / consumed_record_id を INSERT で指定できない (列 GRANT に無い)');
select ok(
  has_column_privilege('authenticated', 'public.timer_handoffs', 'finish_time', 'INSERT')
  and has_column_privilege('authenticated', 'public.timer_handoffs', 'splits', 'INSERT')
  and has_column_privilege('authenticated', 'public.timer_handoffs', 'video_path', 'INSERT'),
  'T-06: authenticated は受け渡しデータの列 (finish_time / splits / video_path) を INSERT できる (T-05 の対)');

-- =============================================================================
-- R. RLS (条件 1)
-- =============================================================================
select public.qa_login_as('c3700000-0000-4000-a000-00000000000a');
select is(
  (select count(*)::int from public.timer_handoffs where id = 'f3700000-0000-4000-a000-0000000000a1'),
  1, 'R-01: 本人は自分の行を SELECT できる (R-02 の対)');
select is(
  (select count(*)::int from public.timer_handoffs where id = 'f3700000-0000-4000-a000-0000000000b1'),
  0, 'R-02: 他人の行は SELECT できない');
do $$ begin perform public.qa_try($q$
  update public.timer_handoffs
     set consumed_at = now(), consumed_record_id = 'e3700000-0000-4000-a000-0000000000a1'
   where id = 'f3700000-0000-4000-a000-0000000000b1'
$q$); end $$;
select public.qa_logout();
select ok(
  (select consumed_at is null and consumed_record_id is null
   from public.timer_handoffs where id = 'f3700000-0000-4000-a000-0000000000b1'),
  'R-03: 他人の行を UPDATE しても変わらない');

select public.qa_login_anon();
select throws_ok($$ select count(*) from public.timer_handoffs $$,
  '42501', null, 'R-04: anon は SELECT できない');
select throws_ok($$
  insert into public.timer_handoffs (id, user_id, finish_time)
  values ('f3700000-0000-4000-a000-0000000000f1', 'c3700000-0000-4000-a000-00000000000a', 30.12)
$$, '42501', null, 'R-05: anon は INSERT できない');
select throws_ok($$
  update public.timer_handoffs set consumed_at = now() where id = 'f3700000-0000-4000-a000-0000000000a2'
$$, '42501', null, 'R-06: anon は UPDATE できない');
select throws_ok($$
  delete from public.timer_handoffs where id = 'f3700000-0000-4000-a000-0000000000a2'
$$, '42501', null, 'R-07: anon は DELETE できない');
select public.qa_logout();

select public.qa_login_as('c3700000-0000-4000-a000-00000000000a');
select throws_ok($$
  delete from public.timer_handoffs where id = 'f3700000-0000-4000-a000-0000000000a2'
$$, '42501', null, 'R-08: authenticated は自分の行でも DELETE できない');
select throws_ok($$
  insert into public.timer_handoffs (id, user_id, finish_time)
  values ('f3700000-0000-4000-a000-0000000000f2', 'c3700000-0000-4000-a000-00000000000b', 30.12)
$$, '42501', null, 'R-09: 他人の user_id で INSERT できない');
select lives_ok($$
  insert into public.timer_handoffs (id, finish_time, race_distance, splits, finish_memo)
  values ('f3700000-0000-4000-a000-0000000000f3', 83.45, 100,
          '[{"distance":25,"split_time":12.34,"memo":"a"},{"distance":50,"split_time":26.01,"memo":""}]'::jsonb,
          'ラスト失速')
$$, 'R-10: 本人は user_id を省いて INSERT できる (user_id の既定値は auth.uid())');
select public.qa_logout();
select ok(
  (select user_id = 'c3700000-0000-4000-a000-00000000000a'
          and expires_at between now() + interval '23 hours 59 minutes' and now() + interval '24 hours 1 minute'
          and consumed_at is null and consumed_record_id is null
   from public.timer_handoffs where id = 'f3700000-0000-4000-a000-0000000000f3'),
  'R-11: INSERT した行は user_id = 本人・expires_at = 24 時間後・未使用');

-- =============================================================================
-- C. 列の制限 (条件 2)
-- =============================================================================
select public.qa_login_as('c3700000-0000-4000-a000-00000000000a');
select throws_ok($$
  insert into public.timer_handoffs (id, finish_time, expires_at)
  values ('f3700000-0000-4000-a000-0000000000f4', 30.12, now() + interval '30 days')
$$, '42501', null, 'C-01: INSERT で expires_at を指定できない');
select throws_ok($$
  insert into public.timer_handoffs (id, finish_time, created_at)
  values ('f3700000-0000-4000-a000-0000000000f5', 30.12, now() + interval '30 days')
$$, '42501', null, 'C-02: INSERT で created_at を指定できない');
select throws_ok($$
  insert into public.timer_handoffs (id, finish_time, consumed_at, consumed_record_id)
  values ('f3700000-0000-4000-a000-0000000000f6', 30.12, now(), 'e3700000-0000-4000-a000-0000000000b1')
$$, '42501', null, 'C-02b: INSERT で consumed_at / consumed_record_id (他人の記録) を指定できない');
select throws_ok($$
  update public.timer_handoffs set finish_time = 1.00 where id = 'f3700000-0000-4000-a000-0000000000a6'
$$, '42501', null, 'C-03: 自分の未使用の行でも finish_time は UPDATE できない');
select throws_ok($$
  update public.timer_handoffs set expires_at = now() + interval '30 days' where id = 'f3700000-0000-4000-a000-0000000000a6'
$$, '42501', null, 'C-04: 自分の未使用の行でも expires_at は UPDATE できない');

-- =============================================================================
-- P. 動画パスの規約 (条件 3)  規約: videos/{user_id}/timer-handoff/{id}.mp4
--                                    thumbnails/{user_id}/timer-handoff/{id}.jpg
-- =============================================================================
select lives_ok($$
  insert into public.timer_handoffs (id, finish_time, video_path, video_thumbnail_path)
  values ('f3700000-0000-4000-a000-00000000e0e1', 30.12,
          'videos/c3700000-0000-4000-a000-00000000000a/timer-handoff/f3700000-0000-4000-a000-00000000e0e1.mp4',
          'thumbnails/c3700000-0000-4000-a000-00000000000a/timer-handoff/f3700000-0000-4000-a000-00000000e0e1.jpg')
$$, 'P-01: 自分の user_id と自分の id の規約パスは入れられる (P-02〜08 の対)');
select throws_ok($$
  insert into public.timer_handoffs (id, finish_time, video_path)
  values ('f3700000-0000-4000-a000-00000000e0e2', 30.12,
          'videos/c3700000-0000-4000-a000-00000000000b/timer-handoff/f3700000-0000-4000-a000-00000000e0e2.mp4')
$$, '23514', null, 'P-02: 他人の user_id の video_path は拒否');
select throws_ok($$
  insert into public.timer_handoffs (id, finish_time, video_path)
  values ('f3700000-0000-4000-a000-00000000e0e3', 30.12,
          'videos/c3700000-0000-4000-a000-00000000000a/timer-handoff/f3700000-0000-4000-a000-0000000000a1.mp4')
$$, '23514', null, 'P-03: 別の受け渡し id の video_path は拒否');
select throws_ok($$
  insert into public.timer_handoffs (id, finish_time, video_path)
  values ('f3700000-0000-4000-a000-00000000e0e4', 30.12,
          'videos/c3700000-0000-4000-a000-00000000000a/records/e3700000-0000-4000-a000-0000000000a1.mp4')
$$, '23514', null, 'P-04: 記録の動画のパス (records/) は拒否');
select throws_ok($$
  insert into public.timer_handoffs (id, finish_time, video_path)
  values ('f3700000-0000-4000-a000-00000000e0e5', 30.12,
          'videos/c3700000-0000-4000-a000-00000000000a/timer-handoff/../records/f3700000-0000-4000-a000-00000000e0e5.mp4')
$$, '23514', null, 'P-05: .. を含むパスは拒否');
select throws_ok($$
  insert into public.timer_handoffs (id, finish_time, video_path)
  values ('f3700000-0000-4000-a000-00000000e0e6', 30.12,
          'videos/c3700000-0000-4000-a000-00000000000a/timer-handoff/f3700000-0000-4000-a000-00000000e0e6.mov')
$$, '23514', null, 'P-06: 拡張子が .mp4 でない video_path は拒否');
select throws_ok($$
  insert into public.timer_handoffs (id, finish_time, video_thumbnail_path)
  values ('f3700000-0000-4000-a000-00000000e0e7', 30.12,
          'thumbnails/c3700000-0000-4000-a000-00000000000b/timer-handoff/f3700000-0000-4000-a000-00000000e0e7.jpg')
$$, '23514', null, 'P-07: 他人の user_id の video_thumbnail_path は拒否');
select throws_ok($$
  insert into public.timer_handoffs (id, finish_time, video_thumbnail_path)
  values ('f3700000-0000-4000-a000-00000000e0e8', 30.12,
          'videos/c3700000-0000-4000-a000-00000000000a/timer-handoff/f3700000-0000-4000-a000-00000000e0e8.mp4')
$$, '23514', null, 'P-08: video_thumbnail_path に動画のパス (videos/ … .mp4) は入れられない');

-- =============================================================================
-- U. consumed の更新 (条件 4)
-- =============================================================================
select throws_ok($$
  update public.timer_handoffs
     set consumed_at = now(), consumed_record_id = 'e3700000-0000-4000-a000-0000000000b1'
   where id = 'f3700000-0000-4000-a000-0000000000a5'
$$, '42501', null, 'U-01: consumed_record_id に他人の記録を入れた UPDATE は拒否');
select lives_ok($$
  update public.timer_handoffs
     set consumed_at = now(), consumed_record_id = 'e3700000-0000-4000-a000-0000000000a2'
   where id = 'f3700000-0000-4000-a000-0000000000a2'
$$, 'U-02: 自分の未使用・期限内の行に自分の記録を入れた UPDATE は通る (U-01・03・04 の対)');
do $$ begin perform public.qa_try($q$
  update public.timer_handoffs
     set consumed_at = now(), consumed_record_id = 'e3700000-0000-4000-a000-0000000000a2'
   where id = 'f3700000-0000-4000-a000-0000000000a4'
$q$); end $$;
do $$ begin perform public.qa_try($q$
  update public.timer_handoffs
     set consumed_at = now(), consumed_record_id = 'e3700000-0000-4000-a000-0000000000a2'
   where id = 'f3700000-0000-4000-a000-0000000000a3'
$q$); end $$;
select public.qa_logout();
select is(
  (select consumed_record_id from public.timer_handoffs where id = 'f3700000-0000-4000-a000-0000000000a4'),
  'e3700000-0000-4000-a000-0000000000a1'::uuid,
  'U-03: 使用済みの行は UPDATE しても変わらない (別の記録に付け替えられない)');
select ok(
  (select consumed_at is null and consumed_record_id is null
   from public.timer_handoffs where id = 'f3700000-0000-4000-a000-0000000000a3'),
  'U-04: 期限切れの行は UPDATE しても変わらない');
select ok(
  (select consumed_at is not null and consumed_record_id = 'e3700000-0000-4000-a000-0000000000a2'
   from public.timer_handoffs where id = 'f3700000-0000-4000-a000-0000000000a2'),
  'U-05: U-02 の UPDATE は実際に反映されている');

-- =============================================================================
-- G. 保護者 (条件 5)
-- =============================================================================
select public.qa_login_as('c3700000-0000-4000-a000-00000000000c');
select throws_ok($$
  insert into public.timer_handoffs (id, finish_time) values ('f3700000-0000-4000-a000-0000000000c2', 30.12)
$$, '42501', 'guardian accounts are read-only', 'G-01: 保護者は INSERT できない');
select throws_ok($$
  update public.timer_handoffs set consumed_at = now() where id = 'f3700000-0000-4000-a000-0000000000c1'
$$, '42501', 'guardian accounts are read-only', 'G-02: 保護者は自分の行も UPDATE できない');
select public.qa_logout();

-- =============================================================================
-- S. 状態 RPC (条件 6)
-- =============================================================================
select ok(
  (select p.prosecdef
          and p.prorettype = 'text'::regtype
          and not p.proretset
          and exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%')
   from pg_proc p
   where p.oid = 'public.get_timer_handoff_status(uuid)'::regprocedure),
  'S-01: get_timer_handoff_status(uuid) は SECURITY DEFINER・search_path 固定・text を 1 つだけ返す (行の中身を返さない)');
select ok(
  not has_function_privilege('anon', 'public.get_timer_handoff_status(uuid)', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.get_timer_handoff_status(uuid)', 'EXECUTE'),
  'S-02: anon は実行できず、authenticated は実行できる');

select public.qa_login_anon();
select throws_ok($$ select public.get_timer_handoff_status('f3700000-0000-4000-a000-0000000000a1') $$,
  '42501', null, 'S-03: anon が呼ぶと 42501');
select public.qa_logout();

select public.qa_login_as('c3700000-0000-4000-a000-00000000000a');
select is(public.get_timer_handoff_status('f3700000-0000-4000-a000-0000000000a1'), 'ok',
  'S-04: 自分の未使用・期限内の行は ok');
select is(public.get_timer_handoff_status('f3700000-0000-4000-a000-00000000ffff'), 'not_found',
  'S-05: 存在しない id は not_found');
select is(public.get_timer_handoff_status('f3700000-0000-4000-a000-0000000000b1'), 'other_account',
  'S-06: 他人の行は other_account (not_found と区別する)');
select is(public.get_timer_handoff_status('f3700000-0000-4000-a000-0000000000a3'), 'expired',
  'S-07: 自分の未使用・期限切れの行は expired');
select is(public.get_timer_handoff_status('f3700000-0000-4000-a000-0000000000a4'), 'consumed',
  'S-08: 自分の使用済み・期限内の行は consumed');
select ok(
  public.get_timer_handoff_status('f3700000-0000-4000-a000-0000000000b1')
    in ('ok', 'not_found', 'other_account', 'expired', 'consumed')
  and public.get_timer_handoff_status('f3700000-0000-4000-a000-0000000000a6')
    in ('ok', 'not_found', 'other_account', 'expired', 'consumed'),
  'S-09: 返り値は 5 つの状態のどれかだけ');
-- 優先順位 (Contract v1.1 §7): 行が無い → not_found、自分の行でない → other_account (期限・使用済みに関係なく)、
-- 自分の行で使用済み → consumed、自分の行で期限切れ → expired
select is(public.get_timer_handoff_status('f3700000-0000-4000-a000-0000000000a7'), 'consumed',
  'S-10: 自分の行で使用済みかつ期限切れは consumed (使用済みが期限切れより優先)');
select is(public.get_timer_handoff_status('f3700000-0000-4000-a000-0000000000b2'), 'other_account',
  'S-11: 他人の期限切れの行は other_account');
select is(public.get_timer_handoff_status('f3700000-0000-4000-a000-0000000000b3'), 'other_account',
  'S-12: 他人の使用済みの行は other_account');

-- =============================================================================
-- V. §1.1 の値の CHECK (境界)
-- =============================================================================
select lives_ok($$
  insert into public.timer_handoffs (id, finish_time, race_distance, finish_memo, splits)
  values ('f3700000-0000-4000-a000-00000000e0d1', 35999.99, 12.5, repeat('あ', 500),
          (select jsonb_agg(jsonb_build_object('distance', g, 'split_time', g, 'memo', '')) from generate_series(1, 100) g))
$$, 'V-01: finish_time 35999.99・race_distance 12.5・メモ 500 文字・スプリット 100 件は入れられる (V-02〜10 の対)');
select lives_ok($$
  insert into public.timer_handoffs (id, finish_time, race_distance) values ('f3700000-0000-4000-a000-00000000e0d2', 0.01, null)
$$, 'V-02: finish_time 0.01・race_distance NULL は入れられる');
select throws_ok($$
  insert into public.timer_handoffs (id, finish_time) values ('f3700000-0000-4000-a000-00000000e0d3', 0)
$$, '23514', null, 'V-03: finish_time 0 は拒否');
select throws_ok($$
  insert into public.timer_handoffs (id, finish_time) values ('f3700000-0000-4000-a000-00000000e0d4', 36000)
$$, '23514', null, 'V-04: finish_time 36000 は拒否');
select throws_ok($$
  insert into public.timer_handoffs (id, finish_time, race_distance) values ('f3700000-0000-4000-a000-00000000e0d5', 30.12, 0)
$$, '23514', null, 'V-05: race_distance 0 は拒否');
select throws_ok($$
  insert into public.timer_handoffs (id, finish_time, race_distance) values ('f3700000-0000-4000-a000-00000000e0d6', 30.12, -25)
$$, '23514', null, 'V-06: race_distance が負は拒否');
select throws_ok($$
  insert into public.timer_handoffs (id, finish_time, splits)
  values ('f3700000-0000-4000-a000-00000000e0d7', 30.12,
          (select jsonb_agg(jsonb_build_object('distance', g, 'split_time', g, 'memo', '')) from generate_series(1, 101) g))
$$, '23514', null, 'V-07: スプリット 101 件は拒否');
select throws_ok($$
  insert into public.timer_handoffs (id, finish_time, splits)
  values ('f3700000-0000-4000-a000-00000000e0d8', 30.12, '{"distance":25}'::jsonb)
$$, '23514', null, 'V-08: splits が配列でなければ拒否');
select throws_ok($$
  insert into public.timer_handoffs (id, finish_time, finish_memo)
  values ('f3700000-0000-4000-a000-00000000e0d9', 30.12, repeat('あ', 501))
$$, '23514', null, 'V-09: finish_memo 501 文字は拒否');
select throws_ok($$
  insert into public.timer_handoffs (id, finish_time) values ('f3700000-0000-4000-a000-00000000e0da', null)
$$, '23502', null, 'V-10: finish_time NULL は拒否');
select public.qa_logout();

-- =============================================================================
-- N. 定期削除の起動 (条件 9 の DB 部分。W2 は weekly-report と同じ形)
-- =============================================================================
select ok(
  not has_function_privilege('anon', 'public.invoke_timer_handoff_cleanup()', 'EXECUTE')
  and not has_function_privilege('authenticated', 'public.invoke_timer_handoff_cleanup()', 'EXECUTE')
  and not has_function_privilege('service_role', 'public.invoke_timer_handoff_cleanup()', 'EXECUTE'),
  'N-01: invoke_timer_handoff_cleanup は cron (postgres) 専用で、anon / authenticated / service_role は実行できない');

select case when exists (select 1 from pg_extension where extname = 'pg_cron')
  then collect_tap(
    is(
      (select count(*)::int from cron.job where command ilike '%invoke_timer_handoff_cleanup%'),
      1,
      'N-02: invoke_timer_handoff_cleanup を呼ぶ cron ジョブが 1 件だけ登録されている'),
    is(
      (select schedule from cron.job where command ilike '%invoke_timer_handoff_cleanup%'),
      '17 * * * *',
      'N-05: スケジュールは毎時 17 分 (Contract v1.1 §7)'))
  else collect_tap(skip('pg_cron 無効環境のためジョブ登録の検証をスキップ', 2))
end;

-- vault に secret が揃っている環境では実際に送ってしまうのでスキップする。
-- 揃っていなければ、呼んでも失敗せず、pg_net のキューに何も積まない (NOTICE だけ)
select set_config('qa.th_queue_before',
  coalesce((select count(*)::text from net.http_request_queue), '0'), true)
where to_regclass('net.http_request_queue') is not null;
select case when (select count(distinct name) from vault.secrets
                  where name in ('project_url', 'timer_handoff_cleanup_cron_secret')) = 2
  then collect_tap(skip('vault に secret がある環境のため invoke の実行はスキップ (実際に HTTP を送るため)', 1))
  else collect_tap(
    lives_ok($$ select public.invoke_timer_handoff_cleanup() $$,
      'N-03: vault に値が無い環境で invoke_timer_handoff_cleanup() を呼んでも失敗しない'))
end;
select case when to_regclass('net.http_request_queue') is null
  then collect_tap(skip('pg_net が無い環境のためキューの検証をスキップ', 1))
  when (select count(distinct name) from vault.secrets
        where name in ('project_url', 'timer_handoff_cleanup_cron_secret')) = 2
  then collect_tap(skip('vault に secret がある環境のためキューの検証をスキップ', 1))
  else collect_tap(
    is((select count(*)::text from net.http_request_queue),
       current_setting('qa.th_queue_before', true),
       'N-04: vault に値が無い環境では HTTP リクエストを積まない'))
end;

select * from finish();
rollback;
