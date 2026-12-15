-- =============================================================================
-- pgTAP: request_join_team / reactivate_own_membership RPC の実DB検証（回帰固定）
--
-- 対象 migration: 20260706000000_membership_join_reactivate_rpc.sql
--   (20261202000001 で除名の再申請を承認待ちに、2026-12-14 の再参加の承認制で
--    自己脱退の再参加も承認待ちにし、reactivate_own_membership を常にエラーにした)
--
-- 方針:
--   - SECURITY DEFINER RPC を実際に authenticated ロール + JWT クレームで呼び、
--     戻り値 jsonb と DB 実状態の両方を検証する（モック不使用）。
--   - 2026-12-14 から、自分で脱退した人の再参加も管理者の承認が要る (承認待ち / role=user に戻る)。
--     reactivate_own_membership では誰も復帰できない (承認を飛ばす抜け道を塞ぐ)。
--     エラーの文は固定しない (常にエラーを返す形なら、文は実装に任せる)。
--   - 自己脱退の再参加の詳細 (元管理者・見えるもの・承認後) は 48 番で確かめる。
--
-- 実行: `supabase test db`（migration 適用済みローカル DB）。全て rollback で消える。
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;

select plan(35);

-- -----------------------------------------------------------------------------
-- ヘルパー（rollback で消える）
-- -----------------------------------------------------------------------------
create function public.qa_login_as(p_uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_uid::text, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

-- authenticated ロールだが JWT クレーム無し = auth.uid() が NULL の状態を作る
create function public.qa_login_authenticated_no_claims() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '', true);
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

-- -----------------------------------------------------------------------------
-- フィクスチャ
--   team1(invite='QA-RPC-CODE-1'): owner_admin
--   users: owner_admin, joiner(未所属), rejected_u(rejected), left_u(退会=approved/inactive/left_at有),
--          removed_u(approved/inactive/left_at有。postgres で入れるので removed_at は付かず、DB 上は退会済みと同じ。
--                    removed_at のある本当の除名は 29 の B 節で確かめる),
--          pending_u(pending/left_at無), active_u(approved/active)
-- -----------------------------------------------------------------------------
insert into auth.users (id, email) values
  ('55555555-5555-4555-a555-000000000001', 'qa-rpc-owner@example.test'),
  ('55555555-5555-4555-a555-000000000002', 'qa-rpc-joiner@example.test'),
  ('55555555-5555-4555-a555-000000000003', 'qa-rpc-rejected@example.test'),
  ('55555555-5555-4555-a555-000000000004', 'qa-rpc-left@example.test'),
  ('55555555-5555-4555-a555-000000000005', 'qa-rpc-removed@example.test'),
  ('55555555-5555-4555-a555-000000000006', 'qa-rpc-pending@example.test'),
  ('55555555-5555-4555-a555-000000000007', 'qa-rpc-active@example.test');

insert into public.users (id, name)
select id, email from auth.users
where email like 'qa-rpc-%@example.test'
on conflict (id) do nothing;

insert into public.teams (id, name, invite_code, created_by) values
  ('66666666-6666-4666-a666-000000000001', 'QA RPC Team1', 'QA-RPC-CODE-1', '55555555-5555-4555-a555-000000000001');

insert into public.team_memberships (team_id, user_id, role, status, is_active, joined_at, left_at) values
  ('66666666-6666-4666-a666-000000000001', '55555555-5555-4555-a555-000000000001', 'admin', 'approved', true,  '2026-01-01', null),
  ('66666666-6666-4666-a666-000000000001', '55555555-5555-4555-a555-000000000003', 'user',  'rejected', false, '2026-04-01', null),
  ('66666666-6666-4666-a666-000000000001', '55555555-5555-4555-a555-000000000004', 'user',  'approved', false, '2026-01-01', '2026-06-01'),
  ('66666666-6666-4666-a666-000000000001', '55555555-5555-4555-a555-000000000005', 'user',  'approved', false, '2026-01-01', '2026-06-15'),
  ('66666666-6666-4666-a666-000000000001', '55555555-5555-4555-a555-000000000006', 'user',  'pending',  false, '2026-05-01', null),
  ('66666666-6666-4666-a666-000000000001', '55555555-5555-4555-a555-000000000007', 'user',  'approved', true,  '2026-03-01', null);

-- =============================================================================
-- G. request_join_team: 新規参加申請 + 招待コード btrim/検証
-- =============================================================================
select public.qa_login_as('55555555-5555-4555-a555-000000000002'); -- joiner (未所属)

