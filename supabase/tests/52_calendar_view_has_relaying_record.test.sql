-- =============================================================================
-- pgTAP: calendar_view の record 項目に has_relaying_record (20261217000002_calendar_view_has_relaying_record)
--
--   HOME-20: ホームのカレンダーで、引き継ぎ (リレー) の記録があるセルに「R」を付ける。
--   record 項目 (大会単位) の metadata->>'has_relaying_record' は、見ている本人のその大会の records に
--   is_relaying = true の行があれば true、無ければ false。他人の引き継ぎの記録は数えない。
--   列・既存の metadata のキーは変えない (追加のみ)。security_invoker のまま (anon は読めない)。
--
--   1 列は今までと同じ (id, item_type, item_date, title, place, note, metadata)
--   2 security_invoker = true のまま
--   3 個人の大会 C1 (引き継ぎあり + なし) → true
--   4 個人の大会 C2 (引き継ぎなしだけ) → false
--   5 複数日の大会 C1 は、全日程の行が true (2 日分)
--   6 チームの大会 C3: 本人 (U1) は引き継ぎなし、他人 (U2) は引き継ぎあり → U1 には false
--   7 同じ C3 を U2 が見ると true (自分の引き継ぎの記録)
--   8 チームの大会 C4: 本人 (U1) が引き継ぎあり → true
--   9 has_relaying_record は boolean (文字列ではない)
--   10 既存のキー (competition / pool_type / is_multi_day) は残っている
--   11 他人 (U1) の個人の大会 C1 は U2 には出ない
--   12 anon は1行も読めない (権限が無いか、0 行)
--
-- 実行: bash supabase/tests/fixtures/run_pgtap.sh 52 (全フィクスチャは rollback で消える)
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;

select plan(12);

create function public.qa52_login_as(p_uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid::text, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

create function public.qa52_logout() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '', true);
  perform set_config('role', 'postgres', true);
end $$;

-- ログインした人として、大会 p_comp の record 項目の has_relaying_record を日付順に並べて返す (行が無ければ '')
create function public.qa52_relay_flags(p_uid uuid, p_comp uuid) returns text language plpgsql as $$
declare v text;
begin
  perform public.qa52_login_as(p_uid);
  select coalesce(string_agg(cv.metadata->>'has_relaying_record', ',' order by cv.item_date), '') into v
    from public.calendar_view cv
   where cv.item_type = 'record' and cv.id = p_comp;
  perform public.qa52_logout();
  return v;
end $$;

-- ログインした人として、大会 p_comp の record 項目の metadata (最初の 1 行)
create function public.qa52_record_metadata(p_uid uuid, p_comp uuid) returns jsonb language plpgsql as $$
declare v jsonb;
begin
  perform public.qa52_login_as(p_uid);
  select cv.metadata into v from public.calendar_view cv
   where cv.item_type = 'record' and cv.id = p_comp order by cv.item_date limit 1;
  perform public.qa52_logout();
  return v;
end $$;

-- anon として calendar_view の件数。権限が無ければ 'denied'
create function public.qa52_anon_count() returns text language plpgsql as $$
declare v bigint;
begin
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  perform set_config('role', 'anon', true);
  begin
    select count(*) into v from public.calendar_view;
  exception when insufficient_privilege then
    perform public.qa52_logout();
    return 'denied';
  end;
  perform public.qa52_logout();
  return v::text;
end $$;
grant execute on function public.qa52_anon_count() to anon;
grant execute on function public.qa52_logout() to anon;

