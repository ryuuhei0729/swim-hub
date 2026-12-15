-- =============================================================================
-- pgTAP: Sprint Contract v2 追加分 (2026-12-14) D1・D2
--
--   T (D1) Free の練習タイムの上限 18 件は「入力したタイム」(time > 0) だけで数える。
--          enforce_free_practice_times_limit を CREATE OR REPLACE で time > 0 の行だけ数え、
--          NEW が time <= 0 なら判定しない。配布済みの古い mobile が空欄 (time = 0) の行を送っても、
--          入力 18 件以内なら通る。UPDATE で time を 0 → 正の値に変える経路は抜け道にしない
--   L (D2) 練習ログテンプレートは Premium を含む全員 10 件まで (BEFORE INSERT トリガ、HINT template_limit)。
--          既に 11 件以上ある人のデータは消さず、増やせないだけ。更新・削除はできる
--
-- Premium・免除 (Premium の期間に超えて保存したログ) の扱いは 29 の D 節がそのまま確かめる。
-- 実行: bash supabase/tests/fixtures/run_pgtap.sh 49 (全フィクスチャは rollback で消える)。
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;

select plan(31);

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

-- 実行した SQL が失敗したら HINT を返す (成功なら 'ok')。throws_ok は HINT を見られないため
create function pg_temp.qa_hint_of(p_sql text) returns text language plpgsql as $$
declare
  v_hint text;
begin
  execute p_sql;
  return 'ok';
exception when others then
  get stacked diagnostics v_hint = pg_exception_hint;
  return coalesce(nullif(v_hint, ''), 'no hint: ' || sqlstate);
end $$;