-- 前後空白付きの入力でも btrim して照合されるため一致する
select is(
  public.request_join_team('   QA-RPC-CODE-1   ')->>'success',
  'true',
  'G-1: 前後に空白を含む招待コードでも btrim され新規参加申請が成功する');

select public.qa_logout();

-- 新規行は必ず pending / is_active=false / role=user（自己承認スキップの入口を作らない）
select results_eq(
  $$ select role, status::text, is_active, left_at
     from public.team_memberships
     where team_id = '66666666-6666-4666-a666-000000000001'
       and user_id = '55555555-5555-4555-a555-000000000002' $$,
  $$ values ('user'::text, 'pending'::text, false, null::date) $$,
  'G-2: 作成された行は role=user / pending / inactive / left_at=null');

select public.qa_login_as('55555555-5555-4555-a555-000000000002'); -- joiner (今は pending)

-- pending 枝は no-op（重複申請を作らない）
select is(
  public.request_join_team('QA-RPC-CODE-1')->>'error',
  '既に参加申請中です。承認をお待ちください',
  'G-3: 既に pending のユーザーが再申請しても pending 枝の no-op メッセージが返る');

select public.qa_logout();

select is(
  (select count(*)::int from public.team_memberships
   where team_id = '66666666-6666-4666-a666-000000000001'
     and user_id = '55555555-5555-4555-a555-000000000002'),
  1,
  'G-4: pending 枝 no-op のため重複行は作られない (1 行のまま)');

-- 招待コード不一致
select public.qa_login_as('55555555-5555-4555-a555-000000000002');
select is(
  public.request_join_team('WRONG-CODE-XYZ')->>'error',
  '招待コードが正しくありません',
  'G-5: 存在しない招待コードは汎用エラー（チームの存在有無を漏らさない）');

-- 空文字・空白のみ
select is(
  public.request_join_team('   ')->>'error',
  '招待コードが正しくありません',
  'G-6: 空白のみの招待コードは btrim 後に空判定で拒否される');

select is(
  public.request_join_team('')->>'error',
  '招待コードが正しくありません',
  'G-7: 空文字の招待コードは拒否される');

select is(
  public.request_join_team(null)->>'error',
  '招待コードが正しくありません',
  'G-8: NULL 招待コードは拒否される');
select public.qa_logout();

-- =============================================================================
-- H. request_join_team: rejected 枝の再申請 / approved&active / 退会済み再参加 (承認待ち)
-- =============================================================================
select public.qa_login_as('55555555-5555-4555-a555-000000000003'); -- rejected_u
select is(
  public.request_join_team('QA-RPC-CODE-1')->>'success',
  'true',
  'H-1: rejected ユーザーが招待コードで再申請すると成功する');
select public.qa_logout();

-- rejected → pending へ更新され、role は user のまま（昇格しない）
select results_eq(
  $$ select role, status::text, is_active
     from public.team_memberships
     where team_id = '66666666-6666-4666-a666-000000000001'
       and user_id = '55555555-5555-4555-a555-000000000003' $$,
  $$ values ('user'::text, 'pending'::text, false) $$,
  'H-2: rejected 再申請後は pending / inactive / role=user');

select public.qa_login_as('55555555-5555-4555-a555-000000000007'); -- active_u
select is(
  public.request_join_team('QA-RPC-CODE-1')->>'error',
  '既にこのチームに参加しています',
  'H-3: 既に approved+active のユーザーは参加済みエラー（no-op）');
select public.qa_logout();

select public.qa_login_as('55555555-5555-4555-a555-000000000004'); -- left_u (退会済み)
-- 退会済みメンバーが招待コードで再参加 → 承認待ちに戻る (即時復帰しない)
select is(
  public.request_join_team('QA-RPC-CODE-1')->'membership'->>'status',
  'pending',
  'H-4: 退会済みメンバーが招待コードで再参加すると承認待ち (pending) になる');
select public.qa_logout();

select results_eq(
  $$ select role, status::text, is_active, left_at, joined_at = current_date
     from public.team_memberships
     where team_id = '66666666-6666-4666-a666-000000000001'
       and user_id = '55555555-5555-4555-a555-000000000004' $$,
  $$ values ('user'::text, 'pending'::text, false, null::date, true) $$,
  'H-5: 退会済みの再参加後は role=user / pending / inactive / left_at=null / joined_at=今日');

-- =============================================================================
-- I. 認証ガード + GRANT 層防御（未認証・anon）
-- =============================================================================
-- authenticated ロールだが JWT 無し = auth.uid() NULL → 関数内ガードで拒否
select public.qa_login_authenticated_no_claims();
select is(
  public.request_join_team('QA-RPC-CODE-1')->>'error',
  '認証が必要です',
  'I-1: auth.uid() が NULL のとき request_join_team は認証エラーを返す（関数内ガード）');
