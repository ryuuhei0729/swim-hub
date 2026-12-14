-- =============================================================================
-- pgTAP: F1 他人の動画を消せない — records / practice_logs の動画キーを行 id に縛る CHECK
--   (2026-12-11 セキュリティ修正 SPRINT-CONTRACT.md F1-3、PM 裁定 D1)
--
-- 攻撃 (AUDIT-FINDINGS F1): 自分の行の video_path を `videos/<被害者>/records/<被害者の行id>.mp4` に
-- PostgREST で書き換え → 削除 API を呼ぶ → 被害者の動画が R2 から消える。
--
-- 規約の形 (upload-url / confirm / team-assign / timer-handoffs consume がサーバで作る形):
--   records       video_path           = videos/<uuid>/records/<その行の id>.mp4
--                 video_thumbnail_path = thumbnails/<uuid>/records/<その行の id>.jpg
--   practice_logs video_path           = videos/<uuid>/practice-logs/<その行の id>.mp4
--                 video_thumbnail_path = thumbnails/<uuid>/practice-logs/<その行の id>.jpg
-- <uuid> は任意 (持ち主でも、代理で上げた管理者でもよい)。行 id は自分の行のものだけ。
--
--   R-01〜R-14 records: 他人の行 id・`..`・別テーブルの形・別の種類の形は 23514
--   R-20〜R-27 records: 規約の形 (uid は持ち主・管理者)・null・管理者の代理は通る
--   L-01〜L-07 practice_logs: 同上の拒否
--   L-20〜L-25 practice_logs: 同上の許可
--   E-01〜E-02 空文字 '' は「動画なし」として許す (Contract v2 の追加の裁定。週次レポート・pgTAP 20 が使う)
--
-- 実行: PGPORT=54397 bash supabase/tests/fixtures/run_pgtap.sh 45 (全フィクスチャは rollback で消える)
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;

select plan(41);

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
-- フィクスチャ (4545....-...-0000000000NN)
--   01 owner (チーム T のメンバー・攻撃者)   02 victim (別人)   03 admin (チーム T の管理者)
--   records:       21 owner のチーム T の記録    22 victim の個人記録    23 owner の個人記録
--   practices:     31 T のチーム練習 (admin が作成)   32 victim の個人練習
--   practice_logs: 41 owner の T のログ   42 victim のログ
-- -----------------------------------------------------------------------------
insert into auth.users (id, email) values
  ('45450000-0000-4000-a000-000000000001', 'qa-f1-owner@example.test'),
  ('45450000-0000-4000-a000-000000000002', 'qa-f1-victim@example.test'),
  ('45450000-0000-4000-a000-000000000003', 'qa-f1-admin@example.test');
insert into public.users (id, name)
select id, email from auth.users where email like 'qa-f1-%@example.test'
on conflict (id) do nothing;

insert into public.teams (id, name, invite_code, created_by) values
  ('45451000-0000-4000-a000-000000000001', 'QA F1 T', 'QA-F1-T', '45450000-0000-4000-a000-000000000003');
insert into public.team_memberships (team_id, user_id, role, status, is_active, joined_at, left_at) values
  ('45451000-0000-4000-a000-000000000001', '45450000-0000-4000-a000-000000000003', 'admin', 'approved', true, '2026-01-01', null),
  ('45451000-0000-4000-a000-000000000001', '45450000-0000-4000-a000-000000000001', 'user',  'approved', true, '2026-01-01', null);

insert into public.records (id, user_id, team_id, style_id, time, pool_type, video_path, video_thumbnail_path) values
  ('45452000-0000-4000-a000-000000000021', '45450000-0000-4000-a000-000000000001', '45451000-0000-4000-a000-000000000001', 1, 30.00, 0,
   'videos/45450000-0000-4000-a000-000000000001/records/45452000-0000-4000-a000-000000000021.mp4',
   'thumbnails/45450000-0000-4000-a000-000000000001/records/45452000-0000-4000-a000-000000000021.jpg'),
  ('45452000-0000-4000-a000-000000000022', '45450000-0000-4000-a000-000000000002', null, 1, 31.00, 0,
   'videos/45450000-0000-4000-a000-000000000002/records/45452000-0000-4000-a000-000000000022.mp4',
   'thumbnails/45450000-0000-4000-a000-000000000002/records/45452000-0000-4000-a000-000000000022.jpg'),
  ('45452000-0000-4000-a000-000000000023', '45450000-0000-4000-a000-000000000001', null, 1, 32.00, 0, null, null);

