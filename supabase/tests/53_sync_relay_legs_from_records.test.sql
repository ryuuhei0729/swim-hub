-- =============================================================================
-- pgTAP: 本人が記録 (records) を直したら、その記録を指すリレーの区間と合計にも反映する
--        (20261217000003_sync_relay_legs_from_records)
--
--   OPS-39: 管理者が代理入力したリレーの区間 (relay_record_legs.leg_time) は record_id で本人の records を指す。
--   本人が記録の編集で records.time / reaction_time を直したら、指している脚の leg_time / reaction_time を同じ値にし、
--   relay_records.total_time には time の差分 (NEW.time - OLD.time) だけを足す (SECURITY DEFINER のトリガ。
--   本人は脚を直接は更新できない)。合計は管理者が入力した値で、区間の総和と一致するとは限らないので、
--   区間の総和で上書きしない (reviewer 指摘 Medium、2026-12-17)。タイムが変わらない更新では合計に触らない。
--   本人が記録を削除しても、区間・合計は残り、脚の record_id だけ NULL になる (既存の FK の ON DELETE SET NULL)。
--
--   1 records に AFTER UPDATE のトリガがある
--   2 トリガの関数は SECURITY DEFINER
--   3 authenticated は関数を直接は実行できない
--   4〜5 本人 (O) が time を 27.50 → 27.30 (0.20 速く) に直すと、脚 L1 の leg_time が 27.30、
--        合計は総和とずれた 110.00 から同じ 0.20 だけ下がって 109.80
--   6 合計は区間の総和 (107.80) で上書きしない
--   7 同じリレーの他の脚 (L2〜L4) は変わらない
--   8〜9 reaction_time だけ直すと、脚の reaction_time が同じ値になり、合計 (総和とずれた 109.80) は変わらない
--   10〜11 time が同じ値の更新 (メモだけ直す) では、脚と合計は何も変わらない (管理者が脚を直した値を上書きしない)
--   12 脚 (27.20) と記録 (27.30) がずれている状態で記録を 27.00 に直すと、脚は 27.00、
--      合計は脚が動いた量 (-0.20) だけ動く (記録の差分 -0.30 ではない。実装は更新前の leg_time を基準にする)
--   13 time <= 0 には直しても、脚にも合計にも写さない (leg_time > 0 の CHECK に当たらず、元の値のまま)
--   14〜15 1 つの記録を 2 つのリレーの脚が指していれば、両方の脚を直し、両方の合計が同じ差分 (-0.60) だけ動く
--        (どちらの合計も総和とずれている: R2 118.50 / 総和 118.00、R3 113.00 / 総和 114.00)
--   16 記録を指していない脚・他のリレー (Z) は変わらない
--   17〜19 本人が記録を削除すると、脚と合計は残り、脚の record_id だけ NULL になる
--   20 本人は relay_record_legs を直接は更新できない (トリガ経由だけ)
--
-- 実行: bash supabase/tests/fixtures/run_pgtap.sh 53 (全フィクスチャは rollback で消える)
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;

select plan(20);

create function public.qa53_login_as(p_uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid::text, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

create function public.qa53_logout() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '', true);
  perform set_config('role', 'postgres', true);
end $$;

create function public.qa53_leg(p_id uuid) returns public.relay_record_legs language sql as $$
  select * from public.relay_record_legs where id = p_id
$$;

create function public.qa53_total(p_id uuid) returns numeric language sql as $$
  select total_time from public.relay_records where id = p_id
$$;

