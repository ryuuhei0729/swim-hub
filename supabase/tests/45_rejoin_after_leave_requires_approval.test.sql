-- =============================================================================
-- pgTAP: 自分で脱退した人の再参加を承認制にする (Sprint Contract「脱退した人の再参加を承認制にする」2026-12-14)
--
--   A  自己脱退した一般メンバーが招待コードで再参加すると、承認待ち (pending / 非アクティブ / user /
--      left_at NULL / removed_at NULL / joined_at = 今日) に戻る。泳者区分とグループ所属は引き継ぐ
--   B  自己脱退した元管理者の再参加も一般メンバーの承認待ち (管理者に戻らない)
--   C  reactivate_own_membership では誰も復帰できない (自己脱退者・承認待ちに戻った人とも)
--   D  承認待ちに戻った元メンバーからは、チームの練習・大会・出欠・他メンバー・お知らせ・
--      グループ・ランキングが見えず、teams の行 (と招待コード) だけ見える (新規の申請と同じ)
--   E  管理者の承認 (アプリの approve() と同じ UPDATE) で approved / 現役 / user に戻り、
--      チームの内容がまた見える。元管理者も user のまま
--   F  再参加・承認の前後で、本人の練習ログ・記録・エントリー・出欠の行は消えない
--
-- 除名・却下された人の再申請 (承認待ち) は 02 の H-1・H-2 と 29 の B-7〜B-13、
-- 現役の再申請エラーは 02 の H-3、承認待ちの重複申請エラーは 02 の G-3・G-4 で確かめる。
--
-- 補足 (D): practices の SELECT ポリシーには has_own_practice_log (自分のログが付いた練習は見える。
-- 退会者が自分の履歴を見るための枝) がある。この枝は今回の変更の対象外なので、D-1 は
-- 「本人のログが付いていないチーム練習」が見えないことだけを確かめる。
--
-- 実行: bash supabase/tests/fixtures/run_pgtap.sh 45 (全フィクスチャは rollback で消える)。
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;