insert into public.practices (id, user_id, team_id, date) values
  ('45453000-0000-4000-a000-000000000031', '45450000-0000-4000-a000-000000000003', '45451000-0000-4000-a000-000000000001', '2026-12-01'),
  ('45453000-0000-4000-a000-000000000032', '45450000-0000-4000-a000-000000000002', null, '2026-12-01');
insert into public.practice_logs (id, user_id, practice_id, style, rep_count, set_count, distance, video_path, video_thumbnail_path) values
  ('45454000-0000-4000-a000-000000000041', '45450000-0000-4000-a000-000000000001', '45453000-0000-4000-a000-000000000031', 'Fr', 1, 1, 50,
   'videos/45450000-0000-4000-a000-000000000001/practice-logs/45454000-0000-4000-a000-000000000041.mp4',
   'thumbnails/45450000-0000-4000-a000-000000000001/practice-logs/45454000-0000-4000-a000-000000000041.jpg'),
  ('45454000-0000-4000-a000-000000000042', '45450000-0000-4000-a000-000000000002', '45453000-0000-4000-a000-000000000032', 'Fr', 1, 1, 50,
   'videos/45450000-0000-4000-a000-000000000002/practice-logs/45454000-0000-4000-a000-000000000042.mp4',
   null);

-- =============================================================================
-- R records: 拒否 (本人セッションで自分の行を書き換える)
-- =============================================================================
select public.qa_login_as('45450000-0000-4000-a000-000000000001');

select throws_ok(
  $$ update public.records
     set video_path = 'videos/45450000-0000-4000-a000-000000000002/records/45452000-0000-4000-a000-000000000022.mp4'
     where id = '45452000-0000-4000-a000-000000000023' $$,
  '23514', null, 'R-01 [攻撃そのもの]: 被害者の uid と被害者の行 id の video_path は入れられない');
select throws_ok(
  $$ update public.records
     set video_path = 'videos/45450000-0000-4000-a000-000000000001/records/45452000-0000-4000-a000-000000000022.mp4'
     where id = '45452000-0000-4000-a000-000000000023' $$,
  '23514', null, 'R-02: uid が自分でも、他人の行 id の video_path は入れられない');
select throws_ok(
  $$ update public.records
     set video_path = 'videos/45450000-0000-4000-a000-000000000001/records/45452000-0000-4000-a000-000000000021.mp4'
     where id = '45452000-0000-4000-a000-000000000023' $$,
  '23514', null, 'R-03: 自分の別の行の id の video_path も入れられない (行 id は「その行」のものだけ)');
select throws_ok(
  $$ update public.records
     set video_path = 'videos/45450000-0000-4000-a000-000000000001/records/../../45450000-0000-4000-a000-000000000002/records/45452000-0000-4000-a000-000000000022.mp4'
     where id = '45452000-0000-4000-a000-000000000023' $$,
  '23514', null, 'R-04: `..` で他人のキーを指す video_path は入れられない');
select throws_ok(
  $$ update public.records
     set video_path = 'videos/45450000-0000-4000-a000-000000000001/records/45452000-0000-4000-a000-000000000023.mp4/../../../45450000-0000-4000-a000-000000000002/records/45452000-0000-4000-a000-000000000022.mp4'
     where id = '45452000-0000-4000-a000-000000000023' $$,
  '23514', null, 'R-05: 自分の行 id を含んでいても、`..` を含む video_path は入れられない (部分一致で通さない)');
select throws_ok(
  $$ update public.records
     set video_path = 'videos/45450000-0000-4000-a000-000000000001/practice-logs/45452000-0000-4000-a000-000000000023.mp4'
     where id = '45452000-0000-4000-a000-000000000023' $$,
  '23514', null, 'R-06: records に practice-logs の形は入れられない');
select throws_ok(
  $$ update public.records
     set video_path = 'videos/45450000-0000-4000-a000-000000000001/timer-handoff/45452000-0000-4000-a000-000000000023.mp4'
     where id = '45452000-0000-4000-a000-000000000023' $$,
  '23514', null, 'R-07: records に timer-handoff の形は入れられない');
select throws_ok(
  $$ update public.records
     set video_path = 'videos/qa-not-a-uuid/records/45452000-0000-4000-a000-000000000023.mp4'
     where id = '45452000-0000-4000-a000-000000000023' $$,
  '23514', null, 'R-08: uid の位置が UUID でない video_path は入れられない');