-- -----------------------------------------------------------------------------
-- フィクスチャ (5353....-...-0000000000NN)
--   01 チーム T の管理者 A   02 O (記録の持ち主)   03 M (別のメンバー)
--   大会 C (T)
--   記録: RO (O、50m 自由形 27.50 / RT 0.65)  RM (M、50m 自由形 26.80)  RB (O、50m 平泳ぎ 33.00)
--   合計は管理者が入力した値で、区間の総和とわざとずらしてある (総和で上書きすると値が変わって分かるように)
--   リレー R1 (フリー 4×50): L1 → RO 27.50 / L2 → RM 26.80 / L3 → 記録なし 27.00 / L4 → 記録なし 26.70
--                            区間の総和 108.00 / 合計 110.00
--   リレー R2 (メドレー 4×50): L5 → RB 33.00 / L6〜L8 → 記録なし 30.00・28.00・27.00  総和 118.00 / 合計 118.50
--   リレー R3 (フリー 4×50): L9 → RB 33.00 (RB を 2 つのリレーが指す) / L10〜L12 記録なし 27.00 ×3  総和 114.00 / 合計 113.00
--   リレー Z  (フリー 4×50): どの記録も指さない。合計 110.00
-- -----------------------------------------------------------------------------
insert into auth.users (id, email)
select ('53530000-0000-4000-a000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'qa-srl-' || n || '@example.test'
from generate_series(1, 3) n;
insert into public.users (id, name)
select id, email from auth.users where email like 'qa-srl-%@example.test'
on conflict (id) do nothing;

insert into public.teams (id, name, invite_code, created_by) values
  ('53531000-0000-4000-a000-000000000001', 'QA SRL T', 'QA-SRL-T', '53530000-0000-4000-a000-000000000001');
insert into public.team_memberships (team_id, user_id, role, status, is_active, joined_at, is_swimmer) values
  ('53531000-0000-4000-a000-000000000001', '53530000-0000-4000-a000-000000000001', 'admin', 'approved', true, '2026-01-01', true),
  ('53531000-0000-4000-a000-000000000001', '53530000-0000-4000-a000-000000000002', 'user',  'approved', true, '2026-01-01', true),
  ('53531000-0000-4000-a000-000000000001', '53530000-0000-4000-a000-000000000003', 'user',  'approved', true, '2026-01-01', true);

insert into public.competitions (id, user_id, team_id, date, title, pool_type) values
  ('53533000-0000-4000-a000-000000000001', '53530000-0000-4000-a000-000000000001', '53531000-0000-4000-a000-000000000001', '2026-11-20', 'QA SRL 大会', 0);

insert into public.records (id, user_id, competition_id, team_id, style_id, time, reaction_time, pool_type, is_relaying, note) values
  ('53534000-0000-4000-a000-0000000000a1', '53530000-0000-4000-a000-000000000002', '53533000-0000-4000-a000-000000000001', '53531000-0000-4000-a000-000000000001', 2, 27.50, 0.65, 0, false, null),
  ('53534000-0000-4000-a000-0000000000a2', '53530000-0000-4000-a000-000000000003', '53533000-0000-4000-a000-000000000001', '53531000-0000-4000-a000-000000000001', 2, 26.80, null, 0, true, null),
  ('53534000-0000-4000-a000-0000000000a3', '53530000-0000-4000-a000-000000000002', '53533000-0000-4000-a000-000000000001', '53531000-0000-4000-a000-000000000001', 9, 33.00, null, 0, false, null);

insert into public.relay_records (id, team_id, competition_id, relay_kind, leg_distance, leg_count, pool_type, gender_category, total_time) values
  ('53532000-0000-4000-a000-000000000001', '53531000-0000-4000-a000-000000000001', '53533000-0000-4000-a000-000000000001', 'free',   50, 4, 0, 'male', 110.00),
  ('53532000-0000-4000-a000-000000000002', '53531000-0000-4000-a000-000000000001', '53533000-0000-4000-a000-000000000001', 'medley', 50, 4, 0, 'male', 118.50),
  ('53532000-0000-4000-a000-000000000003', '53531000-0000-4000-a000-000000000001', '53533000-0000-4000-a000-000000000001', 'free',   50, 4, 0, 'mixed', 113.00),
  ('53532000-0000-4000-a000-0000000000ff', '53531000-0000-4000-a000-000000000001', '53533000-0000-4000-a000-000000000001', 'free',   50, 4, 0, 'female', 110.00);

insert into public.relay_record_legs (id, relay_record_id, leg_index, user_id, style_id, leg_time, reaction_time, record_id) values
  ('53535000-0000-4000-a000-000000000001', '53532000-0000-4000-a000-000000000001', 0, '53530000-0000-4000-a000-000000000002', 2, 27.50, 0.65, '53534000-0000-4000-a000-0000000000a1'),
  ('53535000-0000-4000-a000-000000000002', '53532000-0000-4000-a000-000000000001', 1, '53530000-0000-4000-a000-000000000003', 2, 26.80, null, '53534000-0000-4000-a000-0000000000a2'),
  ('53535000-0000-4000-a000-000000000003', '53532000-0000-4000-a000-000000000001', 2, null, 2, 27.00, null, null),
  ('53535000-0000-4000-a000-000000000004', '53532000-0000-4000-a000-000000000001', 3, null, 2, 26.70, null, null),
  ('53535000-0000-4000-a000-000000000005', '53532000-0000-4000-a000-000000000002', 0, '53530000-0000-4000-a000-000000000002', 9, 33.00, null, '53534000-0000-4000-a000-0000000000a3'),
  ('53535000-0000-4000-a000-000000000006', '53532000-0000-4000-a000-000000000002', 1, null, 13, 30.00, null, null),
  ('53535000-0000-4000-a000-000000000007', '53532000-0000-4000-a000-000000000002', 2, null, 17, 28.00, null, null),
  ('53535000-0000-4000-a000-000000000008', '53532000-0000-4000-a000-000000000002', 3, null, 2, 27.00, null, null),
  ('53535000-0000-4000-a000-000000000009', '53532000-0000-4000-a000-000000000003', 0, '53530000-0000-4000-a000-000000000002', 9, 33.00, null, '53534000-0000-4000-a000-0000000000a3'),
  ('53535000-0000-4000-a000-000000000010', '53532000-0000-4000-a000-000000000003', 1, null, 2, 27.00, null, null),
  ('53535000-0000-4000-a000-000000000011', '53532000-0000-4000-a000-000000000003', 2, null, 2, 27.00, null, null),
  ('53535000-0000-4000-a000-000000000012', '53532000-0000-4000-a000-000000000003', 3, null, 2, 27.00, null, null),
  ('53535000-0000-4000-a000-000000000021', '53532000-0000-4000-a000-0000000000ff', 0, null, 2, 27.50, null, null),
  ('53535000-0000-4000-a000-000000000022', '53532000-0000-4000-a000-0000000000ff', 1, null, 2, 27.50, null, null),
  ('53535000-0000-4000-a000-000000000023', '53532000-0000-4000-a000-0000000000ff', 2, null, 2, 27.50, null, null),
  ('53535000-0000-4000-a000-000000000024', '53532000-0000-4000-a000-0000000000ff', 3, null, 2, 27.50, null, null);

-- =============================================================================
select has_trigger('public', 'records', 'sync_relay_legs_from_record',
  '1: records に sync_relay_legs_from_record のトリガがある');
select ok((select prosecdef from pg_proc where oid = 'public.sync_relay_legs_from_record()'::regprocedure),
  '2: トリガの関数は SECURITY DEFINER (本人に relay_record_legs の更新権限が無くても書ける)');
select ok(not has_function_privilege('authenticated', 'public.sync_relay_legs_from_record()', 'execute'),
  '3: authenticated は関数を直接は実行できない');

-- 本人 O が記録 RO の time を 0.20 速く直す (27.50 → 27.30)
select public.qa53_login_as('53530000-0000-4000-a000-000000000002');
update public.records set time = 27.30 where id = '53534000-0000-4000-a000-0000000000a1';
select public.qa53_logout();

select is((public.qa53_leg('53535000-0000-4000-a000-000000000001')).leg_time, 27.30::numeric,
  '4: 本人が time を 27.50 → 27.30 に直すと、記録を指す脚 L1 の leg_time も 27.30');
select is(public.qa53_total('53532000-0000-4000-a000-000000000001'), 109.80::numeric,
  '5: リレー R1 の合計は、総和とずれた 110.00 から同じ 0.20 だけ下がって 109.80 (差分だけ足す)');
select isnt(public.qa53_total('53532000-0000-4000-a000-000000000001'),
  (select sum(leg_time) from public.relay_record_legs where relay_record_id = '53532000-0000-4000-a000-000000000001'),
  '6: 合計は区間の総和 (107.80) で上書きしない');
select is(
  (select string_agg(leg_time::text, ',' order by leg_index) from public.relay_record_legs
    where relay_record_id = '53532000-0000-4000-a000-000000000001' and leg_index > 0),
  '26.80,27.00,26.70',
  '7: 同じリレーの他の脚 (L2〜L4) は変わらない');

-- reaction_time だけ直す (合計 109.80 は総和 107.80 とずれたまま)
select public.qa53_login_as('53530000-0000-4000-a000-000000000002');
update public.records set reaction_time = 0.58 where id = '53534000-0000-4000-a000-0000000000a1';
select public.qa53_logout();

select is((public.qa53_leg('53535000-0000-4000-a000-000000000001')).reaction_time, 0.58::numeric,
  '8: reaction_time だけ直すと、脚 L1 の reaction_time も同じ値になる');
select is(public.qa53_total('53532000-0000-4000-a000-000000000001'), 109.80::numeric,
  '9: reaction_time だけの変更では、総和とずれた合計 (109.80) も変わらない (総和 107.80 で上書きしない)');

-- 管理者が脚を 27.20・合計を 109.90 に直した後、本人がメモだけ直す (time は同じ値)
update public.relay_record_legs set leg_time = 27.20 where id = '53535000-0000-4000-a000-000000000001';
update public.relay_records set total_time = 109.90 where id = '53532000-0000-4000-a000-000000000001';
select public.qa53_login_as('53530000-0000-4000-a000-000000000002');
update public.records set note = 'メモだけ直す', time = 27.30 where id = '53534000-0000-4000-a000-0000000000a1';
select public.qa53_logout();

select is((public.qa53_leg('53535000-0000-4000-a000-000000000001')).leg_time, 27.20::numeric,
  '10: time が同じ値の更新 (メモだけ) では、脚は何も変わらない (管理者が直した 27.20 のまま)');
select is(public.qa53_total('53532000-0000-4000-a000-000000000001'), 109.90::numeric,
  '11: time が同じ値の更新では、合計にも触らない (管理者が直した 109.90 のまま)');

-- 脚 (管理者が直した 27.20) と記録 (27.30) がずれている状態で、本人が記録を 27.00 に直す
select public.qa53_login_as('53530000-0000-4000-a000-000000000002');
update public.records set time = 27.00 where id = '53534000-0000-4000-a000-0000000000a1';
select public.qa53_logout();
select ok(
  (public.qa53_leg('53535000-0000-4000-a000-000000000001')).leg_time = 27.00
    and public.qa53_total('53532000-0000-4000-a000-000000000001') = 109.70,
  '12: 脚と記録がずれていても、脚は 27.00 になり、合計は脚が動いた量 (-0.20) だけ動く (109.90 → 109.70)');

-- time を 0 にしても脚にも合計にも写さない
select public.qa53_login_as('53530000-0000-4000-a000-000000000002');
update public.records set time = 0 where id = '53534000-0000-4000-a000-0000000000a1';
select public.qa53_logout();
select ok(
  (public.qa53_leg('53535000-0000-4000-a000-000000000001')).leg_time = 27.00
    and public.qa53_total('53532000-0000-4000-a000-000000000001') = 109.70,
  '13: time を 0 に直しても、脚 (27.00) にも合計 (109.70) にも写さない (leg_time > 0 の CHECK にも当たらない)');

-- 1 つの記録 RB を 2 つのリレー (R2・R3) の脚が指す。33.00 → 32.40 (0.60 速く)
select public.qa53_login_as('53530000-0000-4000-a000-000000000002');
update public.records set time = 32.40 where id = '53534000-0000-4000-a000-0000000000a3';
select public.qa53_logout();

select is(
  (select string_agg(leg_time::text, ',' order by id) from public.relay_record_legs
    where id in ('53535000-0000-4000-a000-000000000005', '53535000-0000-4000-a000-000000000009')),
  '32.40,32.40',
  '14: 1 つの記録を 2 つのリレーの脚 (L5・L9) が指していれば、両方の脚を直す');
select is(
  array[public.qa53_total('53532000-0000-4000-a000-000000000002'), public.qa53_total('53532000-0000-4000-a000-000000000003')],
  array[117.90, 112.40]::numeric[],
  '15: 両方のリレーの合計が同じ差分 (-0.60) だけ動く (R2: 118.50 → 117.90 / R3: 113.00 → 112.40。総和にはしない)');
select is(public.qa53_total('53532000-0000-4000-a000-0000000000ff'), 110.00::numeric,
  '16: 記録を指す脚の無いリレー Z の合計は変わらない');

-- 本人が記録 RO を削除する
select public.qa53_login_as('53530000-0000-4000-a000-000000000002');
delete from public.records where id = '53534000-0000-4000-a000-0000000000a1';
select public.qa53_logout();

select ok((public.qa53_leg('53535000-0000-4000-a000-000000000001')).id is not null,
  '17: 本人が記録を削除しても、脚 L1 は残る');
select is((public.qa53_leg('53535000-0000-4000-a000-000000000001')).record_id, null::uuid,
  '18: 削除した記録を指していた脚の record_id は NULL になる');
select ok(
  (public.qa53_leg('53535000-0000-4000-a000-000000000001')).leg_time = 27.00
    and public.qa53_total('53532000-0000-4000-a000-000000000001') = 109.70,
  '19: 区間 (27.00) と合計 (109.70) はそのまま残る');

-- 本人が脚を直接書き換えようとする
select public.qa53_login_as('53530000-0000-4000-a000-000000000002');
update public.relay_record_legs set leg_time = 1.00 where id = '53535000-0000-4000-a000-000000000005';
select public.qa53_logout();
select is((public.qa53_leg('53535000-0000-4000-a000-000000000005')).leg_time, 32.40::numeric,
  '20: 本人は relay_record_legs を直接は更新できない (トリガ経由だけ)');

select * from finish();
rollback;
