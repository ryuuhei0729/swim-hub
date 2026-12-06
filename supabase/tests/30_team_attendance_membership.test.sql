-- =============================================================================
-- pgTAP: team_attendance の本人の行は「その練習・大会のチームの現役メンバー」だけが書ける
--        (20261202000010_team_attendance_require_membership.sql / 総点検 2026-11-29 F15)
--
-- 観点:
--   A-01〜02: 現役メンバーは、行が無い練習・大会に自分の出欠行を作れる
--   A-03〜04: チームに入っていない人・脱退した元メンバーは、自分の行でも作れない
--   A-05〜07: upsert (onConflict practice_id,user_id / competition_id,user_id) が本人・管理者で通る
--             (web の useMyAttendanceSaver を upsert にしたときの経路)
--   A-08:     管理者は行が無い予定にメンバーの行を代理で作れる (従来どおり)
--   A-09:     メンバーは他のメンバーの行を作れない (従来どおり)
--   A-10a:    WHERE 付きの UPDATE で自分の行を所属していないチームの練習へ付け替えられない
--             (修正前も SELECT ポリシーが新しい行に掛かって止まっていた。回帰防止用)
--   A-10b:    WHERE の無い UPDATE でも付け替えられない (修正前は SELECT ポリシーが掛からず通っていた)
--   A-11:     脱退した元メンバーは、在籍中に作られた自分の行を更新できない
--   A-12:     チームに入っていない人は upsert の形でも自分の行を作れない
--
-- 実行: ローカル Supabase (migration 適用済み) で `supabase test db`、または
--       bash supabase/tests/fixtures/run_pgtap.sh。フィクスチャは rollback で消える。
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;

select plan(15);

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
-- フィクスチャ (postgres = BYPASSRLS)
--   a  : team1 の管理者
--   m  : team1 の一般メンバー
--   o  : どのチームにも入っていない
--   x  : team1 を脱退した元メンバー (在籍中の出欠行が残っている)
--   m2 : team1 の一般メンバー。出欠行を練習1の1行だけ持つ (WHERE の無い UPDATE の対象を1行にするため)
--   team2: a だけが管理者。m は入っていない (付け替え先)
-- -----------------------------------------------------------------------------
insert into auth.users (id, email)
select ('c3000000-0000-4000-a000-0000000000' || s)::uuid, 'qa-att-' || s || '@example.test'
from (values ('0a'), ('0b'), ('0c'), ('0d'), ('0e')) v(s);

insert into public.users (id, name)
select id, email from auth.users where email like 'qa-att-%@example.test'
on conflict (id) do nothing;

insert into public.teams (id, name, invite_code, created_by) values
  ('d3000000-0000-4000-a000-000000000001', 'QA Att Team1', 'QA-ATT-T1', 'c3000000-0000-4000-a000-00000000000a'),
  ('d3000000-0000-4000-a000-000000000002', 'QA Att Team2', 'QA-ATT-T2', 'c3000000-0000-4000-a000-00000000000a');

insert into public.team_memberships (team_id, user_id, role, status, is_active, joined_at, left_at) values
  ('d3000000-0000-4000-a000-000000000001', 'c3000000-0000-4000-a000-00000000000a', 'admin', 'approved', true,  '2026-01-01', null),
  ('d3000000-0000-4000-a000-000000000001', 'c3000000-0000-4000-a000-00000000000b', 'user',  'approved', true,  '2026-01-01', null),
  ('d3000000-0000-4000-a000-000000000001', 'c3000000-0000-4000-a000-00000000000d', 'user',  'approved', false, '2026-01-01', '2026-11-01'),
  ('d3000000-0000-4000-a000-000000000001', 'c3000000-0000-4000-a000-00000000000e', 'user',  'approved', true,  '2026-01-01', null),
  ('d3000000-0000-4000-a000-000000000002', 'c3000000-0000-4000-a000-00000000000a', 'admin', 'approved', true,  '2026-01-01', null);

