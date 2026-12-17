-- =============================================================================
-- pgTAP: relay_record_legs を「脚が指す records の持ち主本人」も読める (20261217000001_relay_record_legs_owner_select)
--
--   Sprint Contract fix5 D5: チームを外れた本人が自分の大会フォームで記録を保存するとき、自分の記録がリレーの脚かどうかを
--   見分けるために relay_record_legs を引く。既存の SELECT (チームの現役・承認済みメンバー) は変えず、持ち主本人の分だけ足す。
--
--   1 ポリシーがある
--   2〜4 チームを外れた持ち主は、自分の記録に付いた脚だけ読める (他人の記録の脚・record_id が NULL の脚は読めない)
--   5 無関係な利用者は1行も読めない
--   6〜7 チームの現役メンバーの今の読み取り (全部の脚) は変わらない
--   8 持ち主でも書き換えはできない (SELECT だけ)
--
-- 実行: bash supabase/tests/fixtures/run_pgtap.sh 51 (全フィクスチャは rollback で消える)
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;

select plan(8);

create function public.qa51_login_as(p_uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid::text, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

create function public.qa51_logout() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '', true);
  perform set_config('role', 'postgres', true);
end $$;

-- 利用者の脚の id を、ログインした人として読む
create function public.qa51_visible_legs(p_uid uuid) returns text language plpgsql as $$
declare v text;
begin
  perform public.qa51_login_as(p_uid);
  select coalesce(string_agg(l.id::text, ',' order by l.id::text), '') into v from public.relay_record_legs l
   where l.relay_record_id = '51512000-0000-4000-a000-000000000001';
  perform public.qa51_logout();
  return v;
end $$;

-- -----------------------------------------------------------------------------
-- フィクスチャ (5151....-...-0000000000NN)
--   01 チーム T の管理者   02 O (T を退会した元メンバー。脚の記録の持ち主)   03 M (T の現役メンバー。脚の記録の持ち主)
--   04 X (どのチームにも入っていない)
--   リレー R1 (T): 脚 L1 → O の記録 / 脚 L2 → M の記録 / 脚 L3 → record_id NULL (記録が消えた脚)
-- -----------------------------------------------------------------------------
insert into auth.users (id, email)
select ('51510000-0000-4000-a000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'qa-rlo-' || n || '@example.test'
from generate_series(1, 4) n;
insert into public.users (id, name)
select id, email from auth.users where email like 'qa-rlo-%@example.test'
on conflict (id) do nothing;

insert into public.teams (id, name, invite_code, created_by) values
  ('51511000-0000-4000-a000-000000000001', 'QA RLO T', 'QA-RLO-T', '51510000-0000-4000-a000-000000000001');
insert into public.team_memberships (team_id, user_id, role, status, is_active, joined_at, left_at, is_swimmer) values
  ('51511000-0000-4000-a000-000000000001', '51510000-0000-4000-a000-000000000001', 'admin', 'approved', true,  '2026-01-01', null, true),
  ('51511000-0000-4000-a000-000000000001', '51510000-0000-4000-a000-000000000002', 'user',  'approved', false, '2026-01-01', '2026-12-01', true),
  ('51511000-0000-4000-a000-000000000001', '51510000-0000-4000-a000-000000000003', 'user',  'approved', true,  '2026-01-01', null, true);

insert into public.competitions (id, user_id, team_id, date, title, pool_type) values
  ('51513000-0000-4000-a000-000000000001', '51510000-0000-4000-a000-000000000001', '51511000-0000-4000-a000-000000000001', '2026-11-20', 'QA RLO 大会', 0);
insert into public.records (id, user_id, competition_id, team_id, style_id, time, pool_type, is_relaying) values
  ('51514000-0000-4000-a000-000000000002', '51510000-0000-4000-a000-000000000002', '51513000-0000-4000-a000-000000000001', '51511000-0000-4000-a000-000000000001', 2, 27.50, 0, false),
  ('51514000-0000-4000-a000-000000000003', '51510000-0000-4000-a000-000000000003', '51513000-0000-4000-a000-000000000001', '51511000-0000-4000-a000-000000000001', 2, 26.80, 0, true);
insert into public.relay_records (id, team_id, competition_id, relay_kind, leg_distance, leg_count, pool_type, gender_category, total_time) values
  ('51512000-0000-4000-a000-000000000001', '51511000-0000-4000-a000-000000000001', '51513000-0000-4000-a000-000000000001', 'free', 50, 4, 0, 'male', 108.00);
insert into public.relay_record_legs (id, relay_record_id, leg_index, user_id, style_id, leg_time, record_id) values
  ('51515000-0000-4000-a000-000000000001', '51512000-0000-4000-a000-000000000001', 0, '51510000-0000-4000-a000-000000000002', 2, 27.50, '51514000-0000-4000-a000-000000000002'),
  ('51515000-0000-4000-a000-000000000002', '51512000-0000-4000-a000-000000000001', 1, '51510000-0000-4000-a000-000000000003', 2, 26.80, '51514000-0000-4000-a000-000000000003'),
  ('51515000-0000-4000-a000-000000000003', '51512000-0000-4000-a000-000000000001', 2, '51510000-0000-4000-a000-000000000002', 2, 27.00, null);

-- =============================================================================
select policies_are('public', 'relay_record_legs',
  array['Record owners can view their relay record legs', 'Team members can view relay record legs',
        'Team admins can insert relay record legs', 'Team admins can update relay record legs', 'Team admins can delete relay record legs'],
  '1: relay_record_legs に「持ち主本人の SELECT」が足され、既存のポリシーはそのまま');

select ok(position('51515000-0000-4000-a000-000000000001' in public.qa51_visible_legs('51510000-0000-4000-a000-000000000002')) > 0,
  '2: チームを外れた O は、自分の記録に付いた脚 (L1) を読める');
select ok(position('51515000-0000-4000-a000-000000000002' in public.qa51_visible_legs('51510000-0000-4000-a000-000000000002')) = 0,
  '3: O は、他人 (M) の記録に付いた脚 (L2) は読めない');
select is(public.qa51_visible_legs('51510000-0000-4000-a000-000000000002'), '51515000-0000-4000-a000-000000000001',
  '4: O が読めるのは L1 だけ (record_id が NULL の脚 L3 も読めない)');
select is(public.qa51_visible_legs('51510000-0000-4000-a000-000000000004'), '',
  '5: どのチームにも入っていない X は1行も読めない');
select is(public.qa51_visible_legs('51510000-0000-4000-a000-000000000003'),
  '51515000-0000-4000-a000-000000000001,51515000-0000-4000-a000-000000000002,51515000-0000-4000-a000-000000000003',
  '6: チームの現役メンバー M は、今までどおり全部の脚 (L1〜L3) を読める');
select is(public.qa51_visible_legs('51510000-0000-4000-a000-000000000001'),
  '51515000-0000-4000-a000-000000000001,51515000-0000-4000-a000-000000000002,51515000-0000-4000-a000-000000000003',
  '7: チームの管理者も、今までどおり全部の脚を読める');

select public.qa51_login_as('51510000-0000-4000-a000-000000000002');
update public.relay_record_legs set leg_time = 1.00 where id = '51515000-0000-4000-a000-000000000001';
select public.qa51_logout();
select is((select leg_time from public.relay_record_legs where id = '51515000-0000-4000-a000-000000000001'), 27.50,
  '8: 持ち主 O でも脚を書き換えることはできない (足したのは SELECT だけ)');

select * from finish();
rollback;