select plan(40);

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
--   01 チーム T の管理者 (承認する人。脱退しない)
--   02 T の一般メンバー M (非泳者・グループ所属あり。練習ログ・記録・エントリー・出欠を持つ。自分で脱退して再参加する)
--   03 T の管理者 X (自分で脱退して再参加する元管理者)
--   04 T の一般メンバー O (現役のまま。M から見えてはいけない他メンバー)
--   05 T の一般メンバー L (自分で脱退し、reactivate_own_membership だけを試す)
--
--   P1 T のチーム練習 (M のログあり)   P2 T のチーム練習 (M のログ無し)   C1 T の大会
--   R1 M の T の大会記録   R2 M の個人の記録   E1 M の C1 へのエントリー
--   出欠: M の P1・P2・C1 の行、O の P2 の行   お知らせ: T の公開中のお知らせ 1 件
--   グループ: T の G1 に M が所属
-- -----------------------------------------------------------------------------
insert into auth.users (id, email)
select ('45450000-0000-4000-a000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'qa-rj-' || n || '@example.test'
from generate_series(1, 5) n;

insert into public.users (id, name)
select id, email from auth.users where email like 'qa-rj-%@example.test'
on conflict (id) do nothing;

insert into public.teams (id, name, invite_code, created_by) values
  ('45451000-0000-4000-a000-000000000001', 'QA RJ T', 'QA-RJ-T', '45450000-0000-4000-a000-000000000001');

insert into public.team_memberships (team_id, user_id, role, status, is_active, joined_at, left_at, is_swimmer) values
  ('45451000-0000-4000-a000-000000000001', '45450000-0000-4000-a000-000000000001', 'admin', 'approved', true, '2026-01-01', null, true),
  ('45451000-0000-4000-a000-000000000001', '45450000-0000-4000-a000-000000000002', 'user',  'approved', true, '2026-01-01', null, false),
  ('45451000-0000-4000-a000-000000000001', '45450000-0000-4000-a000-000000000003', 'admin', 'approved', true, '2026-01-01', null, true),
  ('45451000-0000-4000-a000-000000000001', '45450000-0000-4000-a000-000000000004', 'user',  'approved', true, '2026-01-01', null, true),
  ('45451000-0000-4000-a000-000000000001', '45450000-0000-4000-a000-000000000005', 'user',  'approved', true, '2026-01-01', null, true);

insert into public.practices (id, user_id, team_id, title, date) values
  ('45452000-0000-4000-a000-000000000001', '45450000-0000-4000-a000-000000000001', '45451000-0000-4000-a000-000000000001', 'QA RJ 練習1', '2026-11-01'),
  ('45452000-0000-4000-a000-000000000002', '45450000-0000-4000-a000-000000000001', '45451000-0000-4000-a000-000000000001', 'QA RJ 練習2', '2026-11-02');

insert into public.competitions (id, user_id, title, date, pool_type, team_id, created_by) values
  ('45453000-0000-4000-a000-000000000001', '45450000-0000-4000-a000-000000000001', 'QA RJ 大会1', '2026-11-10', 1,
   '45451000-0000-4000-a000-000000000001', '45450000-0000-4000-a000-000000000001');

-- 作成時のトリガが現役メンバーの出欠行を作るので、前提をはっきりさせるため作り直す
delete from public.team_attendance
where practice_id in ('45452000-0000-4000-a000-000000000001', '45452000-0000-4000-a000-000000000002')
   or competition_id = '45453000-0000-4000-a000-000000000001';
insert into public.team_attendance (user_id, practice_id, competition_id, status) values
  ('45450000-0000-4000-a000-000000000002', '45452000-0000-4000-a000-000000000001', null, 'present'),
  ('45450000-0000-4000-a000-000000000002', '45452000-0000-4000-a000-000000000002', null, 'present'),
  ('45450000-0000-4000-a000-000000000002', null, '45453000-0000-4000-a000-000000000001', 'present'),
  ('45450000-0000-4000-a000-000000000004', '45452000-0000-4000-a000-000000000002', null, 'present');

insert into public.practice_logs (id, user_id, practice_id, style, rep_count, set_count, distance) values
  ('45454000-0000-4000-a000-000000000001', '45450000-0000-4000-a000-000000000002', '45452000-0000-4000-a000-000000000001', 'Fr', 1, 1, 50),
  ('45454000-0000-4000-a000-000000000002', '45450000-0000-4000-a000-000000000002', '45452000-0000-4000-a000-000000000001', 'Ba', 1, 1, 50);

insert into public.records (id, user_id, competition_id, team_id, style_id, time, pool_type) values
  ('45455000-0000-4000-a000-000000000001', '45450000-0000-4000-a000-000000000002', '45453000-0000-4000-a000-000000000001',
   '45451000-0000-4000-a000-000000000001', 3, 60.00, 1),
  ('45455000-0000-4000-a000-000000000002', '45450000-0000-4000-a000-000000000002', null, null, 3, 61.00, 0);

insert into public.entries (id, team_id, competition_id, user_id, style_id, entry_time) values
  ('45456000-0000-4000-a000-000000000001', '45451000-0000-4000-a000-000000000001', '45453000-0000-4000-a000-000000000001',
   '45450000-0000-4000-a000-000000000002', 3, 60.00);

insert into public.announcements (id, team_id, title, content, created_by, is_published) values
  ('45457000-0000-4000-a000-000000000001', '45451000-0000-4000-a000-000000000001', 'QA RJ お知らせ', '本文',
   '45450000-0000-4000-a000-000000000001', true);

insert into public.team_groups (id, team_id, name, created_by) values
  ('45458000-0000-4000-a000-000000000001', '45451000-0000-4000-a000-000000000001', 'QA RJ G1', '45450000-0000-4000-a000-000000000001');
insert into public.team_group_memberships (team_group_id, user_id, assigned_by) values
  ('45458000-0000-4000-a000-000000000001', '45450000-0000-4000-a000-000000000002', '45450000-0000-4000-a000-000000000001');

-- 本人の行数の控え (F で比べる)。pg_temp は rollback で消える
create table pg_temp.qa_rj_counts as
select
  (select count(*) from public.practice_logs where user_id = '45450000-0000-4000-a000-000000000002') as logs,
  (select count(*) from public.records       where user_id = '45450000-0000-4000-a000-000000000002') as recs,
  (select count(*) from public.entries       where user_id = '45450000-0000-4000-a000-000000000002') as ents,
  (select count(*) from public.team_attendance where user_id = '45450000-0000-4000-a000-000000000002') as atts;

create function pg_temp.qa_rj_current_counts() returns text language sql as $$
  select row(
    (select count(*) from public.practice_logs where user_id = '45450000-0000-4000-a000-000000000002'),
    (select count(*) from public.records       where user_id = '45450000-0000-4000-a000-000000000002'),
    (select count(*) from public.entries       where user_id = '45450000-0000-4000-a000-000000000002'),
    (select count(*) from public.team_attendance where user_id = '45450000-0000-4000-a000-000000000002'))::text
$$;

select is((select row(logs, recs, ents, atts)::text from pg_temp.qa_rj_counts), row(2, 2, 1, 3)::text,
  'F-0: 前提: M は練習ログ 2・記録 2・エントリー 1・出欠 3 行を持つ');

-- =============================================================================
-- A. 自己脱退 (アプリの leave() と同じ UPDATE) → 招待コードで再参加 → 承認待ち
-- =============================================================================
select public.qa_login_as('45450000-0000-4000-a000-000000000002');
select lives_ok(
  $$ update public.team_memberships set is_active = false, left_at = current_date
     where team_id = '45451000-0000-4000-a000-000000000001' and user_id = '45450000-0000-4000-a000-000000000002' $$,
  'A-0: 前提: 一般メンバーは自分で脱退できる');
select public.qa_logout();

select is(
  (select row(status, is_active, removed_at is null)::text from public.team_memberships
    where team_id = '45451000-0000-4000-a000-000000000001' and user_id = '45450000-0000-4000-a000-000000000002'),
  row('approved', false, true)::text,
  'A-0b: 前提: 自己脱退の行は approved / 非アクティブ / removed_at 無し (除名と区別される)');

select public.qa_login_as('45450000-0000-4000-a000-000000000002');
select is((public.request_join_team('QA-RJ-T')->>'success')::boolean, true,
  'A-1: 自己脱退した一般メンバーは招待コードで参加を申請できる');
select public.qa_logout();

select is(
  (select row(status, is_active, role, left_at is null, joined_at = current_date, removed_at is null)::text
     from public.team_memberships
    where team_id = '45451000-0000-4000-a000-000000000001' and user_id = '45450000-0000-4000-a000-000000000002'),
  row('pending', false, 'user', true, true, true)::text,
  'A-2: 再参加した自己脱退者は pending / 非アクティブ / user / left_at NULL / joined_at = 今日 / removed_at NULL になる');

select is(
  (select count(*)::int from public.team_memberships
    where team_id = '45451000-0000-4000-a000-000000000001' and user_id = '45450000-0000-4000-a000-000000000002'),
  1, 'A-3: 再参加で行は増えない (同じ行を承認待ちに戻す)');

select is(
  (select is_swimmer from public.team_memberships
    where team_id = '45451000-0000-4000-a000-000000000001' and user_id = '45450000-0000-4000-a000-000000000002'),
  false, 'A-4: 泳者区分 (is_swimmer=false) は再参加でも引き継ぐ');

select ok(exists (select 1 from public.team_group_memberships
                   where team_group_id = '45458000-0000-4000-a000-000000000001'
                     and user_id = '45450000-0000-4000-a000-000000000002'),
  'A-5: グループ所属は再参加でも消えない');

-- 承認待ちの重複申請は今までどおりエラー (承認待ちに戻った後の 2 回目)
select public.qa_login_as('45450000-0000-4000-a000-000000000002');
select is(public.request_join_team('QA-RJ-T')->>'error', '既に参加申請中です。承認をお待ちください',
  'A-6: 承認待ちに戻った人がもう一度申請すると、承認待ちの重複申請エラーになる');
select public.qa_logout();

-- =============================================================================
-- B. 元管理者の自己脱退 → 再参加 (管理者に戻らない)
-- =============================================================================
select public.qa_login_as('45450000-0000-4000-a000-000000000003');
select lives_ok(
  $$ update public.team_memberships set is_active = false, left_at = current_date
     where team_id = '45451000-0000-4000-a000-000000000001' and user_id = '45450000-0000-4000-a000-000000000003' $$,
  'B-0: 前提: 管理者は (他に管理者がいれば) 自分で脱退できる');

-- C-3: 脱退直後の元管理者も reactivate では戻れない
select is((public.reactivate_own_membership('45451000-0000-4000-a000-000000000001')->>'success')::boolean, false,
  'C-3: 自己脱退した元管理者は reactivate_own_membership で復帰できない');
select public.qa_logout();
select is(
  (select row(role, status, is_active)::text from public.team_memberships
    where team_id = '45451000-0000-4000-a000-000000000001' and user_id = '45450000-0000-4000-a000-000000000003'),
  row('admin', 'approved', false)::text,
  'C-4: C-3 の後も元管理者の行は非アクティブのまま (管理者として現役に戻っていない)');

select public.qa_login_as('45450000-0000-4000-a000-000000000003');
select is(public.request_join_team('QA-RJ-T')->'membership'->>'status', 'pending',
  'B-1: 自己脱退した元管理者が再参加すると、戻り値の membership は pending');
select public.qa_logout();

select is(
  (select row(role, status, is_active, left_at is null, joined_at = current_date, removed_at is null)::text
     from public.team_memberships
    where team_id = '45451000-0000-4000-a000-000000000001' and user_id = '45450000-0000-4000-a000-000000000003'),
  row('user', 'pending', false, true, true, true)::text,
  'B-2: 元管理者の再参加は一般メンバー (user) の承認待ち (管理者に戻らない)');

select public.qa_login_as('45450000-0000-4000-a000-000000000003');
select ok(not public.is_team_admin('45451000-0000-4000-a000-000000000001', '45450000-0000-4000-a000-000000000003'),
  'B-3: 承認待ちの元管理者は is_team_admin にならない');
select public.qa_logout();

-- =============================================================================
-- C. reactivate_own_membership では誰も復帰できない
-- =============================================================================
select public.qa_login_as('45450000-0000-4000-a000-000000000005');
update public.team_memberships set is_active = false, left_at = current_date
where team_id = '45451000-0000-4000-a000-000000000001' and user_id = '45450000-0000-4000-a000-000000000005';
select is((public.reactivate_own_membership('45451000-0000-4000-a000-000000000001')->>'success')::boolean, false,
  'C-1: 自己脱退した一般メンバーは reactivate_own_membership で復帰できない');
select isnt(public.reactivate_own_membership('45451000-0000-4000-a000-000000000001')->>'error', null,
  'C-1b: reactivate_own_membership は success=false と error の文を返す (例外にしない)');
select public.qa_logout();
select is(
  (select row(status, is_active, left_at is not null)::text from public.team_memberships
    where team_id = '45451000-0000-4000-a000-000000000001' and user_id = '45450000-0000-4000-a000-000000000005'),
  row('approved', false, true)::text,
  'C-2: C-1 の後も自己脱退者の行は非アクティブ・left_at ありのまま');

-- 承認待ちに戻った M も reactivate では戻れない (従来から)
select public.qa_login_as('45450000-0000-4000-a000-000000000002');
select is((public.reactivate_own_membership('45451000-0000-4000-a000-000000000001')->>'success')::boolean, false,
  'C-5: 承認待ちに戻った人も reactivate_own_membership で復帰できない');
select public.qa_logout();

-- =============================================================================
-- D. 承認待ちに戻った M から見えるもの
-- =============================================================================
select public.qa_login_as('45450000-0000-4000-a000-000000000002');

select is((select count(*)::int from public.teams where id = '45451000-0000-4000-a000-000000000001'), 1,
  'D-0: 承認待ちに戻った人は teams の行を読める (新規の申請と同じ)');
select is(public.get_invite_code_by_team_id('45451000-0000-4000-a000-000000000001'), 'QA-RJ-T',
  'D-0b: 承認待ちに戻った人は招待コードを取れる');
select is((select count(*)::int from public.practices
            where team_id = '45451000-0000-4000-a000-000000000001'
              and id = '45452000-0000-4000-a000-000000000002'), 0,
  'D-1: 承認待ちに戻った人には、本人のログが付いていないチーム練習が見えない');
select is((select count(*)::int from public.competitions where team_id = '45451000-0000-4000-a000-000000000001'), 0,
  'D-2: 承認待ちに戻った人にはチームの大会が見えない');
select is((select count(*)::int from public.team_attendance
            where practice_id in ('45452000-0000-4000-a000-000000000001', '45452000-0000-4000-a000-000000000002')
               or competition_id = '45453000-0000-4000-a000-000000000001'), 0,
  'D-3: 承認待ちに戻った人にはチームの出欠 (自分の行も他人の行も) が見えない');
select is((select count(*)::int from public.team_memberships
            where team_id = '45451000-0000-4000-a000-000000000001'
              and user_id <> '45450000-0000-4000-a000-000000000002'), 0,
  'D-4: 承認待ちに戻った人には他のメンバーの team_memberships が見えない');
select is((select count(*)::int from public.team_memberships
            where team_id = '45451000-0000-4000-a000-000000000001'
              and user_id = '45450000-0000-4000-a000-000000000002'), 1,
  'D-4b: 自分の team_memberships の行は見える (承認待ちの画面を出すため)');
select is((select count(*)::int from public.announcements where team_id = '45451000-0000-4000-a000-000000000001'), 0,
  'D-5: 承認待ちに戻った人にはチームのお知らせが見えない');
select is((select count(*)::int from public.team_groups where team_id = '45451000-0000-4000-a000-000000000001'), 0,
  'D-6: 承認待ちに戻った人にはチームのグループが見えない');
select is((select count(*)::int from public.entries where team_id = '45451000-0000-4000-a000-000000000001'), 0,
  'D-7: 承認待ちに戻った人にはチームのエントリーが見えない');
select throws_ok(
  $$ select * from public.get_team_record_rankings(
       '45451000-0000-4000-a000-000000000001'::uuid, 'teamCompetitions', 3, 1::smallint) $$,
  'P0001', null,
  'D-8: 承認待ちに戻った人はチームのランキングを取れない');
select ok(not public.is_team_member('45451000-0000-4000-a000-000000000001', '45450000-0000-4000-a000-000000000002'),
  'D-9: 承認待ちに戻った人は is_team_member にならない');

select public.qa_logout();

-- =============================================================================
-- E. 管理者の承認 (アプリの approve() と同じ UPDATE)
-- =============================================================================
select public.qa_login_as('45450000-0000-4000-a000-000000000001');
select lives_ok(
  $$ update public.team_memberships set status = 'approved', is_active = true, joined_at = current_date, left_at = null
     where team_id = '45451000-0000-4000-a000-000000000001'
       and user_id in ('45450000-0000-4000-a000-000000000002', '45450000-0000-4000-a000-000000000003')
       and status = 'pending' $$,
  'E-0: 管理者は再参加の申請を承認できる');
select public.qa_logout();

select is(
  (select row(status, is_active, role, left_at is null)::text from public.team_memberships
    where team_id = '45451000-0000-4000-a000-000000000001' and user_id = '45450000-0000-4000-a000-000000000002'),
  row('approved', true, 'user', true)::text,
  'E-1: 承認後の一般メンバーは approved / 現役 / user');
select is(
  (select row(status, is_active, role)::text from public.team_memberships
    where team_id = '45451000-0000-4000-a000-000000000001' and user_id = '45450000-0000-4000-a000-000000000003'),
  row('approved', true, 'user')::text,
  'E-2: 承認後の元管理者も一般メンバー (user) のまま (管理者に戻らない)');
select is(
  (select is_swimmer from public.team_memberships
    where team_id = '45451000-0000-4000-a000-000000000001' and user_id = '45450000-0000-4000-a000-000000000002'),
  false, 'E-3: 承認後も泳者区分は引き継いだまま');

select public.qa_login_as('45450000-0000-4000-a000-000000000002');
select is((select count(*)::int from public.practices where team_id = '45451000-0000-4000-a000-000000000001'), 2,
  'E-4: 承認後はチームの練習がまた見える');
select is((select count(*)::int from public.practice_logs
            where user_id = '45450000-0000-4000-a000-000000000002'
              and practice_id = '45452000-0000-4000-a000-000000000001'), 2,
  'E-5: 承認後は過去の自分の練習ログが今までどおり見える');
select is((select count(*)::int from public.team_attendance where user_id = '45450000-0000-4000-a000-000000000002'), 3,
  'E-6: 承認後は過去の自分の出欠が今までどおり見える');
select is((select count(*)::int from public.records where user_id = '45450000-0000-4000-a000-000000000002'), 2,
  'E-7: 承認後は過去の自分の記録が今までどおり見える');
select public.qa_logout();

-- =============================================================================
-- F. 再参加・承認の前後で本人のデータは消えない
-- =============================================================================
select is(pg_temp.qa_rj_current_counts(),
  (select row(logs, recs, ents, atts)::text from pg_temp.qa_rj_counts),
  'F-1: 脱退・再参加・承認の後も、本人の練習ログ・記録・エントリー・出欠の行数は変わらない');

select * from finish();
rollback;