-- 練習・大会 (作成時のトリガが現役メンバーの出欠行を作るので、テストの前提に合わせて消す)
insert into public.practices (id, user_id, team_id, title, date) values
  ('e3000000-0000-4000-a000-000000000001', 'c3000000-0000-4000-a000-00000000000a',
   'd3000000-0000-4000-a000-000000000001', 'QA Att 練習1', '2026-12-10'),
  ('e3000000-0000-4000-a000-000000000002', 'c3000000-0000-4000-a000-00000000000a',
   'd3000000-0000-4000-a000-000000000001', 'QA Att 練習2', '2026-12-11'),
  ('e3000000-0000-4000-a000-000000000003', 'c3000000-0000-4000-a000-00000000000a',
   'd3000000-0000-4000-a000-000000000002', 'QA Att team2 の練習', '2026-12-12');

insert into public.competitions (id, title, date, pool_type, team_id, created_by) values
  ('f3000000-0000-4000-a000-000000000001', 'QA Att 大会1', '2026-12-20', 1,
   'd3000000-0000-4000-a000-000000000001', 'c3000000-0000-4000-a000-00000000000a');

delete from public.team_attendance
where practice_id in ('e3000000-0000-4000-a000-000000000001', 'e3000000-0000-4000-a000-000000000002',
                      'e3000000-0000-4000-a000-000000000003')
   or competition_id = 'f3000000-0000-4000-a000-000000000001';

-- 元メンバー x の在籍中の行 (練習2)
insert into public.team_attendance (id, user_id, practice_id, status) values
  ('a3000000-0000-4000-a000-000000000001', 'c3000000-0000-4000-a000-00000000000d',
   'e3000000-0000-4000-a000-000000000002', 'present');

-- m2 の行 (練習1)
insert into public.team_attendance (id, user_id, practice_id, status) values
  ('a3000000-0000-4000-a000-000000000002', 'c3000000-0000-4000-a000-00000000000e',
   'e3000000-0000-4000-a000-000000000001', 'present');

-- -----------------------------------------------------------------------------
-- 現役メンバー m
-- -----------------------------------------------------------------------------
select public.qa_login_as('c3000000-0000-4000-a000-00000000000b');

select lives_ok($$
  insert into public.team_attendance (user_id, practice_id, status)
  values ('c3000000-0000-4000-a000-00000000000b', 'e3000000-0000-4000-a000-000000000001', 'present')
$$, 'A-01: 現役メンバーは行が無い練習に自分の出欠行を作れる');

select lives_ok($$
  insert into public.team_attendance (user_id, competition_id, status)
  values ('c3000000-0000-4000-a000-00000000000b', 'f3000000-0000-4000-a000-000000000001', 'present')
$$, 'A-02: 現役メンバーは行が無い大会に自分の出欠行を作れる');

select lives_ok($$
  insert into public.team_attendance (user_id, practice_id, status)
  values ('c3000000-0000-4000-a000-00000000000b', 'e3000000-0000-4000-a000-000000000001', 'absent')
  on conflict (practice_id, user_id) do update set status = excluded.status
$$, 'A-05a: 本人の upsert (練習・既存の行あり) が通る');
select is(
  (select status from public.team_attendance
   where practice_id = 'e3000000-0000-4000-a000-000000000001'
     and user_id = 'c3000000-0000-4000-a000-00000000000b'),
  'absent', 'A-05b: 本人の upsert で既存の行が更新される');

select lives_ok($$
  insert into public.team_attendance (user_id, competition_id, status)
  values ('c3000000-0000-4000-a000-00000000000b', 'f3000000-0000-4000-a000-000000000001', 'other')
  on conflict (competition_id, user_id) do update set status = excluded.status
$$, 'A-06: 本人の upsert (大会・既存の行あり) が通る');

