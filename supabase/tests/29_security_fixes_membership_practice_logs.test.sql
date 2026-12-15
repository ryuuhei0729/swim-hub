-- =============================================================================
-- pgTAP: 11/28〜29 の総点検で見つかった S1〜S5 の修正 (20261202000001_security_fixes_membership_practice_logs)
--
--   A (S1) チームの作成者が、他人を任意の role でチームに入れられない / guardian は運用者だけが作れる /
--          team_id・user_id を書き換えられない
--   B (S2) 除名されたメンバー (作成者を含む) が承認なしで復帰できない・権限を取り戻せない。
--          自分で退会した人も reactivate_own_membership では戻れない (2026-12-14 から。再参加は承認制、48 番)
--   C (S3) replace_practice_logs: チーム練習は現役の管理者だけ / 個人練習では他人のログを消さない /
--          保護者名義・見えないタグを入れない
--   D (S4) Free の件数上限 (タイム18件/ログ、スプリット3件/記録) をサーバーで守る。上限は入力者の Premium で決まる (代理入力も同じ)
--   E (S5) 他人名義のログ・タイム、見えないタグを付けられない
--
-- 実行: `supabase test db` または psql で直接 (全フィクスチャは rollback で消える)。
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;

select plan(84);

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
-- フィクスチャ (2929....-...-0000000000NN)
--   01 チーム T の作成者・管理者      02 T の一般メンバー (Free)     03 どのチームにも入っていない人
--   04 T の一般メンバー (以前に T のチーム練習を作った)            05 T を退会した元メンバー (チーム練習を作った)
--   06 T の保護者アカウント             07 Premium の利用者            08 他人 (タグの持ち主)
--   09 チーム R の作成者 (もう1人の管理者 10 に除名される)          10 R の管理者      11 R の一般メンバー (自分で退会する)
-- -----------------------------------------------------------------------------
insert into auth.users (id, email)
select ('29290000-0000-4000-a000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'qa-sf-' || n || '@example.test'
from generate_series(1, 11) n;

insert into public.users (id, name)
select id, email from auth.users where email like 'qa-sf-%@example.test'
on conflict (id) do nothing;

update public.user_subscriptions set plan = 'premium', status = 'active', premium_expires_at = null
where id = '29290000-0000-4000-a000-000000000007';

insert into public.teams (id, name, invite_code, created_by) values
  ('29291000-0000-4000-a000-000000000001', 'QA SF T', 'QA-SF-T', '29290000-0000-4000-a000-000000000001'),
  ('29291000-0000-4000-a000-000000000002', 'QA SF R', 'QA-SF-R', '29290000-0000-4000-a000-000000000009');

insert into public.team_memberships (team_id, user_id, role, status, is_active, joined_at, left_at, is_swimmer) values
  ('29291000-0000-4000-a000-000000000001', '29290000-0000-4000-a000-000000000001', 'admin',    'approved', true,  '2026-01-01', null, true),
  ('29291000-0000-4000-a000-000000000001', '29290000-0000-4000-a000-000000000002', 'user',     'approved', true,  '2026-01-01', null, true),
  ('29291000-0000-4000-a000-000000000001', '29290000-0000-4000-a000-000000000004', 'user',     'approved', true,  '2026-01-01', null, true),
  ('29291000-0000-4000-a000-000000000001', '29290000-0000-4000-a000-000000000005', 'user',     'approved', false, '2026-01-01', '2026-06-01', true),
  ('29291000-0000-4000-a000-000000000002', '29290000-0000-4000-a000-000000000009', 'admin',    'approved', true,  '2026-01-01', null, true),
  ('29291000-0000-4000-a000-000000000002', '29290000-0000-4000-a000-000000000010', 'admin',    'approved', true,  '2026-01-01', null, true),
  ('29291000-0000-4000-a000-000000000002', '29290000-0000-4000-a000-000000000011', 'user',     'approved', true,  '2026-01-01', null, true);

-- 練習 (チーム練習は、一般メンバーも作れた 20261130 より前に作られたものを想定して直接入れる)
--   P1 T のチーム練習・作成者 04 (一般メンバー)   P2 T のチーム練習・作成者 05 (元メンバー)
--   P3 T のチーム練習・作成者 01 (管理者)         P4 02 の個人練習
--   P5 01 の個人練習 (チーム削除で個人練習になった元チーム練習。02 のログが残っている)
--   P7 07 (Premium) の個人練習
insert into public.practices (id, user_id, team_id, date) values
  ('29292000-0000-4000-a000-000000000001', '29290000-0000-4000-a000-000000000004', '29291000-0000-4000-a000-000000000001', '2026-11-01'),
  ('29292000-0000-4000-a000-000000000002', '29290000-0000-4000-a000-000000000005', '29291000-0000-4000-a000-000000000001', '2026-11-02'),
  ('29292000-0000-4000-a000-000000000003', '29290000-0000-4000-a000-000000000001', '29291000-0000-4000-a000-000000000001', '2026-11-03'),
  ('29292000-0000-4000-a000-000000000004', '29290000-0000-4000-a000-000000000002', null, '2026-11-04'),
  ('29292000-0000-4000-a000-000000000005', '29290000-0000-4000-a000-000000000001', null, '2026-11-05'),
  ('29292000-0000-4000-a000-000000000007', '29290000-0000-4000-a000-000000000007', null, '2026-11-07');

insert into public.practice_logs (id, user_id, practice_id, style, rep_count, set_count, distance) values
  ('29293000-0000-4000-a000-000000000011', '29290000-0000-4000-a000-000000000004', '29292000-0000-4000-a000-000000000001', 'Fr', 1, 1, 50),
  ('29293000-0000-4000-a000-000000000012', '29290000-0000-4000-a000-000000000002', '29292000-0000-4000-a000-000000000001', 'Fr', 1, 1, 50),
  ('29293000-0000-4000-a000-000000000022', '29290000-0000-4000-a000-000000000002', '29292000-0000-4000-a000-000000000002', 'Fr', 1, 1, 50),
  ('29293000-0000-4000-a000-000000000041', '29290000-0000-4000-a000-000000000002', '29292000-0000-4000-a000-000000000004', 'Fr', 1, 1, 50),
  ('29293000-0000-4000-a000-000000000042', '29290000-0000-4000-a000-000000000002', '29292000-0000-4000-a000-000000000004', 'Fr', 1, 1, 50),
  ('29293000-0000-4000-a000-000000000051', '29290000-0000-4000-a000-000000000001', '29292000-0000-4000-a000-000000000005', 'Fr', 1, 1, 50),
  ('29293000-0000-4000-a000-000000000052', '29290000-0000-4000-a000-000000000002', '29292000-0000-4000-a000-000000000005', 'Fr', 1, 1, 50),
  ('29293000-0000-4000-a000-000000000071', '29290000-0000-4000-a000-000000000007', '29292000-0000-4000-a000-000000000007', 'Fr', 1, 1, 50);

-- タグ: 01 のタグ / 02 のタグ (T のチーム練習のログに付いていて、T のメンバーから見える) / 08 のタグ (誰からも見えない)
insert into public.practice_tags (id, user_id, name, color) values
  ('29294000-0000-4000-a000-000000000001', '29290000-0000-4000-a000-000000000001', 'qa-tag-01', '#111111'),
  ('29294000-0000-4000-a000-000000000002', '29290000-0000-4000-a000-000000000002', 'qa-tag-02', '#222222'),
  ('29294000-0000-4000-a000-000000000008', '29290000-0000-4000-a000-000000000008', 'qa-tag-08', '#888888');
insert into public.practice_log_tags (practice_log_id, practice_tag_id) values
  ('29293000-0000-4000-a000-000000000012', '29294000-0000-4000-a000-000000000002');

-- 記録 (スプリットの上限): 100m自由形 (ゴール = 100m)。02 (Free) の記録 / 07 (Premium) の記録
insert into public.records (id, user_id, style_id, time, pool_type) values
  ('29295000-0000-4000-a000-000000000002', '29290000-0000-4000-a000-000000000002', 3, 60.00, 0),
  ('29295000-0000-4000-a000-000000000007', '29290000-0000-4000-a000-000000000007', 3, 60.00, 0);
-- 02 の個人の記録で「引き継ぎあり」(is_relaying) の印を付けたもの (利用者が付けられる印なので、上限は個人と同じ)
-- 01 (Free の管理者) 自身の、チーム T の大会記録 / 02 (メンバー) の、チーム T の大会記録 (管理者の代理入力の対象)
insert into public.records (id, user_id, style_id, time, pool_type, is_relaying, team_id) values
  ('29295000-0000-4000-a000-000000000012', '29290000-0000-4000-a000-000000000002', 3, 55.00, 0, true, null),
  ('29295000-0000-4000-a000-000000000011', '29290000-0000-4000-a000-000000000001', 3, 55.00, 0, false, '29291000-0000-4000-a000-000000000001'),
  ('29295000-0000-4000-a000-000000000013', '29290000-0000-4000-a000-000000000002', 3, 55.00, 0, false, '29291000-0000-4000-a000-000000000001');

create function pg_temp.qa_log(p_user uuid, p_tags jsonb default '[]'::jsonb, p_times integer default 0) returns jsonb language sql as $$
  select jsonb_build_object(
    'user_id', p_user, 'style', 'Br', 'swim_category', 'Swim', 'rep_count', greatest(p_times, 1), 'set_count', 1, 'distance', 100,
    'tag_ids', p_tags,
    'practice_times', coalesce((select jsonb_agg(jsonb_build_object('set_number', 1, 'rep_number', n, 'time', 30 + n))
                                from generate_series(1, p_times) n), '[]'::jsonb))
$$;

-- =============================================================================
-- A (S1) team_memberships の INSERT / role / user_id
-- =============================================================================
select public.qa_login_as('29290000-0000-4000-a000-000000000001');
select throws_ok(
  $$ insert into public.team_memberships (team_id, user_id, role, status, is_active, is_swimmer)
     values ('29291000-0000-4000-a000-000000000001', '29290000-0000-4000-a000-000000000003', 'guardian', 'approved', true, false) $$,
  '42501', null, 'A-1: 作成者でも、他人を保護者としてチームに入れられない');
select throws_ok(
  $$ insert into public.team_memberships (team_id, user_id, role, status, is_active)
     values ('29291000-0000-4000-a000-000000000001', '29290000-0000-4000-a000-000000000003', 'user', 'approved', true) $$,
  '42501', null, 'A-2: 作成者でも、他人を一般メンバーとして勝手にチームに入れられない');
select throws_ok(
  $$ insert into public.team_memberships (team_id, user_id, role, status, is_active)
     values ('29291000-0000-4000-a000-000000000001', '29290000-0000-4000-a000-000000000003', 'admin', 'approved', true) $$,
  '42501', null, 'A-2b: 作成者でも、他人を管理者として勝手にチームに入れられない');
select throws_ok(
  $$ update public.team_memberships set role = 'guardian', is_swimmer = false
     where team_id = '29291000-0000-4000-a000-000000000001' and user_id = '29290000-0000-4000-a000-000000000002' $$,
  '42501', null, 'A-3: 管理者でも、メンバーを保護者に変えられない');
select throws_ok(
  $$ update public.team_memberships set user_id = '29290000-0000-4000-a000-000000000003'
     where team_id = '29291000-0000-4000-a000-000000000001' and user_id = '29290000-0000-4000-a000-000000000002' $$,
  '23514', null, 'A-4: 管理者でも、既存のメンバーシップの user_id を書き換えられない');
select public.qa_logout();

select ok(not public.is_guardian_user('29290000-0000-4000-a000-000000000003'),
  'A-5: A-1 の攻撃を受けた人は保護者になっていない');

-- チーム作成 (アプリの createTeam と同じ手順) は今までどおり通る
select public.qa_login_as('29290000-0000-4000-a000-000000000003');
select lives_ok(
  $$ insert into public.teams (id, name, invite_code, created_by)
     values ('29291000-0000-4000-a000-000000000003', 'QA SF New', 'QA-SF-NEW', '29290000-0000-4000-a000-000000000003') $$,
  'A-6: 誰でもチームを作れる');
select lives_ok(
  $$ insert into public.team_memberships (team_id, user_id, role, status, is_active, joined_at)
     values ('29291000-0000-4000-a000-000000000003', '29290000-0000-4000-a000-000000000003', 'admin', 'approved', true, current_date) $$,
  'A-7: チームを作った本人は、自分を管理者として入れられる (createTeam)');
select public.qa_logout();

-- 作成者の行が消された後に、作成者が自分を管理者として入れ直すことはできない
insert into public.team_memberships (team_id, user_id, role, status, is_active)
values ('29291000-0000-4000-a000-000000000003', '29290000-0000-4000-a000-000000000008', 'admin', 'approved', true);
delete from public.team_memberships
where team_id = '29291000-0000-4000-a000-000000000003' and user_id = '29290000-0000-4000-a000-000000000003';
select public.qa_login_as('29290000-0000-4000-a000-000000000003');
select throws_ok(
  $$ insert into public.team_memberships (team_id, user_id, role, status, is_active)
     values ('29291000-0000-4000-a000-000000000003', '29290000-0000-4000-a000-000000000003', 'admin', 'approved', true) $$,
  '42501', null, 'A-8: メンバーがいるチームには、作成者でも自分を管理者として入れ直せない');
select public.qa_logout();

-- 運用者 (auth.uid() が無い) は保護者アカウントを作れる
select lives_ok(
  $$ insert into public.team_memberships (team_id, user_id, role, status, is_active, joined_at, is_swimmer)
     values ('29291000-0000-4000-a000-000000000001', '29290000-0000-4000-a000-000000000006', 'guardian', 'approved', true, '2026-01-01', false) $$,
  'A-9: 運用者は保護者アカウントのメンバーシップを作れる');

-- =============================================================================
-- B (S2) 除名と自己退会
-- =============================================================================
-- 10 (管理者) が 09 (作成者・管理者) を除名する (アプリの remove() と同じ UPDATE)
select public.qa_login_as('29290000-0000-4000-a000-000000000010');
update public.team_memberships set is_active = false, left_at = current_date
where team_id = '29291000-0000-4000-a000-000000000002' and user_id = '29290000-0000-4000-a000-000000000009';
select public.qa_logout();

select isnt(
  (select removed_at from public.team_memberships
    where team_id = '29291000-0000-4000-a000-000000000002' and user_id = '29290000-0000-4000-a000-000000000009'),
  null, 'B-1: 管理者が他のメンバーを非アクティブにすると、除名として removed_at が付く');

select public.qa_login_as('29290000-0000-4000-a000-000000000009');
select is((public.reactivate_own_membership('29291000-0000-4000-a000-000000000002')->>'success')::boolean, false,
  'B-2: 除名された人は reactivate_own_membership で復帰できない');
select throws_ok(
  $$ update public.team_memberships set is_active = true, left_at = null
     where team_id = '29291000-0000-4000-a000-000000000002' and user_id = '29290000-0000-4000-a000-000000000009' $$,
  '42501', null, 'B-3: 除名された作成者は、自分の行を現役に戻せない');
update public.teams set name = 'hijacked' where id = '29291000-0000-4000-a000-000000000002';
delete from public.team_memberships
where team_id = '29291000-0000-4000-a000-000000000002' and user_id = '29290000-0000-4000-a000-000000000010';
select public.qa_logout();

select is((select name from public.teams where id = '29291000-0000-4000-a000-000000000002'), 'QA SF R',
  'B-4: 除名された作成者は、チーム名を書き換えられない');
select ok(exists (select 1 from public.team_memberships
                   where team_id = '29291000-0000-4000-a000-000000000002' and user_id = '29290000-0000-4000-a000-000000000010'),
  'B-5: 除名された作成者は、他のメンバーのメンバーシップを消せない');
select is(
  (select row(role, is_active)::text from public.team_memberships
    where team_id = '29291000-0000-4000-a000-000000000002' and user_id = '29290000-0000-4000-a000-000000000009'),
  row('admin', false)::text, 'B-6: B-2〜B-5 の後も、除名された作成者は非アクティブのまま');

select public.qa_login_as('29290000-0000-4000-a000-000000000009');
select is((select count(*)::int from public.team_memberships where team_id = '29291000-0000-4000-a000-000000000002'), 1,
  'B-6b: 除名された作成者は、チームのメンバー一覧を読めない (自分の行だけ見える)');
select is((select count(*)::int from public.teams where id = '29291000-0000-4000-a000-000000000002'), 0,
  'B-6c: 除名された作成者は、チームの情報 (招待コードを含む) を読めない');
select throws_ok(
  $$ select public.get_invite_code_by_team_id('29291000-0000-4000-a000-000000000002') $$,
  'P0001', null, 'B-6d: 除名された作成者は、RPC からも招待コードを取れない');
select public.qa_logout();

-- 招待コードからの再申請は、一般メンバーの承認待ちになる
select public.qa_login_as('29290000-0000-4000-a000-000000000009');
select is((public.request_join_team('QA-SF-R')->>'success')::boolean, true,
  'B-7: 除名された人も、招待コードから参加を申請できる');
select public.qa_logout();
select is(
  (select row(role, status, is_active, removed_at is null)::text from public.team_memberships
    where team_id = '29291000-0000-4000-a000-000000000002' and user_id = '29290000-0000-4000-a000-000000000009'),
  row('user', 'pending', false, true)::text,
  'B-8: 除名された管理者の再申請は、一般メンバーの承認待ちになる (管理者に戻らない)');
select public.qa_login_as('29290000-0000-4000-a000-000000000009');
select is(public.get_invite_code_by_team_id('29291000-0000-4000-a000-000000000002'), 'QA-SF-R',
  'B-8b: 承認待ちの人は招待コードを取れる (今までどおり)');
select public.qa_logout();

-- 管理者が承認し (アプリの approve() と同じ UPDATE)、role を変える (updateRole())
select public.qa_login_as('29290000-0000-4000-a000-000000000010');
select lives_ok(
  $$ update public.team_memberships set status = 'approved', is_active = true, joined_at = current_date, left_at = null
     where team_id = '29291000-0000-4000-a000-000000000002' and user_id = '29290000-0000-4000-a000-000000000009' $$,
  'B-11: 管理者は再申請を承認できる');
select lives_ok(
  $$ update public.team_memberships set role = 'admin'
     where team_id = '29291000-0000-4000-a000-000000000002' and user_id = '29290000-0000-4000-a000-000000000009' $$,
  'B-12: 管理者はメンバーの role を変えられる');
select public.qa_logout();
select is(
  (select row(role, status, is_active, removed_at is null)::text from public.team_memberships
    where team_id = '29291000-0000-4000-a000-000000000002' and user_id = '29290000-0000-4000-a000-000000000009'),
  row('admin', 'approved', true, true)::text, 'B-13: 承認・role 変更の後は、現役の管理者で除名の印も無い');

-- 管理者は、除名した人を承認待ちを通さず直接戻せない (2026-12-11 F5。以前は戻せて removed_at が消えていた)。
-- 本人の同意 (招待コードからの再申請 B-7) と管理者の承認 (B-11) を経る経路だけが残る。詳細は pgTAP 47
select public.qa_login_as('29290000-0000-4000-a000-000000000010');
update public.team_memberships set is_active = false, left_at = current_date
where team_id = '29291000-0000-4000-a000-000000000002' and user_id = '29290000-0000-4000-a000-000000000009';
select throws_ok(
  $$ update public.team_memberships set is_active = true, left_at = null
     where team_id = '29291000-0000-4000-a000-000000000002' and user_id = '29290000-0000-4000-a000-000000000009' $$,
  null, null, 'B-14a: 管理者は除名した人を直接 is_active=true に戻せない');
select public.qa_logout();
select is(
  (select row(is_active, removed_at is null)::text from public.team_memberships
    where team_id = '29291000-0000-4000-a000-000000000002' and user_id = '29290000-0000-4000-a000-000000000009'),
  row(false, false)::text, 'B-14: B-14a の後も除名された人は非アクティブで、除名の印 (removed_at) も残る');

-- 自分で退会した人も、reactivate_own_membership では戻れない (2026-12-14 から再参加は承認制。詳細は 48 番)
select public.qa_login_as('29290000-0000-4000-a000-000000000011');
update public.team_memberships set is_active = false, left_at = current_date
where team_id = '29291000-0000-4000-a000-000000000002' and user_id = '29290000-0000-4000-a000-000000000011';
select is(
  (select removed_at from public.team_memberships
    where team_id = '29291000-0000-4000-a000-000000000002' and user_id = '29290000-0000-4000-a000-000000000011'),
  null, 'B-9: 自分で退会したときは removed_at が付かない');
select is((public.reactivate_own_membership('29291000-0000-4000-a000-000000000002')->>'success')::boolean, false,
  'B-10: 自分で退会した人も reactivate_own_membership では戻れない (承認を飛ばさない)');
select public.qa_logout();

-- =============================================================================
-- C (S3) replace_practice_logs
-- =============================================================================
select public.qa_login_as('29290000-0000-4000-a000-000000000004');
select is(
  (public.replace_practice_logs('29292000-0000-4000-a000-000000000001',
     jsonb_build_array(pg_temp.qa_log('29290000-0000-4000-a000-000000000004')))->>'success')::boolean,
  false, 'C-1: チーム練習の作成者でも、管理者でなければ replace_practice_logs を使えない');
select public.qa_logout();
select ok(exists (select 1 from public.practice_logs where id = '29293000-0000-4000-a000-000000000012'),
  'C-2: C-1 の後も、他のメンバーのログは残っている');

select public.qa_login_as('29290000-0000-4000-a000-000000000005');
select is(
  (public.replace_practice_logs('29292000-0000-4000-a000-000000000002',
     jsonb_build_array(pg_temp.qa_log('29290000-0000-4000-a000-000000000002')))->>'success')::boolean,
  false, 'C-3: 退会した元メンバーは、自分が作ったチーム練習でも書き換えられない');
select public.qa_logout();
select ok(exists (select 1 from public.practice_logs where id = '29293000-0000-4000-a000-000000000022'),
  'C-4: C-3 の後も、他のメンバーのログは残っている');

select public.qa_login_as('29290000-0000-4000-a000-000000000001');
select is(
  (public.replace_practice_logs('29292000-0000-4000-a000-000000000001',
     jsonb_build_array(pg_temp.qa_log('29290000-0000-4000-a000-000000000002', '["29294000-0000-4000-a000-000000000001"]'::jsonb),
                       pg_temp.qa_log('29290000-0000-4000-a000-000000000004', '["29294000-0000-4000-a000-000000000002"]'::jsonb)))->>'success')::boolean,
  true, 'C-5: 管理者はメンバーのログを代理で入れ直せる (自分のタグ・同じチームで使われているタグは付けられる)');
select is(
  (public.replace_practice_logs('29292000-0000-4000-a000-000000000001',
     jsonb_build_array(pg_temp.qa_log('29290000-0000-4000-a000-000000000006')))->>'success')::boolean,
  false, 'C-6: 管理者でも、保護者アカウント名義のログは作れない');
select is(
  (public.replace_practice_logs('29292000-0000-4000-a000-000000000001',
     jsonb_build_array(pg_temp.qa_log('29290000-0000-4000-a000-000000000002', '["29294000-0000-4000-a000-000000000008"]'::jsonb)))->>'success')::boolean,
  false, 'C-7: 管理者でも、見えないはずの他人のタグは付けられない');
select is(
  (public.replace_practice_logs('29292000-0000-4000-a000-000000000005',
     jsonb_build_array(pg_temp.qa_log('29290000-0000-4000-a000-000000000001')))->>'success')::boolean,
  true, 'C-8: 個人練習の持ち主は、自分のログを入れ直せる');
select public.qa_logout();

select is((select count(*)::int from public.practice_logs where practice_id = '29292000-0000-4000-a000-000000000001'), 2,
  'C-9: C-6・C-7 で失敗したときは、C-5 の内容が残っている (途中で消えない)');
select ok(exists (select 1 from public.practice_logs where id = '29293000-0000-4000-a000-000000000052'),
  'C-10: 個人練習 (元チーム練習) の入れ直しで、他のメンバーのログは消えない');
select ok(not exists (select 1 from public.practice_logs where id = '29293000-0000-4000-a000-000000000051'),
  'C-11: 個人練習の入れ直しで、持ち主の古いログは入れ替わる');

-- =============================================================================
-- D (S4) Free の件数上限
-- =============================================================================
select public.qa_login_as('29290000-0000-4000-a000-000000000002');
select lives_ok(
  $$ insert into public.practice_times (practice_log_id, user_id, set_number, rep_number, time)
     select '29293000-0000-4000-a000-000000000041', '29290000-0000-4000-a000-000000000002', 1, n, 30 from generate_series(1, 18) n $$,
  'D-1: Free でも、1ログに18件までは入れられる');
select throws_ok(
  $$ insert into public.practice_times (practice_log_id, user_id, set_number, rep_number, time)
     values ('29293000-0000-4000-a000-000000000041', '29290000-0000-4000-a000-000000000002', 1, 19, 30) $$,
  '23514', null, 'D-2: Free では、1ログの19件目を入れられない');
select throws_ok(
  $$ insert into public.practice_times (practice_log_id, user_id, set_number, rep_number, time)
     select '29293000-0000-4000-a000-000000000042', '29290000-0000-4000-a000-000000000002', 1, n, 30 from generate_series(1, 19) n $$,
  '23514', null, 'D-3: Free では、1回で19件を入れることもできない');
select lives_ok(
  $$ insert into public.practice_times (practice_log_id, user_id, set_number, rep_number, time)
     select '29293000-0000-4000-a000-000000000042', '29290000-0000-4000-a000-000000000002', 2, n, 30 from generate_series(1, 18) n $$,
  'D-4: 上限は「1ログ (= 1メニュー) あたり」なので、別のログには18件入れられる');
select lives_ok(
  $$ insert into public.split_times (record_id, distance, split_time)
     select '29295000-0000-4000-a000-000000000002', n * 25, 15 + n from generate_series(1, 4) n $$,
  'D-5: Free でも、1記録にスプリットを3件 + ゴール (種目距離と同じ距離) は入れられる (クライアントと同じ数え方)');
select throws_ok(
  $$ insert into public.split_times (record_id, distance, split_time)
     values ('29295000-0000-4000-a000-000000000002', 60, 15) $$,
  '23514', null, 'D-6: Free では、ゴールを除いて4件目のスプリットを入れられない');
select throws_ok(
  $$ insert into public.split_times (record_id, distance, split_time)
     select '29295000-0000-4000-a000-000000000012', n * 12.5, 8 from generate_series(1, 4) n $$,
  '23514', null, 'D-6b: 個人の記録に「引き継ぎあり」の印を付けても、上限は外れない');
select throws_ok(
  $$ update public.records set style_id = 4 where id = '29295000-0000-4000-a000-000000000002' $$,
  '23514', null, 'D-6c: 種目を変えて元のゴールが数えに入り上限を超える書き換えはできない (スプリットは消えずに残る)');
select is((select count(*)::int from public.split_times where record_id = '29295000-0000-4000-a000-000000000002'), 4,
  'D-6d: D-6c が止まっても、記録のスプリットは残っている');
select public.qa_logout();

-- チーム大会の記録でも上限は同じ (上限は入力者の Premium で決まり、チームか個人かは関係ない)
select public.qa_login_as('29290000-0000-4000-a000-000000000001');
select throws_ok(
  $$ insert into public.split_times (record_id, distance, split_time)
     select '29295000-0000-4000-a000-000000000011', n * 7, 5 from generate_series(1, 4) n $$,
  '23514', null, 'D-6e: Free の管理者は、自分のチーム大会の記録にもゴールを除いて4件目を入れられない');
select public.qa_logout();

select public.qa_login_as('29290000-0000-4000-a000-000000000007');
select lives_ok(
  $$ insert into public.practice_times (practice_log_id, user_id, set_number, rep_number, time)
     select '29293000-0000-4000-a000-000000000071', '29290000-0000-4000-a000-000000000007', 1, n, 30 from generate_series(1, 25) n $$,
  'D-7: Premium は1ログに19件以上入れられる');
select lives_ok(
  $$ insert into public.split_times (record_id, distance, split_time)
     select '29295000-0000-4000-a000-000000000007', n * 10, 15 from generate_series(1, 8) n $$,
  'D-8: Premium は1記録にスプリットを4件以上入れられる');
select public.qa_logout();

-- 代理入力も、入力者 (管理者) の Premium で決まる
select public.qa_login_as('29290000-0000-4000-a000-000000000001');
select is(
  (public.replace_practice_logs('29292000-0000-4000-a000-000000000003',
     jsonb_build_array(pg_temp.qa_log('29290000-0000-4000-a000-000000000002', '[]'::jsonb, 19)))->>'success')::boolean,
  false, 'D-9: Free の管理者は、メンバーの代理入力でも1ログに19件以上入れられない (一括入力)');
select throws_ok(
  $$ insert into public.practice_logs (id, practice_id, user_id, style, rep_count, set_count, distance)
     values ('29293000-0000-4000-a000-000000000033', '29292000-0000-4000-a000-000000000003', '29290000-0000-4000-a000-000000000004', 'Fr', 1, 1, 50);
     insert into public.practice_times (practice_log_id, user_id, set_number, rep_number, time)
     select '29293000-0000-4000-a000-000000000033', '29290000-0000-4000-a000-000000000004', 1, n, 30 from generate_series(1, 19) n $$,
  '23514', null, 'D-10: Free の管理者は、メンバーのログに直接19件以上入れることもできない');
select throws_ok(
  $$ insert into public.split_times (record_id, distance, split_time)
     select '29295000-0000-4000-a000-000000000013', 10 + n, 5 from generate_series(1, 4) n $$,
  '23514', null, 'D-10b: Free の管理者は、メンバーのチーム大会の記録の代理入力でも、スプリットの上限を超えられない');
select public.qa_logout();
select is(
  (select count(*)::int from public.practice_logs where practice_id = '29292000-0000-4000-a000-000000000003'),
  0, 'D-11: D-9・D-10 が失敗しても、途中までのログやタイムは残らない');

-- Premium の管理者は代理入力でも無制限。その後 Free のメンバー本人が保存し直す (アプリは消してから入れる) のは止めない
update public.user_subscriptions set plan = 'premium', status = 'active', premium_expires_at = null
where id = '29290000-0000-4000-a000-000000000001';
select public.qa_login_as('29290000-0000-4000-a000-000000000001');
select is(
  (public.replace_practice_logs('29292000-0000-4000-a000-000000000003',
     jsonb_build_array(pg_temp.qa_log('29290000-0000-4000-a000-000000000002', '[]'::jsonb, 25)))->>'success')::boolean,
  true, 'D-12a: Premium の管理者は、メンバーの代理入力で1ログに19件以上入れられる');
select public.qa_logout();
update public.user_subscriptions set plan = 'free', status = null where id = '29290000-0000-4000-a000-000000000001';

select public.qa_login_as('29290000-0000-4000-a000-000000000002');
delete from public.practice_times
 where practice_log_id = (select id from public.practice_logs
                           where practice_id = '29292000-0000-4000-a000-000000000003' and user_id = '29290000-0000-4000-a000-000000000002');
select lives_ok(
  $$ insert into public.practice_times (practice_log_id, user_id, set_number, rep_number, time)
     select (select id from public.practice_logs
              where practice_id = '29292000-0000-4000-a000-000000000003' and user_id = '29290000-0000-4000-a000-000000000002'),
            '29290000-0000-4000-a000-000000000002', 1, n, 31 from generate_series(1, 25) n $$,
  'D-14: Premium の管理者が代理で19件以上入れたログは、Free の本人が消して入れ直しても止まらない (タイムが消えない)');
delete from public.practice_times
 where practice_log_id = (select id from public.practice_logs
                           where practice_id = '29292000-0000-4000-a000-000000000003' and user_id = '29290000-0000-4000-a000-000000000002');
select throws_ok(
  $$ insert into public.practice_times (practice_log_id, user_id, set_number, rep_number, time)
     select (select id from public.practice_logs
              where practice_id = '29292000-0000-4000-a000-000000000003' and user_id = '29290000-0000-4000-a000-000000000002'),
            '29290000-0000-4000-a000-000000000002', 1, n, 31 from generate_series(1, 26) n $$,
  '23514', null, 'D-14b: 免除が付いたログでも、Free の人は免除が付いた件数 (25件) より多くは入れられない');
select public.qa_logout();

-- Premium の期間に19件以上入れたログは、Free に戻ってから入れ直しても止めない。新しいログには上限が掛かる
update public.user_subscriptions set plan = 'free', status = null where id = '29290000-0000-4000-a000-000000000007';
insert into public.practice_logs (id, user_id, practice_id, style, rep_count, set_count, distance) values
  ('29293000-0000-4000-a000-000000000072', '29290000-0000-4000-a000-000000000007', '29292000-0000-4000-a000-000000000007', 'Fr', 1, 1, 50);
select public.qa_login_as('29290000-0000-4000-a000-000000000007');
delete from public.practice_times where practice_log_id = '29293000-0000-4000-a000-000000000071';
select lives_ok(
  $$ insert into public.practice_times (practice_log_id, user_id, set_number, rep_number, time)
     select '29293000-0000-4000-a000-000000000071', '29290000-0000-4000-a000-000000000007', 1, n, 30 from generate_series(1, 25) n $$,
  'D-15: Premium の期間に19件以上入れたログは、Free に戻ってから入れ直しても止まらない');
select throws_ok(
  $$ insert into public.practice_times (practice_log_id, user_id, set_number, rep_number, time)
     select '29293000-0000-4000-a000-000000000072', '29290000-0000-4000-a000-000000000007', 1, n, 30 from generate_series(1, 19) n $$,
  '23514', null, 'D-16: Free に戻った後の新しいログには、上限が掛かる');
select public.qa_logout();

-- Premium のメンバーが自分で19件以上入れたログがあるチーム練習を、Free の管理者が一括入力
-- (replace_practice_logs。ログを消して新しい ID で入れ直す) で保存し直しても、そのログは止めない
insert into public.practices (id, user_id, team_id, date) values
  ('29292000-0000-4000-a000-000000000008', '29290000-0000-4000-a000-000000000001', '29291000-0000-4000-a000-000000000001', '2026-11-08');
update public.user_subscriptions set plan = 'premium', status = 'active', premium_expires_at = null
where id = '29290000-0000-4000-a000-000000000004';
select public.qa_login_as('29290000-0000-4000-a000-000000000004');
insert into public.practice_logs (id, practice_id, user_id, style, rep_count, set_count, distance) values
  ('29293000-0000-4000-a000-000000000081', '29292000-0000-4000-a000-000000000008', '29290000-0000-4000-a000-000000000004', 'Fr', 25, 1, 50);
insert into public.practice_times (practice_log_id, user_id, set_number, rep_number, time)
select '29293000-0000-4000-a000-000000000081', '29290000-0000-4000-a000-000000000004', 1, n, 30 from generate_series(1, 25) n;
select public.qa_logout();
select public.qa_login_as('29290000-0000-4000-a000-000000000001');
select is(
  (public.replace_practice_logs('29292000-0000-4000-a000-000000000008',
     jsonb_build_array(pg_temp.qa_log('29290000-0000-4000-a000-000000000004', '[]'::jsonb, 25),
                       pg_temp.qa_log('29290000-0000-4000-a000-000000000002', '[]'::jsonb, 3)))->>'success')::boolean,
  true, 'D-16b: Premium のメンバーが入れた25件のログを含む練習を、Free の管理者が一括入力で保存し直せる');
select is(
  (public.replace_practice_logs('29292000-0000-4000-a000-000000000008',
     jsonb_build_array(pg_temp.qa_log('29290000-0000-4000-a000-000000000004', '[]'::jsonb, 25),
                       pg_temp.qa_log('29290000-0000-4000-a000-000000000002', '[]'::jsonb, 3)))->>'success')::boolean,
  true, 'D-16c: 入れ直した後も (ログの ID が変わっても) 同じ件数なら何度でも保存し直せる');
select is(
  (public.replace_practice_logs('29292000-0000-4000-a000-000000000008',
     jsonb_build_array(pg_temp.qa_log('29290000-0000-4000-a000-000000000004', '[]'::jsonb, 26)))->>'success')::boolean,
  false, 'D-16d: Free の管理者は、そのログを元の件数 (25件) より増やすことはできない');
select is(
  (public.replace_practice_logs('29292000-0000-4000-a000-000000000008',
     jsonb_build_array(pg_temp.qa_log('29290000-0000-4000-a000-000000000002', '[]'::jsonb, 19)))->>'success')::boolean,
  false, 'D-16e: 引き継ぐのはそのメンバーの分だけで、他のメンバーのログは上限のまま');
select public.qa_logout();

select ok(not has_table_privilege('authenticated', 'public.practice_log_time_limit_exemptions', 'SELECT')
          and not has_table_privilege('authenticated', 'public.practice_log_time_limit_exemptions', 'INSERT')
          and not has_table_privilege('authenticated', 'public.record_split_limit_exemptions', 'INSERT'),
  'D-19: 免除の表は、利用者から読むことも書くこともできない');

select ok(not has_function_privilege('authenticated', 'public.is_premium_user(uuid)', 'EXECUTE'),
  'D-12: 利用者は is_premium_user を実行できない (他人のプランを調べられない)');
select ok(not has_function_privilege('anon', 'public.is_premium_user(uuid)', 'EXECUTE'),
  'D-13: anon も is_premium_user を実行できない');

-- =============================================================================
-- E (S5) 他人名義のログ・タイム・見えないタグ
-- =============================================================================
select public.qa_login_as('29290000-0000-4000-a000-000000000002');
select throws_ok(
  $$ insert into public.practice_logs (practice_id, user_id, style, rep_count, set_count, distance)
     values ('29292000-0000-4000-a000-000000000004', '29290000-0000-4000-a000-000000000003', 'Fr', 1, 1, 50) $$,
  '42501', null, 'E-1: 自分の個人練習に、他人名義のログは入れられない');
select lives_ok(
  $$ insert into public.practice_logs (id, practice_id, user_id, style, rep_count, set_count, distance)
     values ('29293000-0000-4000-a000-000000000043', '29292000-0000-4000-a000-000000000004', '29290000-0000-4000-a000-000000000002', 'Fr', 1, 1, 50) $$,
  'E-2: 自分の個人練習に、自分名義のログは入れられる');
select throws_ok(
  $$ insert into public.practice_times (practice_log_id, user_id, set_number, rep_number, time)
     values ('29293000-0000-4000-a000-000000000043', '29290000-0000-4000-a000-000000000003', 1, 1, 30) $$,
  '42501', null, 'E-3: 自分のログに、他人名義のタイムは入れられない');
select lives_ok(
  $$ insert into public.practice_times (practice_log_id, user_id, set_number, rep_number, time)
     values ('29293000-0000-4000-a000-000000000043', '29290000-0000-4000-a000-000000000002', 1, 1, 30) $$,
  'E-4: 自分のログに、自分名義のタイムは入れられる');
select throws_ok(
  $$ update public.practice_times set user_id = '29290000-0000-4000-a000-000000000003'
     where practice_log_id = '29293000-0000-4000-a000-000000000043' $$,
  '42501', null, 'E-5: 自分のタイムの持ち主を他人に書き換えられない');
select lives_ok(
  $$ insert into public.practice_log_tags (practice_log_id, practice_tag_id)
     values ('29293000-0000-4000-a000-000000000043', '29294000-0000-4000-a000-000000000002') $$,
  'E-6: 自分のログに自分のタグを付けられる');
select throws_ok(
  $$ insert into public.practice_log_tags (practice_log_id, practice_tag_id)
     values ('29293000-0000-4000-a000-000000000043', '29294000-0000-4000-a000-000000000008') $$,
  '42501', null, 'E-7: 見えないはずの他人のタグは付けられない');
select public.qa_logout();

-- 管理者 01: 同じチームの練習で使われているメンバーのタグ (02 のタグ) は見えるので、自分のログに付けられる
select public.qa_login_as('29290000-0000-4000-a000-000000000001');
select lives_ok(
  $$ insert into public.practice_logs (id, practice_id, user_id, style, rep_count, set_count, distance)
     values ('29293000-0000-4000-a000-000000000031', '29292000-0000-4000-a000-000000000003', '29290000-0000-4000-a000-000000000001', 'Fr', 1, 1, 50) $$,
  'E-8: 管理者は自分名義のログをチーム練習に入れられる');
select lives_ok(
  $$ insert into public.practice_log_tags (practice_log_id, practice_tag_id)
     values ('29293000-0000-4000-a000-000000000031', '29294000-0000-4000-a000-000000000002') $$,
  'E-9: 同じチームの練習で使われていて見えるタグは付けられる');
select throws_ok(
  $$ insert into public.practice_logs (practice_id, user_id, style, rep_count, set_count, distance)
     values ('29292000-0000-4000-a000-000000000003', '29290000-0000-4000-a000-000000000006', 'Fr', 1, 1, 50) $$,
  '42501', null, 'E-10: 管理者でも、保護者アカウント名義のログは作れない');
select lives_ok(
  $$ insert into public.practice_logs (id, practice_id, user_id, style, rep_count, set_count, distance)
     values ('29293000-0000-4000-a000-000000000032', '29292000-0000-4000-a000-000000000003', '29290000-0000-4000-a000-000000000004', 'Fr', 1, 1, 50) $$,
  'E-11: 管理者は、一般メンバー名義のログを代理で入れられる');
select lives_ok(
  $$ insert into public.practice_times (practice_log_id, user_id, set_number, rep_number, time)
     values ('29293000-0000-4000-a000-000000000032', '29290000-0000-4000-a000-000000000004', 1, 1, 30) $$,
  'E-12: 代理で入れたログのタイムは、ログの持ち主 (メンバー) 名義で入れられる');
select public.qa_logout();

-- 元チーム練習 (個人練習 P5) の持ち主 01 は、残っている 02 のログを書き換えられない
select public.qa_login_as('29290000-0000-4000-a000-000000000001');
update public.practice_logs set distance = 9999 where id = '29293000-0000-4000-a000-000000000052';
select public.qa_logout();
select is((select distance from public.practice_logs where id = '29293000-0000-4000-a000-000000000052'), 50,
  'E-13: 個人練習の持ち主でも、そこに残っている他のメンバーのログは書き換えられない');

-- 管理者 01 が一括入力 (C-5) で 02 のログに付けた 01 のタグを、02 が保存し直す (アプリはタグを消してから入れる)。
-- 消した時点でそのタグはチームのどの練習でも使われていないが、持ち主がチームのメンバーなので付け直せる
select public.qa_login_as('29290000-0000-4000-a000-000000000002');
delete from public.practice_log_tags
 where practice_log_id = (select id from public.practice_logs
                           where practice_id = '29292000-0000-4000-a000-000000000001' and user_id = '29290000-0000-4000-a000-000000000002');
select lives_ok(
  $$ insert into public.practice_log_tags (practice_log_id, practice_tag_id)
     select id, '29294000-0000-4000-a000-000000000001' from public.practice_logs
      where practice_id = '29292000-0000-4000-a000-000000000001' and user_id = '29290000-0000-4000-a000-000000000002' $$,
  'E-14: 管理者が付けたタグの付いた自分のログを、消してから入れ直す形で保存し直せる');
select public.qa_logout();

-- Free の管理者が、自分のチーム大会記録にスプリットを4件以上持ったまま (Premium だった時期に入れた想定) チームを削除できる
-- (delete_team_preserving_records は管理者の auth.uid() のまま記録の team_id を NULL にする)
insert into public.records (id, user_id, style_id, time, pool_type, team_id) values
  ('29295000-0000-4000-a000-000000000010', '29290000-0000-4000-a000-000000000010', 3, 60.00, 0, '29291000-0000-4000-a000-000000000002');
insert into public.split_times (record_id, distance, split_time)
select '29295000-0000-4000-a000-000000000010', n * 10, 5 from generate_series(1, 6) n;
select public.qa_login_as('29290000-0000-4000-a000-000000000010');
select is((public.delete_team_preserving_records('29291000-0000-4000-a000-000000000002')->>'success')::boolean, true,
  'F-1: Free の管理者が、自分のチーム大会記録にスプリットを4件以上持っていてもチームを削除できる');
select public.qa_logout();
select is(
  (select row(team_id is null, (select count(*) from public.split_times where record_id = r.id))::text
     from public.records r where r.id = '29295000-0000-4000-a000-000000000010'),
  row(true, 6)::text, 'F-2: チームの削除後も、記録とスプリットは残る');

select * from finish();
rollback;