select is(
  (public.reactivate_own_membership('66666666-6666-4666-a666-000000000001')->>'success')::boolean,
  false,
  'I-2: auth.uid() が NULL のとき reactivate_own_membership はエラーを返す');
select public.qa_logout();

-- anon は EXECUTE を REVOKE 済み → GRANT 層で実行拒否（多層防御）
select public.qa_login_anon();
select throws_ok(
  $$ select public.request_join_team('QA-RPC-CODE-1') $$,
  '42501', null,
  'I-3: anon は request_join_team を EXECUTE できない（GRANT 剥奪）');
select throws_ok(
  $$ select public.reactivate_own_membership('66666666-6666-4666-a666-000000000001') $$,
  '42501', null,
  'I-4: anon は reactivate_own_membership を EXECUTE できない（GRANT 剥奪）');
select public.qa_logout();

-- =============================================================================
-- J. reactivate_own_membership では誰も復帰できない (常にエラー。文は固定しない)
-- =============================================================================
-- J-1: pending(left_at=NULL) は再アクティブ化できない = 自己承認スキップ不可（#38 A2b）
select public.qa_login_as('55555555-5555-4555-a555-000000000006'); -- pending_u
select is(
  (public.reactivate_own_membership('66666666-6666-4666-a666-000000000001')->>'success')::boolean,
  false,
  'J-1: pending(left_at=NULL) は reactivate で復帰できない（承認スキップ不可）');
select public.qa_logout();

select results_eq(
  $$ select status::text, is_active
     from public.team_memberships
     where team_id = '66666666-6666-4666-a666-000000000001'
       and user_id = '55555555-5555-4555-a555-000000000006' $$,
  $$ values ('pending'::text, false) $$,
  'J-2: reactivate 失敗後も pending 行は変化していない');

-- J-3: 退会済み (approved/inactive/left_at 記録済み・removed_at 無し) も reactivate では復帰できない
--   (2026-12-14 まではここが復帰できた。招待コードからの再参加 = 承認待ちに一本化した)
select public.qa_login_as('55555555-5555-4555-a555-000000000005'); -- removed_u (removed_at 無しの退会済み行)
select is(
  (public.reactivate_own_membership('66666666-6666-4666-a666-000000000001')->>'success')::boolean,
  false,
  'J-3: 退会済みメンバーも reactivate では復帰できない (再参加は招待コードから承認待ちに)');
select public.qa_logout();

select results_eq(
  $$ select role, status::text, is_active, left_at
     from public.team_memberships
     where team_id = '66666666-6666-4666-a666-000000000001'
       and user_id = '55555555-5555-4555-a555-000000000005' $$,
  $$ values ('user'::text, 'approved'::text, false, '2026-06-15'::date) $$,
  'J-4: reactivate 失敗後も退会済みの行は変化していない (非アクティブ・left_at のまま)');

-- J-5: 存在しない team_id はメンバーシップ無しエラー
select public.qa_login_as('55555555-5555-4555-a555-000000000007'); -- active_u
select is(
  (public.reactivate_own_membership('66666666-6666-4666-a666-0000000000ff')->>'success')::boolean,
  false,
  'J-5: 未所属チームの reactivate はエラー');

-- J-6: active な自分のメンバーシップは reactivate 対象外（is_active=false 条件を満たさない）
select is(
  (public.reactivate_own_membership('66666666-6666-4666-a666-000000000001')->>'success')::boolean,
  false,
  'J-6: 既に active なメンバーシップへの reactivate もエラー');
select public.qa_logout();

-- =============================================================================
-- K. SQLERRM 汎用化: 内部エラー詳細をクライアントに漏らさない
--    テスト用に一時トリガーで team_memberships INSERT を必ず失敗させ、
--    WHEN OTHERS 経路の戻り値に内部トークンが含まれないことを検証する。
--    （migration の関数・ポリシーは変更しない。トリガーは rollback で消える）
-- =============================================================================
create function public.qa_leak_trigger() returns trigger language plpgsql as $$
begin
  raise exception 'QA_SENSITIVE_LEAK_TOKEN internal_column=% role=%', TG_OP, current_user;
end $$;

create trigger qa_leak_bi before insert on public.team_memberships
  for each row execute function public.qa_leak_trigger();