-- -----------------------------------------------------------------------------
-- フィクスチャ (5252....-...-0000000000NN)
--   01 U1 (本人)   02 U2 (同じチームの別のメンバー)   03 A (チーム T の管理者)
--   C1: U1 の個人の大会 (12/20〜12/21 の 2 日)。U1 の記録: 50m 自由形 (引き継ぎ) + 100m 自由形 (引き継ぎなし)
--   C2: U1 の個人の大会。U1 の記録: 50m 自由形 (引き継ぎなし) だけ
--   C3: チーム T の大会。U1: 引き継ぎなし / U2: 引き継ぎあり
--   C4: チーム T の大会。U1: 引き継ぎあり
-- -----------------------------------------------------------------------------
insert into auth.users (id, email)
select ('52520000-0000-4000-a000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'qa-cvr-' || n || '@example.test'
from generate_series(1, 3) n;
insert into public.users (id, name)
select id, email from auth.users where email like 'qa-cvr-%@example.test'
on conflict (id) do nothing;

insert into public.teams (id, name, invite_code, created_by) values
  ('52521000-0000-4000-a000-000000000001', 'QA CVR T', 'QA-CVR-T', '52520000-0000-4000-a000-000000000003');
insert into public.team_memberships (team_id, user_id, role, status, is_active, joined_at, is_swimmer) values
  ('52521000-0000-4000-a000-000000000001', '52520000-0000-4000-a000-000000000003', 'admin', 'approved', true, '2026-01-01', true),
  ('52521000-0000-4000-a000-000000000001', '52520000-0000-4000-a000-000000000001', 'user',  'approved', true, '2026-01-01', true),
  ('52521000-0000-4000-a000-000000000001', '52520000-0000-4000-a000-000000000002', 'user',  'approved', true, '2026-01-01', true);

insert into public.competitions (id, user_id, team_id, date, end_date, title, pool_type) values
  ('52523000-0000-4000-a000-000000000001', '52520000-0000-4000-a000-000000000001', null, '2026-12-20', '2026-12-21', 'QA CVR C1', 0),
  ('52523000-0000-4000-a000-000000000002', '52520000-0000-4000-a000-000000000001', null, '2026-12-22', null, 'QA CVR C2', 0),
  ('52523000-0000-4000-a000-000000000003', '52520000-0000-4000-a000-000000000003', '52521000-0000-4000-a000-000000000001', '2026-12-23', null, 'QA CVR C3', 0),
  ('52523000-0000-4000-a000-000000000004', '52520000-0000-4000-a000-000000000003', '52521000-0000-4000-a000-000000000001', '2026-12-24', null, 'QA CVR C4', 1);

insert into public.records (id, user_id, competition_id, team_id, style_id, time, pool_type, is_relaying) values
  ('52524000-0000-4000-a000-000000000001', '52520000-0000-4000-a000-000000000001', '52523000-0000-4000-a000-000000000001', null, 2, 26.50, 0, true),
  ('52524000-0000-4000-a000-000000000002', '52520000-0000-4000-a000-000000000001', '52523000-0000-4000-a000-000000000001', null, 3, 58.10, 0, false),
  ('52524000-0000-4000-a000-000000000003', '52520000-0000-4000-a000-000000000001', '52523000-0000-4000-a000-000000000002', null, 2, 27.90, 0, false),
  ('52524000-0000-4000-a000-000000000004', '52520000-0000-4000-a000-000000000001', '52523000-0000-4000-a000-000000000003', '52521000-0000-4000-a000-000000000001', 2, 27.40, 0, false),
  ('52524000-0000-4000-a000-000000000005', '52520000-0000-4000-a000-000000000002', '52523000-0000-4000-a000-000000000003', '52521000-0000-4000-a000-000000000001', 2, 25.80, 0, true),
  ('52524000-0000-4000-a000-000000000006', '52520000-0000-4000-a000-000000000001', '52523000-0000-4000-a000-000000000004', '52521000-0000-4000-a000-000000000001', 2, 26.90, 1, true);

-- =============================================================================
select columns_are('public', 'calendar_view',
  array['id', 'item_type', 'item_date', 'title', 'place', 'note', 'metadata'],
  '1: calendar_view の列は今までと同じ (追加は metadata のキーだけ)');

select ok(
  coalesce((select reloptions from pg_class where oid = 'public.calendar_view'::regclass), array[]::text[])
    @> array['security_invoker=true'],
  '2: calendar_view は security_invoker = true のまま (見ている本人の権限で読む)');

select is(public.qa52_relay_flags('52520000-0000-4000-a000-000000000001', '52523000-0000-4000-a000-000000000001'), 'true,true',
  '3: 個人の大会 C1 (本人の記録に引き継ぎあり) → true');
select is(public.qa52_relay_flags('52520000-0000-4000-a000-000000000001', '52523000-0000-4000-a000-000000000002'), 'false',
  '4: 個人の大会 C2 (本人の記録は引き継ぎなしだけ) → false');
select is(
  (select count(*)::int from regexp_split_to_table(
     public.qa52_relay_flags('52520000-0000-4000-a000-000000000001', '52523000-0000-4000-a000-000000000001'), ',') f
   where f = 'true'),
  2,
  '5: 複数日の大会 C1 は、全日程 (12/20・12/21) の行が true');
select is(public.qa52_relay_flags('52520000-0000-4000-a000-000000000001', '52523000-0000-4000-a000-000000000003'), 'false',
  '6: チームの大会 C3: 本人 (U1) は引き継ぎなし → false (他人 U2 の引き継ぎは数えない)');
select is(public.qa52_relay_flags('52520000-0000-4000-a000-000000000002', '52523000-0000-4000-a000-000000000003'), 'true',
  '7: 同じ C3 を U2 が見ると true (自分の引き継ぎの記録)');
select is(public.qa52_relay_flags('52520000-0000-4000-a000-000000000001', '52523000-0000-4000-a000-000000000004'), 'true',
  '8: チームの大会 C4: 本人 (U1) が引き継ぎあり → true');

select is(
  jsonb_typeof(public.qa52_record_metadata('52520000-0000-4000-a000-000000000001', '52523000-0000-4000-a000-000000000002')->'has_relaying_record'),
  'boolean',
  '9: has_relaying_record は boolean (false も文字列や null ではない)');

select ok(
  (select m ? 'competition' and m ? 'pool_type' and m ? 'is_multi_day' and m ? 'user_id'
     from (select public.qa52_record_metadata('52520000-0000-4000-a000-000000000001', '52523000-0000-4000-a000-000000000001') m) s),
  '10: 既存の metadata のキー (competition / pool_type / is_multi_day / user_id) は残っている');

select is(public.qa52_relay_flags('52520000-0000-4000-a000-000000000002', '52523000-0000-4000-a000-000000000001'), '',
  '11: 他人 (U1) の個人の大会 C1 は U2 には出ない');

select ok(public.qa52_anon_count() in ('denied', '0'),
  '12: anon は1行も読めない (権限が無いか、0 行)');

select * from finish();
rollback;