select throws_ok(
  $$ update public.records
     set video_path = 'x/videos/45450000-0000-4000-a000-000000000001/records/45452000-0000-4000-a000-000000000023.mp4'
     where id = '45452000-0000-4000-a000-000000000023' $$,
  '23514', null, 'R-09: 前に余計なものが付いた video_path は入れられない (先頭に固定)');
select throws_ok(
  $$ update public.records
     set video_path = 'videos/45450000-0000-4000-a000-000000000001/records/45452000-0000-4000-a000-000000000023.mp4.bak'
     where id = '45452000-0000-4000-a000-000000000023' $$,
  '23514', null, 'R-10: 後ろに余計なものが付いた video_path は入れられない (末尾に固定)');
select throws_ok(
  $$ update public.records
     set video_path = 'videos/45450000-0000-4000-a000-000000000001//records/45452000-0000-4000-a000-000000000023.mp4'
     where id = '45452000-0000-4000-a000-000000000023' $$,
  '23514', null, 'R-11: `//` を含む video_path は入れられない');
select throws_ok(
  $$ update public.records
     set video_thumbnail_path = 'thumbnails/45450000-0000-4000-a000-000000000002/records/45452000-0000-4000-a000-000000000022.jpg'
     where id = '45452000-0000-4000-a000-000000000023' $$,
  '23514', null, 'R-12: 他人の行 id の video_thumbnail_path は入れられない');
select throws_ok(
  $$ update public.records
     set video_thumbnail_path = 'videos/45450000-0000-4000-a000-000000000001/records/45452000-0000-4000-a000-000000000023.mp4'
     where id = '45452000-0000-4000-a000-000000000023' $$,
  '23514', null, 'R-13: video_thumbnail_path に動画の形 (videos/ … .mp4) は入れられない');
select throws_ok(
  $$ insert into public.records (id, user_id, style_id, time, pool_type, video_path)
     values ('45452000-0000-4000-a000-000000000024', '45450000-0000-4000-a000-000000000001', 1, 33.00, 0,
             'videos/45450000-0000-4000-a000-000000000002/records/45452000-0000-4000-a000-000000000022.mp4') $$,
  '23514', null, 'R-14: INSERT でも他人の行 id の video_path は入れられない');

select public.qa_logout();

select is(
  (select row(video_path, video_thumbnail_path)::text from public.records where id = '45452000-0000-4000-a000-000000000023'),
  row(null::text, null::text)::text,
  'R-15: R-01〜R-13 の後も owner の個人記録の動画キーは null のまま');

-- =============================================================================
-- R records: 許可
-- =============================================================================
select public.qa_login_as('45450000-0000-4000-a000-000000000001');
select lives_ok(
  $$ update public.records
     set video_path = 'videos/45450000-0000-4000-a000-000000000001/records/45452000-0000-4000-a000-000000000023.mp4',
         video_thumbnail_path = 'thumbnails/45450000-0000-4000-a000-000000000001/records/45452000-0000-4000-a000-000000000023.jpg'
     where id = '45452000-0000-4000-a000-000000000023' $$,
  'R-20: 持ち主の uid と自分の行 id の形は入れられる (upload-url / confirm / timer-handoffs consume の形)');
select lives_ok(
  $$ update public.records
     set video_path = 'videos/45450000-0000-4000-a000-000000000003/records/45452000-0000-4000-a000-000000000023.mp4',
         video_thumbnail_path = 'thumbnails/45450000-0000-4000-a000-000000000003/records/45452000-0000-4000-a000-000000000023.jpg'
     where id = '45452000-0000-4000-a000-000000000023' $$,
  'R-21: uid が持ち主でなくても (管理者の uid)、自分の行 id なら入れられる (本番の 9 月の代理 confirm の形)');
select lives_ok(
  $$ update public.records set video_path = null, video_thumbnail_path = null
     where id = '45452000-0000-4000-a000-000000000023' $$,
  'R-22: null に戻せる (削除 API の DB 更新)');
select lives_ok(
  $$ insert into public.records (id, user_id, style_id, time, pool_type, video_path, video_thumbnail_path)
     values ('45452000-0000-4000-a000-000000000025', '45450000-0000-4000-a000-000000000001', 1, 33.00, 0,
             'videos/45450000-0000-4000-a000-000000000001/records/45452000-0000-4000-a000-000000000025.mp4',
             'thumbnails/45450000-0000-4000-a000-000000000001/records/45452000-0000-4000-a000-000000000025.jpg') $$,
  'R-23: INSERT でも自分の行 id の形は入れられる');
select public.qa_logout();

