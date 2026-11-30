-- =============================================================================
-- pgTAP: 除名したメンバーのカレンダー色を管理者が消せる。他人の色は管理者以外から見えない
--        (20261202000011_calendar_colors_admin_select.sql)
--
-- packages/shared/api/teams/members.ts の remove() は、メンバーシップを is_active = false にしてから
-- deleteTeamCalendarColors で `.eq("team_id").eq("user_id")` の DELETE を送る。その順で再現する
-- (メンバーシップの更新は RLS を通さず postgres で行い、色の DELETE だけを管理者として送る)。
--
-- 観点:
--   C-01:     除名後、管理者の DELETE で除名したメンバーの色の行が消える
--   C-02:     管理者は自チームのメンバーの色を読める (DELETE の対象にするため)
--   C-03〜04: 一般メンバー・他チームの管理者は、他人の色を読めず消せない
--   C-05:     本人は自分の色を読める (従来どおり)
--
-- 実行: ローカル Supabase (migration 適用済み) で `supabase test db`、または
--       bash supabase/tests/fixtures/run_pgtap.sh。フィクスチャは rollback で消える。
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;

select plan(6);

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

-- a: team1 の管理者 / m1, m2: team1 の一般メンバー / b: team2 の管理者 (m2 は team2 にも所属)
insert into auth.users (id, email) values
  ('c3600000-0000-4000-a000-00000000000a', 'qa-calcol-a@example.test'),
  ('c3600000-0000-4000-a000-00000000000b', 'qa-calcol-m1@example.test'),
  ('c3600000-0000-4000-a000-00000000000c', 'qa-calcol-m2@example.test'),
  ('c3600000-0000-4000-a000-00000000000d', 'qa-calcol-b@example.test');
insert into public.users (id, name)
select id, email from auth.users where email like 'qa-calcol-%@example.test'
on conflict (id) do nothing;

insert into public.teams (id, name, invite_code, created_by) values
  ('d3600000-0000-4000-a000-000000000001', 'QA CalCol Team1', 'QA-CALCOL-T1', 'c3600000-0000-4000-a000-00000000000a'),
  ('d3600000-0000-4000-a000-000000000002', 'QA CalCol Team2', 'QA-CALCOL-T2', 'c3600000-0000-4000-a000-00000000000d');
insert into public.team_memberships (team_id, user_id, role, status, is_active, joined_at) values
  ('d3600000-0000-4000-a000-000000000001', 'c3600000-0000-4000-a000-00000000000a', 'admin', 'approved', true, '2026-01-01'),
  ('d3600000-0000-4000-a000-000000000001', 'c3600000-0000-4000-a000-00000000000b', 'user',  'approved', true, '2026-01-01'),
  ('d3600000-0000-4000-a000-000000000001', 'c3600000-0000-4000-a000-00000000000c', 'user',  'approved', true, '2026-01-01'),
  ('d3600000-0000-4000-a000-000000000002', 'c3600000-0000-4000-a000-00000000000d', 'admin', 'approved', true, '2026-01-01'),
  ('d3600000-0000-4000-a000-000000000002', 'c3600000-0000-4000-a000-00000000000c', 'user',  'approved', true, '2026-01-01');

insert into public.user_team_calendar_colors (user_id, team_id, practice_color, competition_color) values
  ('c3600000-0000-4000-a000-00000000000b', 'd3600000-0000-4000-a000-000000000001', '#111111', '#222222'),
  ('c3600000-0000-4000-a000-00000000000c', 'd3600000-0000-4000-a000-000000000001', '#333333', '#444444');

-- m1 を除名 (remove() の UPDATE と同じ値)
update public.team_memberships set is_active = false, left_at = current_date
where team_id = 'd3600000-0000-4000-a000-000000000001' and user_id = 'c3600000-0000-4000-a000-00000000000b';

-- 一般メンバー m2 / 他チームの管理者 b は、他人の色を読めず消せない
select public.qa_login_as('c3600000-0000-4000-a000-00000000000c');
delete from public.user_team_calendar_colors where user_id = 'c3600000-0000-4000-a000-00000000000b';
select is(
  (select count(*)::int from public.user_team_calendar_colors where user_id <> 'c3600000-0000-4000-a000-00000000000c'),
  0, 'C-03: 一般メンバーは他人の色を読めない');
select is(
  (select count(*)::int from public.user_team_calendar_colors where user_id = 'c3600000-0000-4000-a000-00000000000c'),
  1, 'C-05: 本人は自分の色を読める');
select public.qa_logout();

select public.qa_login_as('c3600000-0000-4000-a000-00000000000d');
delete from public.user_team_calendar_colors where user_id = 'c3600000-0000-4000-a000-00000000000c';
select is(
  (select count(*)::int from public.user_team_calendar_colors), 0,
  'C-04a: 他チームの管理者は team1 の色を読めない (m2 が自チームのメンバーでも、team1 の行は見えない)');
select public.qa_logout();

select is(
  (select count(*)::int from public.user_team_calendar_colors
   where team_id = 'd3600000-0000-4000-a000-000000000001'),
  2, 'C-04b: 一般メンバー・他チームの管理者の DELETE では何も消えていない');

-- 管理者 a: deleteTeamCalendarColors と同じ DELETE
select public.qa_login_as('c3600000-0000-4000-a000-00000000000a');
select is(
  (select count(*)::int from public.user_team_calendar_colors
   where team_id = 'd3600000-0000-4000-a000-000000000001'),
  2, 'C-02: 管理者は自チームのメンバーの色を読める');
delete from public.user_team_calendar_colors
where team_id = 'd3600000-0000-4000-a000-000000000001'
  and user_id = 'c3600000-0000-4000-a000-00000000000b';
select public.qa_logout();

select is(
  (select count(*)::int from public.user_team_calendar_colors
   where user_id = 'c3600000-0000-4000-a000-00000000000b'),
  0, 'C-01: 除名後、管理者の DELETE で除名したメンバーの色の行が消える');

select * from finish();
rollback;