select throws_ok($$
  insert into public.team_attendance (user_id, practice_id, status)
  values ('c3000000-0000-4000-a000-00000000000a', 'e3000000-0000-4000-a000-000000000002', 'present')
$$, '42501', null, 'A-09: メンバーは他のメンバー (管理者) の出欠行を作れない');

select throws_ok($$
  update public.team_attendance set practice_id = 'e3000000-0000-4000-a000-000000000003'
  where practice_id = 'e3000000-0000-4000-a000-000000000001'
    and user_id = 'c3000000-0000-4000-a000-00000000000b'
$$, '42501', null, 'A-10a: WHERE 付きの UPDATE で自分の行を所属していないチームの練習へ付け替えられない (回帰防止)');

select public.qa_logout();

-- WHERE の無い UPDATE は SELECT ポリシーが掛からず、UPDATE ポリシーだけで検査される
select public.qa_login_as('c3000000-0000-4000-a000-00000000000e');
select throws_ok($$
  update public.team_attendance set practice_id = 'e3000000-0000-4000-a000-000000000003'
$$, '42501', null, 'A-10b: WHERE の無い UPDATE でも自分の行を所属していないチームの練習へ付け替えられない');
select public.qa_logout();

-- -----------------------------------------------------------------------------
-- チームに入っていない o / 元メンバー x
-- -----------------------------------------------------------------------------
select public.qa_login_as('c3000000-0000-4000-a000-00000000000c');
select throws_ok($$
  insert into public.team_attendance (user_id, practice_id, status)
  values ('c3000000-0000-4000-a000-00000000000c', 'e3000000-0000-4000-a000-000000000001', 'present')
$$, '42501', null, 'A-03: チームに入っていない人は自分の出欠行でも作れない');
select throws_ok($$
  insert into public.team_attendance (user_id, practice_id, status)
  values ('c3000000-0000-4000-a000-00000000000c', 'e3000000-0000-4000-a000-000000000002', 'present')
  on conflict (practice_id, user_id) do update set status = excluded.status
$$, '42501', null, 'A-12: チームに入っていない人は upsert の形でも自分の出欠行を作れない');
select public.qa_logout();

select public.qa_login_as('c3000000-0000-4000-a000-00000000000d');
select throws_ok($$
  insert into public.team_attendance (user_id, competition_id, status)
  values ('c3000000-0000-4000-a000-00000000000d', 'f3000000-0000-4000-a000-000000000001', 'present')
$$, '42501', null, 'A-04: 脱退した元メンバーは自分の出欠行でも作れない');
update public.team_attendance set status = 'absent'
where id = 'a3000000-0000-4000-a000-000000000001';
select public.qa_logout();

select is(
  (select status from public.team_attendance where id = 'a3000000-0000-4000-a000-000000000001'),
  'present', 'A-11: 元メンバーは在籍中に作られた自分の行を更新できない (0 行)');

-- -----------------------------------------------------------------------------
-- 管理者 a の代理
-- -----------------------------------------------------------------------------
select public.qa_login_as('c3000000-0000-4000-a000-00000000000a');
select lives_ok($$
  insert into public.team_attendance (user_id, practice_id, status)
  values ('c3000000-0000-4000-a000-00000000000b', 'e3000000-0000-4000-a000-000000000001', 'other')
  on conflict (practice_id, user_id) do update set status = excluded.status
$$, 'A-07: 管理者の代理の upsert (既存の行あり) が通る');
select lives_ok($$
  insert into public.team_attendance (user_id, practice_id, status)
  values ('c3000000-0000-4000-a000-00000000000b', 'e3000000-0000-4000-a000-000000000002', 'present')
$$, 'A-08: 管理者は行が無い予定にメンバーの行を代理で作れる');
select public.qa_logout();

select is(
  (select status from public.team_attendance
   where practice_id = 'e3000000-0000-4000-a000-000000000001'
     and user_id = 'c3000000-0000-4000-a000-00000000000b'),
  'other', 'A-07b: 管理者の upsert で既存の行が更新される');

select * from finish();
rollback;