select is(
  (select video_path from public.records where id = '45452000-0000-4000-a000-000000000023'),
  null, 'R-24: R-22 の null 化は実際に反映されている (見せかけの成功ではない)');

-- 管理者の代理 (チーム T の owner の記録)
select public.qa_login_as('45450000-0000-4000-a000-000000000003');
select lives_ok(
  $$ update public.records
     set video_path = 'videos/45450000-0000-4000-a000-000000000001/records/45452000-0000-4000-a000-000000000021.mp4',
         video_thumbnail_path = 'thumbnails/45450000-0000-4000-a000-000000000001/records/45452000-0000-4000-a000-000000000021.jpg'
     where id = '45452000-0000-4000-a000-000000000021' $$,
  'R-25: 管理者は team-assign の形 (メンバーの uid + その行 id) を代理で入れられる');
select lives_ok(
  $$ update public.records
     set video_path = 'videos/45450000-0000-4000-a000-000000000003/records/45452000-0000-4000-a000-000000000021.mp4',
         video_thumbnail_path = 'thumbnails/45450000-0000-4000-a000-000000000003/records/45452000-0000-4000-a000-000000000021.jpg'
     where id = '45452000-0000-4000-a000-000000000021' $$,
  'R-26: 管理者は自分の uid + メンバーの行 id の形 (代理 confirm) を入れられる');
select throws_ok(
  $$ update public.records
     set video_path = 'videos/45450000-0000-4000-a000-000000000002/records/45452000-0000-4000-a000-000000000022.mp4'
     where id = '45452000-0000-4000-a000-000000000021' $$,
  '23514', null, 'R-27: 管理者の代理でも、他人の行 id の video_path は入れられない');
select public.qa_logout();

select is(
  (select video_path from public.records where id = '45452000-0000-4000-a000-000000000021'),
  'videos/45450000-0000-4000-a000-000000000003/records/45452000-0000-4000-a000-000000000021.mp4',
  'R-28: 管理者の代理の更新は反映され、R-27 の後も R-26 の値のまま');

-- =============================================================================
-- L practice_logs: 拒否
-- =============================================================================
select public.qa_login_as('45450000-0000-4000-a000-000000000001');
select throws_ok(
  $$ update public.practice_logs
     set video_path = 'videos/45450000-0000-4000-a000-000000000002/practice-logs/45454000-0000-4000-a000-000000000042.mp4'
     where id = '45454000-0000-4000-a000-000000000041' $$,
  '23514', null, 'L-01 [攻撃そのもの]: 被害者の uid と被害者のログ id の video_path は入れられない');
select throws_ok(
  $$ update public.practice_logs
     set video_path = 'videos/45450000-0000-4000-a000-000000000001/practice-logs/45454000-0000-4000-a000-000000000042.mp4'
     where id = '45454000-0000-4000-a000-000000000041' $$,
  '23514', null, 'L-02: uid が自分でも、他人のログ id の video_path は入れられない');
select throws_ok(
  $$ update public.practice_logs
     set video_path = 'videos/45450000-0000-4000-a000-000000000001/records/45454000-0000-4000-a000-000000000041.mp4'
     where id = '45454000-0000-4000-a000-000000000041' $$,
  '23514', null, 'L-03: practice_logs に records の形は入れられない');
select throws_ok(
  $$ update public.practice_logs
     set video_path = 'videos/45450000-0000-4000-a000-000000000001/practice-logs/../../45450000-0000-4000-a000-000000000002/practice-logs/45454000-0000-4000-a000-000000000042.mp4'
     where id = '45454000-0000-4000-a000-000000000041' $$,
  '23514', null, 'L-04: `..` を含む video_path は入れられない');
select throws_ok(
  $$ update public.practice_logs
     set video_thumbnail_path = 'thumbnails/45450000-0000-4000-a000-000000000002/practice-logs/45454000-0000-4000-a000-000000000042.jpg'
     where id = '45454000-0000-4000-a000-000000000041' $$,
  '23514', null, 'L-05: 他人のログ id の video_thumbnail_path は入れられない');
select throws_ok(
  $$ update public.practice_logs
     set video_path = 'videos/45450000-0000-4000-a000-000000000001/timer-handoff/45454000-0000-4000-a000-000000000041.mp4'
     where id = '45454000-0000-4000-a000-000000000041' $$,
  '23514', null, 'L-06: practice_logs に timer-handoff の形は入れられない');
select public.qa_logout();