-- -----------------------------------------------------------------------------
-- フィクスチャ (4949....-...-0000000000NN)
--   01 Free の利用者 (個人練習 P1、ログ L1〜L5)
--   02 Premium の利用者 (テンプレート)
--   03 Free の利用者 (テンプレートを既に 12 件持つ)
--   04 Free の利用者 (テンプレート 0 件。01 とは別に数える確認)
-- -----------------------------------------------------------------------------
insert into auth.users (id, email)
select ('49490000-0000-4000-a000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'qa-v2l-' || n || '@example.test'
from generate_series(1, 4) n;

insert into public.users (id, name)
select id, email from auth.users where email like 'qa-v2l-%@example.test'
on conflict (id) do nothing;

update public.user_subscriptions set plan = 'premium', status = 'active', premium_expires_at = null
where id = '49490000-0000-4000-a000-000000000002';

insert into public.practices (id, user_id, team_id, date) values
  ('49491000-0000-4000-a000-000000000001', '49490000-0000-4000-a000-000000000001', null, '2026-12-01');

insert into public.practice_logs (id, user_id, practice_id, style, rep_count, set_count, distance) values
  ('49492000-0000-4000-a000-000000000001', '49490000-0000-4000-a000-000000000001', '49491000-0000-4000-a000-000000000001', 'Fr', 5, 4, 50),
  ('49492000-0000-4000-a000-000000000002', '49490000-0000-4000-a000-000000000001', '49491000-0000-4000-a000-000000000001', 'Fr', 5, 4, 50),
  ('49492000-0000-4000-a000-000000000003', '49490000-0000-4000-a000-000000000001', '49491000-0000-4000-a000-000000000001', 'Fr', 5, 4, 50),
  ('49492000-0000-4000-a000-000000000004', '49490000-0000-4000-a000-000000000001', '49491000-0000-4000-a000-000000000001', 'Fr', 5, 4, 50),
  ('49492000-0000-4000-a000-000000000005', '49490000-0000-4000-a000-000000000001', '49491000-0000-4000-a000-000000000001', 'Fr', 5, 4, 50);

-- 03 は既に 12 件 (トリガを入れる前のデータ / 運用者が入れたデータを想定し、ユーザートリガを止めて入れる)
alter table public.practice_log_templates disable trigger user;
insert into public.practice_log_templates (user_id, name, style)
select '49490000-0000-4000-a000-000000000003', 'qa-old-' || n, 'Fr' from generate_series(1, 12) n;
alter table public.practice_log_templates enable trigger user;

-- =============================================================================
-- T (D1) 入力したタイム (time > 0) だけを数える
-- =============================================================================
select public.qa_login_as('49490000-0000-4000-a000-000000000001');

-- 古い mobile: 5 本 × 4 セット = 20 マスのうち 3 本だけ入力し、空欄 17 マスを time = 0 で送る
select lives_ok(
  $$ insert into public.practice_times (practice_log_id, user_id, set_number, rep_number, time)
     select '49492000-0000-4000-a000-000000000001', '49490000-0000-4000-a000-000000000001',
            (n - 1) / 5 + 1, (n - 1) % 5 + 1, case when n <= 3 then 30 + n else 0 end
     from generate_series(1, 20) n $$,
  'T-1: 20 マス中 3 本だけ入力 (空欄 17 マスは time = 0) なら、1 回の INSERT で保存できる');

select lives_ok(
  $$ insert into public.practice_times (practice_log_id, user_id, set_number, rep_number, time)
     select '49492000-0000-4000-a000-000000000002', '49490000-0000-4000-a000-000000000001',
            (n - 1) / 5 + 1, (n - 1) % 5 + 1, case when n <= 18 then 30 + n else 0 end
     from generate_series(1, 20) n $$,
  'T-2: 入力 18 本 + 空欄 2 マス (計 20 行) は保存できる (境界: ちょうど 18)');

select lives_ok(
  $$ insert into public.practice_times (practice_log_id, user_id, set_number, rep_number, time)
     values ('49492000-0000-4000-a000-000000000002', '49490000-0000-4000-a000-000000000001', 5, 1, 0) $$,
  'T-3: 入力 18 本のログに、空欄 (time = 0) の行を足すことはできる (判定しない)');

select is(
  pg_temp.qa_hint_of($$ insert into public.practice_times (practice_log_id, user_id, set_number, rep_number, time)
     values ('49492000-0000-4000-a000-000000000002', '49490000-0000-4000-a000-000000000001', 5, 2, 40) $$),
  'practice_time_limit',
  'T-4: 入力 18 本のログに 19 本目 (time > 0) は入れられない (HINT practice_time_limit)');

select throws_ok(
  $$ insert into public.practice_times (practice_log_id, user_id, set_number, rep_number, time)
     select '49492000-0000-4000-a000-000000000003', '49490000-0000-4000-a000-000000000001',
            (n - 1) / 5 + 1, (n - 1) % 5 + 1, 30 + n
     from generate_series(1, 19) n $$,
  '23514', null,
  'T-5: 1 回の INSERT で入力 19 本は入れられない');

-- UPDATE: 空欄 → 入力 の書き換えは抜け道にならない
select is(
  pg_temp.qa_hint_of($$ update public.practice_times set time = 45
     where practice_log_id = '49492000-0000-4000-a000-000000000002' and set_number = 4 and rep_number = 4 $$),
  'practice_time_limit',
  'T-6: 入力 18 本のログで、空欄 (time = 0) の行を UPDATE で正の値にして 19 本目にすることはできない');

select is(
  (select count(*)::int from public.practice_times
    where practice_log_id = '49492000-0000-4000-a000-000000000002' and time > 0),
  18, 'T-7: T-4〜T-6 の後も、入力済みは 18 本のまま');

select lives_ok(
  $$ update public.practice_times set time = 50
     where practice_log_id = '49492000-0000-4000-a000-000000000001' and set_number = 1 and rep_number = 5 $$,
  'T-8: 入力 3 本のログで空欄を UPDATE で入力にする (4 本目) ことはできる');

select lives_ok(
  $$ update public.practice_times set time = time + 1
     where practice_log_id = '49492000-0000-4000-a000-000000000002' and time > 0 and set_number = 1 and rep_number = 1 $$,
  'T-9: 入力 18 本のログで、入力済みのタイムを別の値に直すことはできる (件数は増えない)');

select lives_ok(
  $$ update public.practice_times set time = 0
     where practice_log_id = '49492000-0000-4000-a000-000000000002' and set_number = 1 and rep_number = 2 $$,
  'T-10: 入力済みを空欄 (time = 0) に戻すことはできる');

select lives_ok(
  $$ update public.practice_times set time = 33
     where practice_log_id = '49492000-0000-4000-a000-000000000002' and set_number = 1 and rep_number = 2 $$,
  'T-11: T-10 で 17 本になったので、空欄をもう一度入力にして 18 本に戻せる');

-- 別のログへの付け替え (practice_log_id の UPDATE) も入力済みだけで数える
select lives_ok(
  $$ insert into public.practice_times (practice_log_id, user_id, set_number, rep_number, time)
     select '49492000-0000-4000-a000-000000000004', '49490000-0000-4000-a000-000000000001',
            (n - 1) / 5 + 1, (n - 1) % 5 + 1, 30 + n
     from generate_series(1, 18) n $$,
  'T-12: 別のログ (L4) に入力 18 本を入れられる (上限はログごと)');
select is(
  pg_temp.qa_hint_of($$ update public.practice_times set practice_log_id = '49492000-0000-4000-a000-000000000004'
     where practice_log_id = '49492000-0000-4000-a000-000000000001' and set_number = 1 and rep_number = 1 $$),
  'practice_time_limit',
  'T-13: 入力済みのタイムを、入力 18 本のログへ付け替えることはできない');
select lives_ok(
  $$ update public.practice_times set practice_log_id = '49492000-0000-4000-a000-000000000004'
     where practice_log_id = '49492000-0000-4000-a000-000000000001' and time = 0 and set_number = 4 and rep_number = 5 $$,
  'T-14: 空欄の行は、入力 18 本のログへ付け替えても判定しない');

select public.qa_logout();

-- T-15: 回帰: 空欄も負の値も、入力の件数に数えない (time <= 0 は判定しない)
select public.qa_login_as('49490000-0000-4000-a000-000000000001');
select lives_ok(
  $$ insert into public.practice_times (practice_log_id, user_id, set_number, rep_number, time)
     select '49492000-0000-4000-a000-000000000005', '49490000-0000-4000-a000-000000000001',
            (n - 1) / 5 + 1, (n - 1) % 5 + 1, case when n <= 18 then 30 + n when n = 19 then 0 else -1 end
     from generate_series(1, 20) n $$,
  'T-15: 入力 18 本 + time = 0 + time < 0 の行は保存できる (time <= 0 は数えない)');
select public.qa_logout();

-- =============================================================================
-- L (D2) 練習ログテンプレートは全員 10 件まで
-- =============================================================================
-- Free の 01: 10 件までは作れ、11 件目は作れない
select public.qa_login_as('49490000-0000-4000-a000-000000000001');
select lives_ok(
  $$ insert into public.practice_log_templates (user_id, name, style)
     select '49490000-0000-4000-a000-000000000001', 'qa-free-' || n, 'Fr' from generate_series(1, 9) n $$,
  'L-1: Free の利用者は 9 件まで作れる');
select lives_ok(
  $$ insert into public.practice_log_templates (user_id, name, style)
     values ('49490000-0000-4000-a000-000000000001', 'qa-free-10', 'Fr') $$,
  'L-2: 10 件目も作れる (境界)');
select is(
  pg_temp.qa_hint_of($$ insert into public.practice_log_templates (user_id, name, style)
     values ('49490000-0000-4000-a000-000000000001', 'qa-free-11', 'Fr') $$),
  'template_limit',
  'L-3: 11 件目は作れない (HINT template_limit)');
select is(
  pg_temp.qa_hint_of($$ insert into public.practice_log_templates (user_id, name, style)
     select '49490000-0000-4000-a000-000000000001', 'qa-free-multi-' || n, 'Fr' from generate_series(1, 2) n $$),
  'template_limit',
  'L-4: 1 回の INSERT で 2 件まとめても 11 件目以降は作れない');
select is((select count(*)::int from public.practice_log_templates where user_id = '49490000-0000-4000-a000-000000000001'), 10,
  'L-5: L-3・L-4 の後も 10 件のまま');

-- 10 件ある状態でも、更新 (使用回数・お気に入り・名前) と削除はできる
select lives_ok(
  $$ update public.practice_log_templates set use_count = use_count + 1, last_used_at = now(), is_favorite = true, name = 'qa-free-renamed'
     where user_id = '49490000-0000-4000-a000-000000000001' and name = 'qa-free-1' $$,
  'L-6: 10 件ある状態でもテンプレートを更新できる');
select lives_ok(
  $$ delete from public.practice_log_templates where user_id = '49490000-0000-4000-a000-000000000001' and name = 'qa-free-2' $$,
  'L-7: 10 件ある状態でも削除できる');
select lives_ok(
  $$ insert into public.practice_log_templates (user_id, name, style)
     values ('49490000-0000-4000-a000-000000000001', 'qa-free-after-delete', 'Fr') $$,
  'L-8: 1 件消して 9 件になれば、また 10 件目を作れる');
select public.qa_logout();

-- Premium の 02 も 10 件まで
select public.qa_login_as('49490000-0000-4000-a000-000000000002');
select lives_ok(
  $$ insert into public.practice_log_templates (user_id, name, style)
     select '49490000-0000-4000-a000-000000000002', 'qa-premium-' || n, 'Fr' from generate_series(1, 10) n $$,
  'L-9: Premium の利用者も 10 件までは作れる');
select is(
  pg_temp.qa_hint_of($$ insert into public.practice_log_templates (user_id, name, style)
     values ('49490000-0000-4000-a000-000000000002', 'qa-premium-11', 'Fr') $$),
  'template_limit',
  'L-10: Premium の利用者も 11 件目は作れない');
select public.qa_logout();

-- 既に 12 件ある 03: データは消えず、増やせないだけ
select is((select count(*)::int from public.practice_log_templates where user_id = '49490000-0000-4000-a000-000000000003'), 12,
  'L-11: 既に 12 件ある人のテンプレートは消えていない');
select public.qa_login_as('49490000-0000-4000-a000-000000000003');
select is(
  pg_temp.qa_hint_of($$ insert into public.practice_log_templates (user_id, name, style)
     values ('49490000-0000-4000-a000-000000000003', 'qa-old-13', 'Fr') $$),
  'template_limit',
  'L-12: 既に 12 件ある人は 13 件目を作れない');
select lives_ok(
  $$ update public.practice_log_templates set use_count = use_count + 1 where user_id = '49490000-0000-4000-a000-000000000003' $$,
  'L-13: 既に 12 件ある人も、既存のテンプレートを使える (更新できる)');
select lives_ok(
  $$ delete from public.practice_log_templates
      where id in (select id from public.practice_log_templates
                    where user_id = '49490000-0000-4000-a000-000000000003' order by name limit 3) $$,
  'L-14: 既に 12 件ある人も削除できる (9 件になる)');
select lives_ok(
  $$ insert into public.practice_log_templates (user_id, name, style)
     values ('49490000-0000-4000-a000-000000000003', 'qa-old-new', 'Fr') $$,
  'L-15: 9 件まで減らせば、また作れる');
select public.qa_logout();

-- 件数は利用者ごと (01 が 10 件でも 04 は作れる)
select public.qa_login_as('49490000-0000-4000-a000-000000000004');
select lives_ok(
  $$ insert into public.practice_log_templates (user_id, name, style)
     values ('49490000-0000-4000-a000-000000000004', 'qa-other-1', 'Fr') $$,
  'L-16: 件数は利用者ごとに数える (他の人が 10 件でも作れる)');
select public.qa_logout();

select * from finish();
rollback;
