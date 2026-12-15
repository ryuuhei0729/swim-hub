-- =============================================================================
-- pgTAP: F5 管理者が退会・除名したメンバーを同意なしに復帰させられない
--   (2026-12-11 セキュリティ修正 SPRINT-CONTRACT.md F5-1・F5-2)
--
-- 攻撃 (AUDIT-FINDINGS F5): "Users can update team memberships" の管理者の枝は行のどの列でも書ける。
-- 退会者・除名者の行を is_active=true にすると removed_at もトリガーで消え、shares_active_team が
-- 真に戻り、個人記録・プロフィール・目標が再び見える。
--
--   X-01〜X-15 管理者は、is_active=false かつ pending でない行 (退会・除名・拒否) を is_active=true に
--              できない。pending でない行を status='pending' にもできない (F5-1)
--   Y-01〜Y-23 管理者の承認・拒否・role / is_swimmer の変更・除名、本人の request_join_team、
--              service_role / 運用者の更新は従来どおり (F5-2)。
--              自分で退会した人の再参加は承認制 (2026-12-14 決定・20261214000000。pgTAP 48 も参照):
--              reactivate_own_membership は常に失敗し、request_join_team は承認待ちに戻す
--
-- 拒否の SQLSTATE は契約で決めていないため throws_ok の errcode は null にし、行が変わっていないことを
-- 別に確かめる。拒否の文はどれも、実装前の DB では成功する (= 赤の理由は「守りが無い」だけ)。
-- pgTAP 29 の B-14 も新しい挙動 (拒否) に書き換えてある。
--
-- 実行: PGPORT=54397 bash supabase/tests/fixtures/run_pgtap.sh 47 (全フィクスチャは rollback で消える)
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;

select plan(39);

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

create function public.qa_login_service() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
  perform set_config('role', 'service_role', true);
end $$;

-- 行の状態を (status, is_active, left_at is null, removed_at is null) で返す
create function pg_temp.qa_m(p_user int) returns text language sql as $$
  select row(status::text, is_active, left_at is null, removed_at is null)::text
  from public.team_memberships
  where team_id = '47471000-0000-4000-a000-000000000001'
    and user_id = ('47470000-0000-4000-a000-0000000000' || lpad(p_user::text, 2, '0'))::uuid
$$;

