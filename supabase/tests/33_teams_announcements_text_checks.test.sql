-- =============================================================================
-- pgTAP: チーム名・説明の文字数と、お知らせのタイトル・本文の空をサーバー側でも拒否する
--        (20261202000013_teams_announcements_text_checks.sql / 総点検 2026-11-29 #338 web #111 #116)
--
-- 観点:
--   T-01〜05: チーム名は 50 字まで・説明は 200 字まで (アプリの上限と同じ)。
--             絵文字 50 個 (アプリの maxLength では 100 単位) は DB では 50 字として通る
--   T-06:     既存行を書き換えるときも検査される
--   N-01〜05: お知らせのタイトル・本文は、半角空白・タブ・改行・全角空白だけなら拒否する
--   N-06:     前後に空白があっても中身があれば通る
--   V-01:     4つの制約は VALIDATE 済み (既存データにはみ出しが無い空の DB では NOT VALID のまま残らない)
--
-- 実行: ローカル Supabase (migration 適用済み) で `supabase test db`、または
--       bash supabase/tests/fixtures/run_pgtap.sh。フィクスチャは rollback で消える。
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;

select plan(13);

insert into auth.users (id, email) values
  ('c3300000-0000-4000-a000-00000000000a', 'qa-textchk-a@example.test');
insert into public.users (id, name)
select id, email from auth.users where email like 'qa-textchk-%@example.test'
on conflict (id) do nothing;

insert into public.teams (id, name, invite_code, created_by) values
  ('d3300000-0000-4000-a000-000000000001', 'QA TextChk Team', 'QA-TXTCHK-T1', 'c3300000-0000-4000-a000-00000000000a');

-- -----------------------------------------------------------------------------
-- teams
-- -----------------------------------------------------------------------------
select lives_ok(
  format($$ insert into public.teams (name, created_by) values (%L, 'c3300000-0000-4000-a000-00000000000a') $$,
         repeat('名', 50)),
  'T-01: チーム名 50 字は保存できる');
select throws_ok(
  format($$ insert into public.teams (name, created_by) values (%L, 'c3300000-0000-4000-a000-00000000000a') $$,
         repeat('名', 51)),
  '23514', null, 'T-02: チーム名 51 字は拒否する');
select lives_ok(
  format($$ insert into public.teams (name, description, created_by) values ('QA desc200', %L, 'c3300000-0000-4000-a000-00000000000a') $$,
         repeat('説', 200)),
  'T-03: 説明 200 字は保存できる');
select throws_ok(
  format($$ insert into public.teams (name, description, created_by) values ('QA desc201', %L, 'c3300000-0000-4000-a000-00000000000a') $$,
         repeat('説', 201)),
  '23514', null, 'T-04: 説明 201 字は拒否する');
select lives_ok(
  format($$ insert into public.teams (name, created_by) values (%L, 'c3300000-0000-4000-a000-00000000000a') $$,
         repeat(U&'\+01F3CA', 50)),
  'T-05: 絵文字 50 個のチーム名は保存できる (DB はコードポイントで数えるのでアプリより厳しくない)');
select throws_ok(
  format($$ update public.teams set name = %L where id = 'd3300000-0000-4000-a000-000000000001' $$,
         repeat('名', 51)),
  '23514', null, 'T-06: 既存のチームの名前を 51 字に書き換えられない');

-- -----------------------------------------------------------------------------
-- announcements
-- -----------------------------------------------------------------------------
select throws_ok($$
  insert into public.announcements (team_id, title, content, created_by)
  values ('d3300000-0000-4000-a000-000000000001', '', '本文', 'c3300000-0000-4000-a000-00000000000a')
$$, '23514', null, 'N-01: タイトルが空文字なら拒否する');
select throws_ok($$
  insert into public.announcements (team_id, title, content, created_by)
  values ('d3300000-0000-4000-a000-000000000001', E'  \t ', '本文', 'c3300000-0000-4000-a000-00000000000a')
$$, '23514', null, 'N-02: タイトルが半角空白とタブだけなら拒否する');
select throws_ok($$
  insert into public.announcements (team_id, title, content, created_by)
  values ('d3300000-0000-4000-a000-000000000001', E'　　', '本文', 'c3300000-0000-4000-a000-00000000000a')
$$, '23514', null, 'N-03: タイトルが全角空白だけなら拒否する');
select throws_ok($$
  insert into public.announcements (team_id, title, content, created_by)
  values ('d3300000-0000-4000-a000-000000000001', 'タイトル', E'\n\r\n ', 'c3300000-0000-4000-a000-00000000000a')
$$, '23514', null, 'N-04: 本文が改行と空白だけなら拒否する');
select throws_ok($$
  insert into public.announcements (team_id, title, content, created_by)
  values ('d3300000-0000-4000-a000-000000000001', 'タイトル', '', 'c3300000-0000-4000-a000-00000000000a')
$$, '23514', null, 'N-05: 本文が空文字なら拒否する');
select lives_ok($$
  insert into public.announcements (team_id, title, content, created_by)
  values ('d3300000-0000-4000-a000-000000000001', E'　お知らせ ', E'\n本文\n', 'c3300000-0000-4000-a000-00000000000a')
$$, 'N-06: 前後に空白があっても中身があれば保存できる');

select is(
  (select array_agg(conname::text order by conname) from pg_constraint
   where conname in ('teams_name_length_check', 'teams_description_length_check',
                     'announcements_title_not_blank', 'announcements_content_not_blank')
     and convalidated),
  array['announcements_content_not_blank', 'announcements_title_not_blank',
        'teams_description_length_check', 'teams_name_length_check'],
  'V-01: 4つの制約がすべて VALIDATE 済み');

select * from finish();
rollback;
