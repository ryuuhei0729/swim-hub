-- =============================================================================
-- pgTAP: F4 所属外のチーム・見えない大会に記録を入れられない
--   (2026-12-11 セキュリティ修正 SPRINT-CONTRACT.md F4-1〜F4-3)
--
-- 攻撃 (AUDIT-FINDINGS F4): records の INSERT / UPDATE の本人の枝は auth.uid() = user_id だけで、
-- team_id / competition_id に他チームのものを指定できる。他チームの大会記録一覧
-- (competition_id だけで引く) に偽の記録が混ざる。
--
--   I-01〜I-08 INSERT: 所属外の team_id・見えない competition_id は拒否 (F4-1)
--   U-01〜U-08 UPDATE: 既存の行の team_id・competition_id を所属外・見えないものに変えられない (F4-2)
--   K-01〜K-12 退会済みメンバーの過去の記録の編集・team_id の null 化・個人記録・所属チームの大会記録・
--              管理者の代理入力・運用者は従来どおり (F4-3)
--
-- 拒否の SQLSTATE は契約で決めていない (RLS なら 42501、トリガーなら実装次第) ため、throws_ok の
-- errcode は null (どのエラーでも可) にし、行が変わっていないことを別に確かめる。
-- どの拒否の文も、実装前の DB では成功する (= 文そのものは正しく、赤の理由は「守りが無い」だけ) ことを
-- 実装前の実行で確かめてある。
--
-- 実行: PGPORT=54397 bash supabase/tests/fixtures/run_pgtap.sh 46 (全フィクスチャは rollback で消える)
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

create function public.qa_login_service() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
  perform set_config('role', 'service_role', true);
end $$;