select is(
  (select video_path from public.practice_logs where id = '45454000-0000-4000-a000-000000000041'),
  'videos/45450000-0000-4000-a000-000000000001/practice-logs/45454000-0000-4000-a000-000000000041.mp4',
  'L-07: L-01〜L-06 の後も owner のログの video_path は元のまま');

-- =============================================================================
-- L practice_logs: 許可
-- =============================================================================
select public.qa_login_as('45450000-0000-4000-a000-000000000001');
select lives_ok(
  $$ update public.practice_logs
     set video_path = 'videos/45450000-0000-4000-a000-000000000003/practice-logs/45454000-0000-4000-a000-000000000041.mp4',
         video_thumbnail_path = 'thumbnails/45450000-0000-4000-a000-000000000003/practice-logs/45454000-0000-4000-a000-000000000041.jpg'
     where id = '45454000-0000-4000-a000-000000000041' $$,
  'L-20: uid が持ち主でなくても (管理者の uid)、自分のログ id なら入れられる');
select lives_ok(
  $$ update public.practice_logs set video_path = null, video_thumbnail_path = null
     where id = '45454000-0000-4000-a000-000000000041' $$,
  'L-21: null に戻せる (削除 API の DB 更新)');
select lives_ok(
  $$ update public.practice_logs
     set video_path = 'videos/45450000-0000-4000-a000-000000000001/practice-logs/45454000-0000-4000-a000-000000000041.mp4',
         video_thumbnail_path = 'thumbnails/45450000-0000-4000-a000-000000000001/practice-logs/45454000-0000-4000-a000-000000000041.jpg'
     where id = '45454000-0000-4000-a000-000000000041' $$,
  'L-22: 持ち主の uid と自分のログ id の形は入れられる');
select public.qa_logout();

select public.qa_login_as('45450000-0000-4000-a000-000000000003');
select lives_ok(
  $$ update public.practice_logs
     set video_path = 'videos/45450000-0000-4000-a000-000000000001/practice-logs/45454000-0000-4000-a000-000000000041.mp4',
         video_thumbnail_path = 'thumbnails/45450000-0000-4000-a000-000000000001/practice-logs/45454000-0000-4000-a000-000000000041.jpg'
     where id = '45454000-0000-4000-a000-000000000041' $$,
  'L-23: 管理者は team-assign の形 (メンバーの uid + そのログ id) を代理で入れられる');
select throws_ok(
  $$ update public.practice_logs
     set video_path = 'videos/45450000-0000-4000-a000-000000000002/practice-logs/45454000-0000-4000-a000-000000000042.mp4'
     where id = '45454000-0000-4000-a000-000000000041' $$,
  '23514', null, 'L-24: 管理者の代理でも、他人のログ id の video_path は入れられない');
select public.qa_logout();

select is(
  (select row(video_path, video_thumbnail_path)::text from public.practice_logs where id = '45454000-0000-4000-a000-000000000041'),
  row('videos/45450000-0000-4000-a000-000000000001/practice-logs/45454000-0000-4000-a000-000000000041.mp4',
      'thumbnails/45450000-0000-4000-a000-000000000001/practice-logs/45454000-0000-4000-a000-000000000041.jpg')::text,
  'L-25: 許可された更新は反映され、L-24 の後も L-23 の値のまま');

-- 被害者の行は一切変わっていない
select is(
  (select video_path from public.records where id = '45452000-0000-4000-a000-000000000022'),
  'videos/45450000-0000-4000-a000-000000000002/records/45452000-0000-4000-a000-000000000022.mp4',
  'Z-01: 被害者の記録の video_path は変わっていない');
select is(
  (select video_path from public.practice_logs where id = '45454000-0000-4000-a000-000000000042'),
  'videos/45450000-0000-4000-a000-000000000002/practice-logs/45454000-0000-4000-a000-000000000042.mp4',
  'Z-02: 被害者のログの video_path は変わっていない');

-- 空文字 '' は「動画なし」として許す
select public.qa_login_as('45450000-0000-4000-a000-000000000001');
select lives_ok(
  $$ update public.records set video_path = '', video_thumbnail_path = '' where id = '45452000-0000-4000-a000-000000000023' $$,
  'E-01: records の動画キーに空文字を入れられる (動画なし)');
select lives_ok(
  $$ update public.practice_logs set video_path = '', video_thumbnail_path = '' where id = '45454000-0000-4000-a000-000000000041' $$,
  'E-02: practice_logs の動画キーに空文字を入れられる (動画なし)');
select public.qa_logout();

select * from finish();
rollback;