-- -----------------------------------------------------------------------------
-- フィクスチャ (4747....-...-0000000000NN)。チーム M (招待コード QA-F5-M) のメンバー:
--   01 AD   管理者 (攻撃者)                02 AD2 もう1人の管理者
--   03 U1   現役の一般メンバー             04 SL  自分で退会した (approved / 非アクティブ / left_at あり)
--   05 RM   管理者に除名された              06 RJ  参加申請を拒否された (rejected)
--   07 P    参加申請中 (承認される)        08 P2  参加申請中 (拒否される)
--   09 RM2  除名された (service_role が戻す)  10 SL2 自分で退会した (招待コードで再申請)
--   11 RM3  除名された (招待コードで再申請 → 承認)  12 U2 現役の一般メンバー (除名される)
--   13 RMb  除名された (pending に戻す攻撃用)  14 SLb 自分で退会した (pending に戻す攻撃用)
--   15 RJb  拒否された (pending に戻す攻撃用)  16 SL3 自分で退会した (reactivate_own_membership では戻れない)
--   17 RJ2  拒否された (招待コードで再申請)
-- 攻撃ごとに別の行を使う。実装前は攻撃が成功するので、同じ行を使い回すと後のテストが
-- 「前の攻撃で行が変わったせい」で赤・緑になり、守りの有無を見られなくなる。
-- -----------------------------------------------------------------------------
insert into auth.users (id, email)
select ('47470000-0000-4000-a000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'qa-f5-' || n || '@example.test'
from generate_series(1, 17) n;
insert into public.users (id, name)
select id, email from auth.users where email like 'qa-f5-%@example.test'
on conflict (id) do nothing;

insert into public.teams (id, name, invite_code, created_by) values
  ('47471000-0000-4000-a000-000000000001', 'QA F5 M', 'QA-F5-M', '47470000-0000-4000-a000-000000000001');

insert into public.team_memberships (team_id, user_id, role, status, is_active, joined_at, left_at) values
  ('47471000-0000-4000-a000-000000000001', '47470000-0000-4000-a000-000000000001', 'admin', 'approved', true,  '2026-01-01', null),
  ('47471000-0000-4000-a000-000000000001', '47470000-0000-4000-a000-000000000002', 'admin', 'approved', true,  '2026-01-01', null),
  ('47471000-0000-4000-a000-000000000001', '47470000-0000-4000-a000-000000000003', 'user',  'approved', true,  '2026-01-01', null),
  ('47471000-0000-4000-a000-000000000001', '47470000-0000-4000-a000-000000000004', 'user',  'approved', false, '2026-01-01', '2026-06-01'),
  ('47471000-0000-4000-a000-000000000001', '47470000-0000-4000-a000-000000000005', 'user',  'approved', true,  '2026-01-01', null),
  ('47471000-0000-4000-a000-000000000001', '47470000-0000-4000-a000-000000000006', 'user',  'rejected', false, '2026-01-01', null),
  ('47471000-0000-4000-a000-000000000001', '47470000-0000-4000-a000-000000000007', 'user',  'pending',  false, '2026-01-01', null),
  ('47471000-0000-4000-a000-000000000001', '47470000-0000-4000-a000-000000000008', 'user',  'pending',  false, '2026-01-01', null),
  ('47471000-0000-4000-a000-000000000001', '47470000-0000-4000-a000-000000000009', 'user',  'approved', true,  '2026-01-01', null),
  ('47471000-0000-4000-a000-000000000001', '47470000-0000-4000-a000-000000000010', 'user',  'approved', false, '2026-01-01', '2026-06-01'),
  ('47471000-0000-4000-a000-000000000001', '47470000-0000-4000-a000-000000000011', 'user',  'approved', true,  '2026-01-01', null),
  ('47471000-0000-4000-a000-000000000001', '47470000-0000-4000-a000-000000000012', 'user',  'approved', true,  '2026-01-01', null),
  ('47471000-0000-4000-a000-000000000001', '47470000-0000-4000-a000-000000000013', 'user',  'approved', true,  '2026-01-01', null),
  ('47471000-0000-4000-a000-000000000001', '47470000-0000-4000-a000-000000000014', 'user',  'approved', false, '2026-01-01', '2026-06-01'),
  ('47471000-0000-4000-a000-000000000001', '47470000-0000-4000-a000-000000000015', 'user',  'rejected', false, '2026-01-01', null),
  ('47471000-0000-4000-a000-000000000001', '47470000-0000-4000-a000-000000000016', 'user',  'approved', false, '2026-01-01', '2026-06-01'),
  ('47471000-0000-4000-a000-000000000001', '47470000-0000-4000-a000-000000000017', 'user',  'rejected', false, '2026-01-01', null);

-- RM / RM2 / RM3 / RMb を管理者 AD が除名する (アプリの remove() と同じ UPDATE。removed_at はトリガーが付ける)
select public.qa_login_as('47470000-0000-4000-a000-000000000001');
update public.team_memberships set is_active = false, left_at = current_date
where team_id = '47471000-0000-4000-a000-000000000001'
  and user_id in ('47470000-0000-4000-a000-000000000005', '47470000-0000-4000-a000-000000000009',
                  '47470000-0000-4000-a000-000000000011', '47470000-0000-4000-a000-000000000013');
select public.qa_logout();

select is(pg_temp.qa_m(5), row('approved', false, false, false)::text,
  'X-00: 前提: 除名された RM は非アクティブで removed_at が付いている');

-- =============================================================================
-- X. 管理者は退会・除名・拒否の行を復帰させられない (F5-1)
-- =============================================================================
select public.qa_login_as('47470000-0000-4000-a000-000000000001'); -- AD
select throws_ok(
  $$ update public.team_memberships set is_active = true, left_at = null
     where team_id = '47471000-0000-4000-a000-000000000001' and user_id = '47470000-0000-4000-a000-000000000005' $$,
  null, null, 'X-01 [攻撃そのもの]: 管理者は除名した人 (RM) を is_active=true に戻せない');
select throws_ok(
  $$ update public.team_memberships set status = 'approved', is_active = true, joined_at = current_date, left_at = null
     where team_id = '47471000-0000-4000-a000-000000000001' and user_id = '47470000-0000-4000-a000-000000000005' $$,
  null, null, 'X-02: アプリの approve() と同じ形の UPDATE でも、除名した人は戻せない');
select throws_ok(
  $$ update public.team_memberships set is_active = true, left_at = null
     where team_id = '47471000-0000-4000-a000-000000000001' and user_id = '47470000-0000-4000-a000-000000000004' $$,
  null, null, 'X-03: 管理者は自分で退会した人 (SL) を is_active=true に戻せない');
select throws_ok(
  $$ update public.team_memberships set status = 'approved', is_active = true, left_at = null
     where team_id = '47471000-0000-4000-a000-000000000001' and user_id = '47470000-0000-4000-a000-000000000006' $$,
  null, null, 'X-04: 管理者は拒否した人 (RJ) を承認済み・アクティブにできない (pending でない非アクティブ行)');
select throws_ok(
  $$ update public.team_memberships set status = 'pending', is_active = false, left_at = null
     where team_id = '47471000-0000-4000-a000-000000000001' and user_id = '47470000-0000-4000-a000-000000000013' $$,
  null, null, 'X-05: 管理者は除名した人 (RMb) を pending に戻せない (pending にしてから承認する二段の抜け道)');
select throws_ok(
  $$ update public.team_memberships set status = 'pending', is_active = false, left_at = null
     where team_id = '47471000-0000-4000-a000-000000000001' and user_id = '47470000-0000-4000-a000-000000000014' $$,
  null, null, 'X-06: 管理者は自分で退会した人 (SLb) を pending にできない');
select throws_ok(
  $$ update public.team_memberships set status = 'pending', is_active = false
     where team_id = '47471000-0000-4000-a000-000000000001' and user_id = '47470000-0000-4000-a000-000000000015' $$,
  null, null, 'X-07: 管理者は拒否した人 (RJb) を pending にできない');
select throws_ok(
  $$ update public.team_memberships set status = 'pending', is_active = false
     where team_id = '47471000-0000-4000-a000-000000000001' and user_id = '47470000-0000-4000-a000-000000000003' $$,
  null, null, 'X-08: 管理者は現役メンバー (U1) を pending にできない');
select public.qa_logout();

select public.qa_login_as('47470000-0000-4000-a000-000000000002'); -- AD2 (除名したのとは別の管理者)
select throws_ok(
  $$ update public.team_memberships set is_active = true, left_at = null
     where team_id = '47471000-0000-4000-a000-000000000001' and user_id = '47470000-0000-4000-a000-000000000005' $$,
  null, null, 'X-09: 除名した本人でない管理者も、除名された人を戻せない');
select public.qa_logout();

select is(pg_temp.qa_m(5), row('approved', false, false, false)::text,
  'X-10: X-01〜X-09 の後も RM は非アクティブで removed_at も残っている');
select is(pg_temp.qa_m(4), row('approved', false, false, true)::text,
  'X-11: SL は退会したまま (left_at あり)');
select is(pg_temp.qa_m(6), row('rejected', false, true, true)::text,
  'X-12: RJ は拒否のまま');
select is(pg_temp.qa_m(3), row('approved', true, true, true)::text,
  'X-13: U1 は現役のまま');
select is(pg_temp.qa_m(13) || pg_temp.qa_m(14) || pg_temp.qa_m(15),
  row('approved', false, false, false)::text || row('approved', false, false, true)::text || row('rejected', false, true, true)::text,
  'X-15: X-05〜X-07 の後も RMb は除名のまま (removed_at も残る)・SLb は退会のまま・RJb は拒否のまま');
select ok(not public.shares_active_team('47470000-0000-4000-a000-000000000005', '47470000-0000-4000-a000-000000000001'),
  'X-14: 除名された RM と管理者は、同じチームの現役メンバーに戻っていない (個人記録などが見えない)');

-- =============================================================================
-- Y. 正規の経路は従来どおり (F5-2)
-- =============================================================================
select public.qa_login_as('47470000-0000-4000-a000-000000000001'); -- AD
select lives_ok(
  $$ update public.team_memberships set status = 'approved', is_active = true, joined_at = current_date, left_at = null
     where team_id = '47471000-0000-4000-a000-000000000001' and user_id = '47470000-0000-4000-a000-000000000007' $$,
  'Y-01: 管理者は参加申請 (P) を承認できる (approve() と同じ UPDATE)');
select lives_ok(
  $$ update public.team_memberships set status = 'rejected', is_active = false
     where team_id = '47471000-0000-4000-a000-000000000001' and user_id = '47470000-0000-4000-a000-000000000008' $$,
  'Y-02: 管理者は参加申請 (P2) を拒否できる (reject() と同じ UPDATE)');
select lives_ok(
  $$ update public.team_memberships set role = 'admin'
     where team_id = '47471000-0000-4000-a000-000000000001' and user_id = '47470000-0000-4000-a000-000000000003' $$,
  'Y-03: 管理者は現役メンバーの role を変えられる');
select lives_ok(
  $$ update public.team_memberships set is_swimmer = false
     where team_id = '47471000-0000-4000-a000-000000000001' and user_id = '47470000-0000-4000-a000-000000000003' $$,
  'Y-04: 管理者は現役メンバーの is_swimmer を変えられる');
select lives_ok(
  $$ update public.team_memberships set is_active = false, left_at = current_date
     where team_id = '47471000-0000-4000-a000-000000000001' and user_id = '47470000-0000-4000-a000-000000000012' $$,
  'Y-05: 管理者は現役メンバー (U2) を除名できる');
select public.qa_logout();

select is(pg_temp.qa_m(7), row('approved', true, true, true)::text, 'Y-06: P は承認されて現役');
select is(pg_temp.qa_m(8), row('rejected', false, true, true)::text, 'Y-07: P2 は拒否された');
select is(
  (select row(role, is_swimmer)::text from public.team_memberships
    where team_id = '47471000-0000-4000-a000-000000000001' and user_id = '47470000-0000-4000-a000-000000000003'),
  row('admin', false)::text, 'Y-08: U1 の role・is_swimmer の変更は反映されている');
select is(pg_temp.qa_m(12), row('approved', false, false, false)::text, 'Y-09: U2 は除名された (removed_at が付く)');

-- 本人: 自分で退会した人は reactivate_own_membership では戻れない (承認を飛ばす抜け道を塞いだ)
select public.qa_login_as('47470000-0000-4000-a000-000000000016'); -- SL3
select is((public.reactivate_own_membership('47471000-0000-4000-a000-000000000001')->>'success')::boolean, false,
  'Y-10: 自分で退会した人は reactivate_own_membership では戻れない');
select public.qa_logout();
select is(pg_temp.qa_m(16), row('approved', false, false, true)::text, 'Y-11: SL3 の行は退会したまま変わらない');

-- 本人: 自分で退会した人は招待コードから再申請する (request_join_team は承認待ちに戻す)
select public.qa_login_as('47470000-0000-4000-a000-000000000010'); -- SL2
select is((public.request_join_team('QA-F5-M')->>'success')::boolean, true,
  'Y-12: 自分で退会した人は request_join_team で再申請できる');
select public.qa_logout();
select is(pg_temp.qa_m(10), row('pending', false, true, true)::text, 'Y-13: SL2 は承認待ちになった (すぐには戻らない)');

-- 本人: 除名された人は招待コードから再申請 → 管理者の承認で戻れる
select public.qa_login_as('47470000-0000-4000-a000-000000000011'); -- RM3
select is((public.request_join_team('QA-F5-M')->>'success')::boolean, true,
  'Y-14: 除名された人は request_join_team で再申請できる');
select public.qa_logout();
select is(pg_temp.qa_m(11), row('pending', false, true, true)::text, 'Y-15: RM3 は承認待ちになった');
select public.qa_login_as('47470000-0000-4000-a000-000000000001'); -- AD
select lives_ok(
  $$ update public.team_memberships set status = 'approved', is_active = true, joined_at = current_date, left_at = null
     where team_id = '47471000-0000-4000-a000-000000000001' and user_id = '47470000-0000-4000-a000-000000000011' $$,
  'Y-16: 管理者は除名者の再申請を承認できる');
select public.qa_logout();
select is(pg_temp.qa_m(11), row('approved', true, true, true)::text, 'Y-17: RM3 は承認されて現役 (除名の印も無い)');

-- 本人: 拒否された人も招待コードから再申請できる
select public.qa_login_as('47470000-0000-4000-a000-000000000017'); -- RJ2
select is((public.request_join_team('QA-F5-M')->>'success')::boolean, true,
  'Y-18: 拒否された人は request_join_team で再申請できる');
select public.qa_logout();
select is(pg_temp.qa_m(17), row('pending', false, true, true)::text, 'Y-19: RJ2 は承認待ちになった');

-- 運用者: service_role・postgres (auth.uid() 無し) は戻せる
select public.qa_login_service();
select lives_ok(
  $$ update public.team_memberships set is_active = true, left_at = null
     where team_id = '47471000-0000-4000-a000-000000000001' and user_id = '47470000-0000-4000-a000-000000000009' $$,
  'Y-20: service_role は除名された人 (RM2) を戻せる');
select public.qa_logout();
select is(pg_temp.qa_m(9), row('approved', true, true, true)::text, 'Y-21: RM2 は現役に戻った (removed_at も消える)');
select lives_ok(
  $$ update public.team_memberships set is_active = true, left_at = null
     where team_id = '47471000-0000-4000-a000-000000000001' and user_id = '47470000-0000-4000-a000-000000000005' $$,
  'Y-22: 運用者 (postgres、auth.uid() 無し) は除名された人 (RM) を戻せる');
select is(pg_temp.qa_m(5), row('approved', true, true, true)::text, 'Y-23: RM は現役に戻った');

select * from finish();
rollback;