-- -----------------------------------------------------------------------------
-- フィクスチャ (4646....-...-0000000000NN)
--   01 A   チーム T1 の現役メンバー (攻撃者)       02 B   チーム T2 の管理者
--   03 R   T1 を自分で退会した元メンバー           04 ADM T1 の管理者
--   05 X   どのチームにも入っていない人            06 P   T2 に参加申請中 (pending)
--   07 RM  T1 の管理者に除名された元メンバー
-- 大会: C1 = T1 のチーム大会 / C2 = T2 のチーム大会 / CA = A の個人大会 / CX = X の個人大会
-- 記録: 21 A の個人記録 (team null, 大会 null)      22 A の T1 の大会記録 (T1, C1)
--       23 R の退会前の T1 の大会記録 (T1, C1)     24 RM の除名前の T1 の大会記録 (T1, C1)
--       25 R の退会前の T1 の大会記録 (攻撃用。23 は回帰用で、攻撃の成否に左右されないよう分ける)
-- -----------------------------------------------------------------------------
insert into auth.users (id, email)
select ('46460000-0000-4000-a000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'qa-f4-' || n || '@example.test'
from generate_series(1, 7) n;
insert into public.users (id, name)
select id, email from auth.users where email like 'qa-f4-%@example.test'
on conflict (id) do nothing;

insert into public.teams (id, name, invite_code, created_by) values
  ('46461000-0000-4000-a000-000000000001', 'QA F4 T1', 'QA-F4-T1', '46460000-0000-4000-a000-000000000004'),
  ('46461000-0000-4000-a000-000000000002', 'QA F4 T2', 'QA-F4-T2', '46460000-0000-4000-a000-000000000002');

insert into public.team_memberships (team_id, user_id, role, status, is_active, joined_at, left_at) values
  ('46461000-0000-4000-a000-000000000001', '46460000-0000-4000-a000-000000000004', 'admin', 'approved', true,  '2026-01-01', null),
  ('46461000-0000-4000-a000-000000000001', '46460000-0000-4000-a000-000000000001', 'user',  'approved', true,  '2026-01-01', null),
  ('46461000-0000-4000-a000-000000000001', '46460000-0000-4000-a000-000000000003', 'user',  'approved', false, '2026-01-01', '2026-06-01'),
  ('46461000-0000-4000-a000-000000000001', '46460000-0000-4000-a000-000000000007', 'user',  'approved', true,  '2026-01-01', null),
  ('46461000-0000-4000-a000-000000000002', '46460000-0000-4000-a000-000000000002', 'admin', 'approved', true,  '2026-01-01', null),
  ('46461000-0000-4000-a000-000000000002', '46460000-0000-4000-a000-000000000006', 'user',  'pending',  false, '2026-01-01', null);

insert into public.competitions (id, title, date, team_id, user_id, created_by) values
  ('46462000-0000-4000-a000-000000000001', 'QA F4 C1', '2026-11-01', '46461000-0000-4000-a000-000000000001', null, '46460000-0000-4000-a000-000000000004'),
  ('46462000-0000-4000-a000-000000000002', 'QA F4 C2', '2026-11-02', '46461000-0000-4000-a000-000000000002', null, '46460000-0000-4000-a000-000000000002'),
  ('46462000-0000-4000-a000-000000000003', 'QA F4 CA', '2026-11-03', null, '46460000-0000-4000-a000-000000000001', '46460000-0000-4000-a000-000000000001'),
  ('46462000-0000-4000-a000-000000000005', 'QA F4 CX', '2026-11-05', null, '46460000-0000-4000-a000-000000000005', '46460000-0000-4000-a000-000000000005');

insert into public.records (id, user_id, team_id, competition_id, style_id, time, pool_type, note) values
  ('46463000-0000-4000-a000-000000000021', '46460000-0000-4000-a000-000000000001', null, null, 1, 30.00, 0, 'qa46-a-personal'),
  ('46463000-0000-4000-a000-000000000022', '46460000-0000-4000-a000-000000000001', '46461000-0000-4000-a000-000000000001', '46462000-0000-4000-a000-000000000001', 1, 30.10, 0, 'qa46-a-team'),
  ('46463000-0000-4000-a000-000000000023', '46460000-0000-4000-a000-000000000003', '46461000-0000-4000-a000-000000000001', '46462000-0000-4000-a000-000000000001', 1, 30.20, 0, 'qa46-r-team'),
  ('46463000-0000-4000-a000-000000000024', '46460000-0000-4000-a000-000000000007', '46461000-0000-4000-a000-000000000001', '46462000-0000-4000-a000-000000000001', 1, 30.30, 0, 'qa46-rm-team'),
  ('46463000-0000-4000-a000-000000000025', '46460000-0000-4000-a000-000000000003', '46461000-0000-4000-a000-000000000001', '46462000-0000-4000-a000-000000000001', 1, 30.40, 0, 'qa46-r-team-2');

-- RM を T1 の管理者が除名する (アプリの remove() と同じ UPDATE。removed_at はトリガーが付ける)
select public.qa_login_as('46460000-0000-4000-a000-000000000004');
update public.team_memberships set is_active = false, left_at = current_date
where team_id = '46461000-0000-4000-a000-000000000001' and user_id = '46460000-0000-4000-a000-000000000007';
select public.qa_logout();

-- =============================================================================
-- I. INSERT の拒否 (F4-1)
-- =============================================================================
select public.qa_login_as('46460000-0000-4000-a000-000000000001'); -- A
select throws_ok(
  $$ insert into public.records (user_id, team_id, competition_id, style_id, time, pool_type, note)
     values ('46460000-0000-4000-a000-000000000001', '46461000-0000-4000-a000-000000000002', null, 1, 29.00, 0, 'qa46-attack') $$,
  null, null, 'I-01: 所属していないチーム (T2) の team_id では INSERT できない');
select throws_ok(
  $$ insert into public.records (user_id, team_id, competition_id, style_id, time, pool_type, note)
     values ('46460000-0000-4000-a000-000000000001', null, '46462000-0000-4000-a000-000000000002', 1, 29.00, 0, 'qa46-attack') $$,
  null, null, 'I-02 [攻撃そのもの]: team_id が null でも、見えない他チームの大会 (C2) には INSERT できない');
select throws_ok(
  $$ insert into public.records (user_id, team_id, competition_id, style_id, time, pool_type, note)
     values ('46460000-0000-4000-a000-000000000001', null, '46462000-0000-4000-a000-000000000005', 1, 29.00, 0, 'qa46-attack') $$,
  null, null, 'I-03: 他人の個人大会 (CX) には INSERT できない');
select throws_ok(
  $$ insert into public.records (user_id, team_id, competition_id, style_id, time, pool_type, note)
     values ('46460000-0000-4000-a000-000000000001', '46461000-0000-4000-a000-000000000001', '46462000-0000-4000-a000-000000000002', 1, 29.00, 0, 'qa46-attack') $$,
  null, null, 'I-04: 所属チーム (T1) の team_id でも、見えない大会 (C2) には INSERT できない');
select throws_ok(
  $$ insert into public.records (user_id, team_id, competition_id, style_id, time, pool_type, note)
     values ('46460000-0000-4000-a000-000000000001', '46461000-0000-4000-a000-000000000002', '46462000-0000-4000-a000-000000000001', 1, 29.00, 0, 'qa46-attack') $$,
  null, null, 'I-05: 見える大会 (C1) でも、所属していないチーム (T2) の team_id では INSERT できない');
select public.qa_logout();

select public.qa_login_as('46460000-0000-4000-a000-000000000006'); -- P (T2 に申請中)
select throws_ok(
  $$ insert into public.records (user_id, team_id, competition_id, style_id, time, pool_type, note)
     values ('46460000-0000-4000-a000-000000000006', '46461000-0000-4000-a000-000000000002', '46462000-0000-4000-a000-000000000002', 1, 29.00, 0, 'qa46-attack') $$,
  null, null, 'I-06: 参加申請中 (pending) のチームの team_id・大会では INSERT できない');
select public.qa_logout();

select public.qa_login_as('46460000-0000-4000-a000-000000000003'); -- R (T1 を退会済み)
select throws_ok(
  $$ insert into public.records (user_id, team_id, competition_id, style_id, time, pool_type, note)
     values ('46460000-0000-4000-a000-000000000003', '46461000-0000-4000-a000-000000000001', '46462000-0000-4000-a000-000000000001', 1, 29.00, 0, 'qa46-attack') $$,
  null, null, 'I-07: 退会済みのチーム (T1) の team_id・大会では新しい記録を INSERT できない');
select public.qa_logout();

select is((select count(*)::int from public.records where note = 'qa46-attack'), 0,
  'I-08: I-01〜I-07 の記録は1件も入っていない');

-- =============================================================================
-- U. UPDATE の拒否 (F4-2)
-- =============================================================================
select public.qa_login_as('46460000-0000-4000-a000-000000000001'); -- A
select throws_ok(
  $$ update public.records set team_id = '46461000-0000-4000-a000-000000000002'
     where id = '46463000-0000-4000-a000-000000000021' $$,
  null, null, 'U-01: 個人記録の team_id を所属していないチーム (T2) に変えられない');
select throws_ok(
  $$ update public.records set competition_id = '46462000-0000-4000-a000-000000000002'
     where id = '46463000-0000-4000-a000-000000000021' $$,
  null, null, 'U-02 [攻撃そのもの]: 個人記録の competition_id を見えない他チームの大会 (C2) に変えられない');
select throws_ok(
  $$ update public.records set competition_id = '46462000-0000-4000-a000-000000000005'
     where id = '46463000-0000-4000-a000-000000000021' $$,
  null, null, 'U-03: 個人記録の competition_id を他人の個人大会 (CX) に変えられない');
select throws_ok(
  $$ update public.records set competition_id = '46462000-0000-4000-a000-000000000002'
     where id = '46463000-0000-4000-a000-000000000022' $$,
  null, null, 'U-04: 所属チームの大会記録の competition_id を見えない大会 (C2) に付け替えられない');
select throws_ok(
  $$ update public.records set team_id = '46461000-0000-4000-a000-000000000002', competition_id = '46462000-0000-4000-a000-000000000002'
     where id = '46463000-0000-4000-a000-000000000022' $$,
  null, null, 'U-05: team_id と competition_id を同時に他チームのものへ付け替えられない');
select public.qa_logout();

select public.qa_login_as('46460000-0000-4000-a000-000000000003'); -- R
select throws_ok(
  $$ update public.records set team_id = '46461000-0000-4000-a000-000000000002'
     where id = '46463000-0000-4000-a000-000000000025' $$,
  null, null, 'U-06: 退会済みメンバーも、過去の記録の team_id を所属外のチームに変えられない');
select throws_ok(
  $$ update public.records set competition_id = '46462000-0000-4000-a000-000000000002'
     where id = '46463000-0000-4000-a000-000000000025' $$,
  null, null, 'U-07: 退会済みメンバーも、過去の記録の competition_id を見えない大会に変えられない');
select public.qa_logout();

select results_eq(
  $$ select id::text, team_id::text, competition_id::text from public.records
     where id in ('46463000-0000-4000-a000-000000000021', '46463000-0000-4000-a000-000000000022', '46463000-0000-4000-a000-000000000025')
     order by id $$,
  $$ values ('46463000-0000-4000-a000-000000000021', null::text, null::text),
            ('46463000-0000-4000-a000-000000000022', '46461000-0000-4000-a000-000000000001', '46462000-0000-4000-a000-000000000001'),
            ('46463000-0000-4000-a000-000000000025', '46461000-0000-4000-a000-000000000001', '46462000-0000-4000-a000-000000000001') $$,
  'U-08: U-01〜U-07 の後も team_id・competition_id は元のまま');

-- =============================================================================
-- K. 従来どおり通るもの (F4-3)
-- =============================================================================
-- 退会済みメンバー R は、もう見えない大会 (C1) に紐づいた自分の過去の記録を編集できる
select public.qa_login_as('46460000-0000-4000-a000-000000000003'); -- R
select lives_ok(
  $$ update public.records set note = 'qa46-r-edited' where id = '46463000-0000-4000-a000-000000000023' $$,
  'K-01: 退会済みメンバーは、自分の過去のチーム記録の note を更新できる (team_id・competition_id は変えない)');
select lives_ok(
  $$ update public.records
     set note = 'qa46-r-edited', team_id = '46461000-0000-4000-a000-000000000001', competition_id = '46462000-0000-4000-a000-000000000001'
     where id = '46463000-0000-4000-a000-000000000023' $$,
  'K-01b: 退会済みメンバーは、team_id・competition_id を同じ値のまま SET に含めた更新 (行全体を送る保存) もできる');
select lives_ok(
  $$ update public.records
     set video_path = 'videos/46460000-0000-4000-a000-000000000003/records/46463000-0000-4000-a000-000000000023.mp4',
         video_thumbnail_path = 'thumbnails/46460000-0000-4000-a000-000000000003/records/46463000-0000-4000-a000-000000000023.jpg'
     where id = '46463000-0000-4000-a000-000000000023' $$,
  'K-02: 退会済みメンバーは、自分の過去のチーム記録の動画パスを更新できる');
select lives_ok(
  $$ update public.records set video_path = null, video_thumbnail_path = null
     where id = '46463000-0000-4000-a000-000000000023' $$,
  'K-03: 退会済みメンバーは、自分の過去のチーム記録の動画パスを null にできる (動画削除 API)');
select is(
  (select row(note, video_path, team_id, competition_id)::text from public.records where id = '46463000-0000-4000-a000-000000000023'),
  row('qa46-r-edited', null::text, '46461000-0000-4000-a000-000000000001'::uuid, '46462000-0000-4000-a000-000000000001'::uuid)::text,
  'K-04: K-01〜K-03 は反映され、team_id・competition_id はそのまま (見せかけの成功ではない)');
select lives_ok(
  $$ update public.records set team_id = null where id = '46463000-0000-4000-a000-000000000023' $$,
  'K-05: 退会済みメンバーは、自分の過去の記録の team_id を null にできる');
select public.qa_logout();
select is(
  (select team_id from public.records where id = '46463000-0000-4000-a000-000000000023'),
  null, 'K-06: K-05 の team_id の null 化は反映されている');

-- 除名された元メンバー RM も、自分の過去の記録の note は編集できる (F4 は team_id / competition_id の付け替えだけを止める)
select public.qa_login_as('46460000-0000-4000-a000-000000000007'); -- RM
select lives_ok(
  $$ update public.records set note = 'qa46-rm-edited' where id = '46463000-0000-4000-a000-000000000024' $$,
  'K-07: 除名された元メンバーも、自分の過去のチーム記録の note を更新できる');
select public.qa_logout();
select is(
  (select note from public.records where id = '46463000-0000-4000-a000-000000000024'),
  'qa46-rm-edited', 'K-08: K-07 の note の更新は反映されている');

-- 現役メンバー A の正規の操作
select public.qa_login_as('46460000-0000-4000-a000-000000000001'); -- A
select lives_ok(
  $$ insert into public.records (user_id, team_id, competition_id, style_id, time, pool_type, note)
     values ('46460000-0000-4000-a000-000000000001', null, null, 1, 28.00, 0, 'qa46-ok') $$,
  'K-09: 個人記録 (team_id・competition_id とも null) を INSERT できる');
select lives_ok(
  $$ insert into public.records (user_id, team_id, competition_id, style_id, time, pool_type, note)
     values ('46460000-0000-4000-a000-000000000001', null, '46462000-0000-4000-a000-000000000003', 1, 28.00, 0, 'qa46-ok') $$,
  'K-10: 自分の個人大会 (CA) の記録を INSERT できる');
select lives_ok(
  $$ insert into public.records (user_id, team_id, competition_id, style_id, time, pool_type, note)
     values ('46460000-0000-4000-a000-000000000001', '46461000-0000-4000-a000-000000000001', '46462000-0000-4000-a000-000000000001', 1, 28.00, 0, 'qa46-ok') $$,
  'K-11: 所属チーム (T1) の大会 (C1) の記録を INSERT できる');
select lives_ok(
  $$ insert into public.records (user_id, team_id, competition_id, style_id, time, pool_type, note)
     values ('46460000-0000-4000-a000-000000000001', '46461000-0000-4000-a000-000000000001', null, 1, 28.00, 0, 'qa46-ok') $$,
  'K-12: 所属チーム (T1) の team_id で大会無しの記録を INSERT できる');
select lives_ok(
  $$ insert into public.records (user_id, team_id, competition_id, style_id, time, pool_type, note)
     values ('46460000-0000-4000-a000-000000000001', null, '46462000-0000-4000-a000-000000000001', 1, 28.00, 0, 'qa46-ok') $$,
  'K-13: team_id が null でも、自分に見える所属チームの大会 (C1) の記録は INSERT できる');
select lives_ok(
  $$ update public.records set note = 'qa46-a-team-edited' where id = '46463000-0000-4000-a000-000000000022' $$,
  'K-14: 所属チームの大会記録の note を更新できる');
select lives_ok(
  $$ update public.records set team_id = '46461000-0000-4000-a000-000000000001', competition_id = '46462000-0000-4000-a000-000000000001'
     where id = '46463000-0000-4000-a000-000000000021' $$,
  'K-15: 個人記録を所属チーム (T1) の大会 (C1) に付け替えられる');
select lives_ok(
  $$ update public.records set team_id = null, competition_id = '46462000-0000-4000-a000-000000000003'
     where id = '46463000-0000-4000-a000-000000000021' $$,
  'K-16: 記録を自分の個人大会 (CA) に付け替えられる');
select public.qa_logout();
select is((select count(*)::int from public.records where note = 'qa46-ok'), 5,
  'K-17: K-09〜K-13 の5件は実際に入っている');
select is(
  (select row(team_id, competition_id)::text from public.records where id = '46463000-0000-4000-a000-000000000021'),
  row(null::uuid, '46462000-0000-4000-a000-000000000003'::uuid)::text,
  'K-18: K-15・K-16 の付け替えは反映されている');

-- 管理者の代理入力 (詳細は pgTAP 32)
select public.qa_login_as('46460000-0000-4000-a000-000000000004'); -- ADM
select lives_ok(
  $$ insert into public.records (user_id, team_id, competition_id, style_id, time, pool_type, note)
     values ('46460000-0000-4000-a000-000000000001', '46461000-0000-4000-a000-000000000001', '46462000-0000-4000-a000-000000000001', 1, 27.00, 0, 'qa46-proxy') $$,
  'K-19: 管理者はメンバーの T1 の大会記録を代理で INSERT できる');
select lives_ok(
  $$ update public.records set note = 'qa46-proxy-edited' where id = '46463000-0000-4000-a000-000000000022' $$,
  'K-20: 管理者はメンバーの T1 の大会記録を代理で UPDATE できる');
select public.qa_logout();
select is((select count(*)::int from public.records where note = 'qa46-proxy'), 1,
  'K-21: K-19 の代理入力は実際に入っている');

-- 運用者 (service_role) は今までどおり書ける
select public.qa_login_service();
select lives_ok(
  $$ insert into public.records (user_id, team_id, competition_id, style_id, time, pool_type, note)
     values ('46460000-0000-4000-a000-000000000005', '46461000-0000-4000-a000-000000000002', '46462000-0000-4000-a000-000000000002', 1, 26.00, 0, 'qa46-service') $$,
  'K-22: service_role は任意の team_id・competition_id で INSERT できる');
select lives_ok(
  $$ update public.records set competition_id = '46462000-0000-4000-a000-000000000002'
     where note = 'qa46-service' $$,
  'K-23: service_role は任意の competition_id に UPDATE できる');
select public.qa_logout();

select * from finish();
rollback;
