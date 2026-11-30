-- =============================================================================
-- pgTAP: 保護者アカウントの電話番号を変えられない・ログイン時の更新は通る・
--        storage の保護者向けポリシーが InitPlan で評価される
--        (20261202000017_guardian_protect_phone.sql / 20261202000018_guardian_storage_policies_initplan.sql)
--
-- 観点:
--   G-01〜02: 保護者の phone と phone_change (updateUser({ phone }) の申請) は変えられない
--   G-03〜05: ログイン時などに書かれる列 (last_sign_in_at・raw_app_meta_data) と
--             raw_user_meta_data の更新は通る (raw_user_meta_data は止めない判断。migration を参照)
--   G-06:     保護者でない人の電話番号は今までどおり変えられる
--   G-07:     運用者は解除フラグを立てれば保護者の電話番号を変えられる
--   S-01:     保護者向けの3つの RESTRICTIVE ポリシーが is_guardian_account() を (SELECT ...) で包んでいる
--   S-02〜03: 保護者は storage にアップロードできず、保護者でない人は自分のフォルダにアップロードできる
--   S-04:     INSERT の実行計画で is_guardian_account() が InitPlan になっている
--
-- 実行: ローカル Supabase (migration 適用済み) で `supabase test db`、または
--       bash supabase/tests/fixtures/run_pgtap.sh。フィクスチャは rollback で消える。
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;

select plan(11);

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
-- フィクスチャ: a = team1 の管理者 (保護者ではない) / g = team1 の保護者
-- -----------------------------------------------------------------------------
insert into auth.users (id, email) values
  ('c3500000-0000-4000-a000-00000000000a', 'qa-gdcred-a@example.test'),
  ('c3500000-0000-4000-a000-00000000000c', 'qa-gdcred-g@example.test');
insert into public.users (id, name)
select id, email from auth.users where email like 'qa-gdcred-%@example.test'
on conflict (id) do nothing;

insert into public.teams (id, name, invite_code, created_by) values
  ('d3500000-0000-4000-a000-000000000001', 'QA GdCred Team', 'QA-GDCRED-T1', 'c3500000-0000-4000-a000-00000000000a');
insert into public.team_memberships (team_id, user_id, role, status, is_active, is_swimmer, joined_at) values
  ('d3500000-0000-4000-a000-000000000001', 'c3500000-0000-4000-a000-00000000000a', 'admin',    'approved', true, true,  '2026-01-01'),
  ('d3500000-0000-4000-a000-000000000001', 'c3500000-0000-4000-a000-00000000000c', 'guardian', 'approved', true, false, '2026-01-01');

-- -----------------------------------------------------------------------------
-- auth.users
-- -----------------------------------------------------------------------------
select throws_ok($$
  update auth.users set phone = '819000000001' where id = 'c3500000-0000-4000-a000-00000000000c'
$$, '42501', 'guardian account credentials cannot be changed', 'G-01: 保護者の電話番号は変えられない');
select throws_ok($$
  update auth.users set phone_change = '819000000001' where id = 'c3500000-0000-4000-a000-00000000000c'
$$, '42501', 'guardian account credentials cannot be changed', 'G-02: 保護者の電話番号の変更の申請もできない');
select lives_ok($$
  update auth.users set last_sign_in_at = now(), updated_at = now()
  where id = 'c3500000-0000-4000-a000-00000000000c'
$$, 'G-03: 保護者のログイン時刻の更新は通る');
select lives_ok($$
  update auth.users set raw_app_meta_data = '{"provider":"email","providers":["email"]}'::jsonb
  where id = 'c3500000-0000-4000-a000-00000000000c'
$$, 'G-04: 保護者の raw_app_meta_data の更新は通る');
select lives_ok($$
  update auth.users set raw_user_meta_data = '{"name":"QA"}'::jsonb
  where id = 'c3500000-0000-4000-a000-00000000000c'
$$, 'G-05: 保護者の raw_user_meta_data の更新は通る (止めない判断)');
select lives_ok($$
  update auth.users set phone = '819000000002' where id = 'c3500000-0000-4000-a000-00000000000a'
$$, 'G-06: 保護者でない人の電話番号は変えられる');

select set_config('swimhub.allow_guardian_credential_change', 'on', true);
select lives_ok($$
  update auth.users set phone = '819000000003' where id = 'c3500000-0000-4000-a000-00000000000c'
$$, 'G-07: 運用者は解除フラグを立てれば保護者の電話番号を変えられる');
select set_config('swimhub.allow_guardian_credential_change', '', true);

-- -----------------------------------------------------------------------------
-- storage.objects
-- -----------------------------------------------------------------------------
select is(
  (select count(*)::int from pg_policies
   where schemaname = 'storage' and tablename = 'objects'
     and permissive = 'RESTRICTIVE'
     and policyname like 'Guardian accounts cannot %'
     and coalesce(qual, '( SELECT is_guardian_account()') like '%( SELECT is_guardian_account()%'
     and coalesce(with_check, '( SELECT is_guardian_account()') like '%( SELECT is_guardian_account()%'),
  3, 'S-01: 保護者向けの3つの RESTRICTIVE ポリシーが is_guardian_account() を (SELECT ...) で包んでいる');

select public.qa_login_as('c3500000-0000-4000-a000-00000000000c');
select throws_ok($$
  insert into storage.objects (bucket_id, name)
  values ('profile-images', 'c3500000-0000-4000-a000-00000000000c/avatar.png')
$$, '42501', null, 'S-02: 保護者は自分のフォルダにもアップロードできない');
select public.qa_logout();

select public.qa_login_as('c3500000-0000-4000-a000-00000000000a');
select lives_ok($$
  insert into storage.objects (bucket_id, name)
  values ('profile-images', 'c3500000-0000-4000-a000-00000000000a/avatar.png')
$$, 'S-03: 保護者でない人は自分のフォルダにアップロードできる');
select public.qa_logout();

-- EXPLAIN は RLS を通る role で取る (postgres は BYPASSRLS なのでポリシーが計画に出ない)
create function pg_temp.qa_plan_text() returns text language plpgsql as $$
declare
  v_line text;
  v_out text := '';
begin
  for v_line in
    execute $q$explain (costs off) delete from storage.objects
               where bucket_id = 'profile-images' and name = 'x'$q$
  loop
    v_out := v_out || v_line || E'\n';
  end loop;
  return v_out;
end $$;
grant execute on function pg_temp.qa_plan_text() to authenticated;

select public.qa_login_as('c3500000-0000-4000-a000-00000000000a');
-- 包んでいないと Filter に `NOT is_guardian_account()` が行ごとの式として出る。
-- 包むと InitPlan の結果 ((InitPlan n).col1) に置き換わり、関数名は計画に出ない
select doesnt_match(
  pg_temp.qa_plan_text(),
  'is_guardian_account\(\)',
  'S-04: storage.objects の DELETE の計画で is_guardian_account() が行ごとの式として残っていない (InitPlan になる)');
select public.qa_logout();

select * from finish();
rollback;