-- 新規 joiner をもう一人用意（INSERT 枝に確実に入るユーザー）
insert into auth.users (id, email) values
  ('55555555-5555-4555-a555-0000000000ee', 'qa-rpc-leakprobe@example.test');
insert into public.users (id, name)
values ('55555555-5555-4555-a555-0000000000ee', 'qa-rpc-leakprobe@example.test')
on conflict (id) do nothing;

select public.qa_login_as('55555555-5555-4555-a555-0000000000ee');

select is(
  public.request_join_team('QA-RPC-CODE-1')->>'error',
  '処理中にエラーが発生しました',
  'K-1: 内部例外発生時は汎用エラーメッセージのみ返す');

select isnt(
  public.request_join_team('QA-RPC-CODE-1')->>'error',
  null,
  'K-2: 例外時も success/error 構造の jsonb を返す（未捕捉例外を外へ漏らさない）');

select ok(
  position('QA_SENSITIVE_LEAK_TOKEN' in (public.request_join_team('QA-RPC-CODE-1')->>'error')) = 0,
  'K-3: 戻り値の error に内部トークン(QA_SENSITIVE_LEAK_TOKEN)が含まれない');

select ok(
  position('current_user' in (public.request_join_team('QA-RPC-CODE-1')->>'error')) = 0
  and position('team_memberships' in (public.request_join_team('QA-RPC-CODE-1')->>'error')) = 0,
  'K-4: 戻り値の error に内部実装名(current_user / team_memberships)が含まれない');

select is(
  public.request_join_team('QA-RPC-CODE-1')->>'code',
  'internalError',
  'K-5 (v2 D9): 内部例外のときは code = internalError を返す (各言語の文言に引き当てる)');

select public.qa_logout();

drop trigger qa_leak_bi on public.team_memberships;

-- =============================================================================
-- L (Sprint Contract v2 D9, 2026-12-14): エラーに code を足し、日本語の error も残す
--   アプリは code で各言語の文言に引き当てる。配布済みの古いアプリは error (日本語) をそのまま出すので消さない。
--   code の値: authRequired / invalidInviteCode / alreadyMember / alreadyPending / joinFailed / internalError
-- =============================================================================
select public.qa_login_as('55555555-5555-4555-a555-000000000002'); -- joiner (pending)
select is(
  (select row(r->>'success', r->>'code', r->>'error')::text from (select public.request_join_team('QA-RPC-CODE-1') r) x),
  row('false', 'alreadyPending', '既に参加申請中です。承認をお待ちください')::text,
  'L-1: 承認待ちの重複申請は code = alreadyPending、error は日本語のまま');
select is(
  (select row(r->>'code', r->>'error')::text from (select public.request_join_team('WRONG-CODE-XYZ') r) x),
  row('invalidInviteCode', '招待コードが正しくありません')::text,
  'L-2: 存在しない招待コードは code = invalidInviteCode');
select is(public.request_join_team('   ')->>'code', 'invalidInviteCode',
  'L-3: 空白だけの招待コードも code = invalidInviteCode');
select is(public.request_join_team(null)->>'code', 'invalidInviteCode',
  'L-4: NULL の招待コードも code = invalidInviteCode');
select public.qa_logout();

select public.qa_login_as('55555555-5555-4555-a555-000000000007'); -- active_u
select is(
  (select row(r->>'code', r->>'error')::text from (select public.request_join_team('QA-RPC-CODE-1') r) x),
  row('alreadyMember', '既にこのチームに参加しています')::text,
  'L-5: 参加済みの人の申請は code = alreadyMember');
select public.qa_logout();

select public.qa_login_authenticated_no_claims();
select is(
  (select row(r->>'code', r->>'error')::text from (select public.request_join_team('QA-RPC-CODE-1') r) x),
  row('authRequired', '認証が必要です')::text,
  'L-6: 未認証は code = authRequired');
select public.qa_logout();

-- 成功したときは code を付けない (membership を返す)
insert into auth.users (id, email) values
  ('55555555-5555-4555-a555-0000000000f1', 'qa-rpc-codeprobe@example.test');
insert into public.users (id, name)
values ('55555555-5555-4555-a555-0000000000f1', 'qa-rpc-codeprobe@example.test')
on conflict (id) do nothing;
select public.qa_login_as('55555555-5555-4555-a555-0000000000f1');
select is(
  (select row(r->>'success', r->>'code', r->'membership'->>'status')::text from (select public.request_join_team('QA-RPC-CODE-1') r) x),
  row('true', null, 'pending')::text,
  'L-7: 成功したときは code を付けず、membership (pending) を返す');
select public.qa_logout();

select * from finish();
rollback;
