-- =============================================================================
-- pgTAP: MCP の修正・削除の RPC (PR2b)
--   mcp_update_record / mcp_update_competition / mcp_update_practice_log / mcp_update_practice /
--   mcp_delete_record / mcp_delete_practice
--
-- 仕様: docs/specs/mcp-server.md 4章「修正」「削除」「修正・削除の対象外」・14章 (PR2b の細部)
--   完了条件 A7 (他人の行が対象に入らない)・A9 (保護者)・A10 (入れ替えで入れ直しが拒否されたら元の行が残る)・
--   A11 (チームの行の拒否)・A18 (種目・距離の変更とラップ)・A19 (大会の水路の変更)・A20 (大会の移動)
--   - SECURITY INVOKER・search_path = public・authenticated だけが実行できる
--   - 対象は本人の個人の行だけ。他人・チーム・存在しない id は、どれも同じ P0002 で内容を漏らさない
--   - created_via を変えない。無料の上限は DB のトリガ (免除を含む) に任せ、拒否されたら関数ごと巻き戻る
--   - 削除の連鎖は既存の外部キー (ラップ・ログ・タイム・免除は CASCADE、受け渡しの表は SET NULL)
--
-- ===== payload と返り値の形 (★ QA が決めた。apps/mcp/__tests__/fixtures/updateRpcFake.ts の冒頭と同じ) =====
-- 共通
--   「変えない項目」は set にキーを入れない。キーがあれば null でもその値にする。set の user_id・team_id・created_via・
--   created_by・id は使わない。最初に保護者を判定する (対象が無くても 42501・hint guardian_read_only)
--   対象外: ERRCODE P0002・message 'not_found'・hint = 入力の項目名
--     ('record_id' / 'competition_id' / 'practice_id' / 'practice_log_id'、移し先の大会は 'competition')
--   成り立たない依頼: ERRCODE 22023・hint = 入力の項目名 ('splits' / 'times' / 'pool' / 'end_date')
-- mcp_update_record(p_payload jsonb) returns jsonb
--   p_payload = { "id", "set": { "time"?, "reaction_time"?, "note"?, "style_id"?, "pool_type"? },
--                 "splits"?: [{ "distance", "split_time" }],
--                 "competition"?: { "mode": "existing", "id" } | { "mode": "new", "id", "title", "date", "end_date", "place", "pool_type" } }
--   返り値    = { "before": Rec, "after": Rec }
--     Rec = { "id", "style_id", "time", "reaction_time", "note", "pool_type",
--             "competition": { "id", "title", "date", "end_date", "place", "pool_type" } | null,
--             "splits": [{ "distance", "split_time" }] (距離の順) }
-- mcp_update_competition(p_payload jsonb) returns jsonb
--   p_payload = { "id", "set": { "title"?, "date"?, "end_date"?, "place"?, "pool_type"? } }
--   返り値    = { "before": Comp, "after": Comp, "pool_changed_record_count": int (水路が変わった本人の記録の件数) }
--     Comp = { "id", "title", "date", "end_date", "place", "pool_type" }
-- mcp_update_practice_log(p_payload jsonb) returns jsonb
--   p_payload = { "id", "set": { "style"?, "swim_category"?, "distance"?, "rep_count"?, "set_count"?, "circle"?, "note"? },
--                 "times"?: [秒, ...] (1 本目から。set_number / rep_number は変更後の rep_count で RPC が振る) }
--   返り値    = { "before": Log, "after": Log }
--     Log = { "id", "practice_id", "style", "swim_category", "distance", "rep_count", "set_count", "circle", "note",
--             "times": [{ "set_number", "rep_number", "time" }] (セット・本数の順) }
-- mcp_update_practice(p_payload jsonb) returns jsonb
--   p_payload = { "id", "set": { "date"?, "title"?, "place"?, "note"? } }
--   返り値    = { "before": Prac, "after": Prac }   Prac = { "id", "date", "title", "place", "note" }
-- mcp_delete_record(p_payload jsonb) returns jsonb       p_payload = { "id" }   返り値 = { "deleted": Rec }
-- mcp_delete_practice(p_payload jsonb) returns jsonb     p_payload = { "id" }
--   返り値 = { "deleted": { "id", "date", "title", "place", "note", "log_count", "time_count" } }
--
--   Google カレンダーと連携した練習・大会 (google_event_id あり) の修正 (mcp_update_practice・mcp_update_competition) と
--   削除 (mcp_delete_practice) は、本人の行かを確かめた後で 22023・hint 'google_calendar' (14.2)
--   記録が大会に紐づくなら、その大会が見えて team_id が null のときだけ対象 (見えないチームの大会に入った記録は P0002。14.2)
--
-- 外部キーの実測 (2026-12-09、ローカル DB): records・practices・practice_logs を参照する外部キーは全部 CASCADE か SET NULL で、
-- 削除を止める参照は無い。timer_handoffs.consumed_record_id・scanner_handoffs.consumed_practice_id・
-- milestone_achievements・relay_record_legs は SET NULL、split_times・practice_times・practice_logs・免除の表・
-- record_feedbacks (チームの記録にしか付かない) は CASCADE。J・K 章で受け渡しの表を確かめる
--
-- 呼び出しは public.qa_call で包む (43 番と同じ): 例外を {"error": SQLSTATE, "hint", "message"} にして返し、
-- 関数の中の書き込みを全部巻き戻す。関数がまだ無くても (42883) ファイルは止まらない。
--
-- 実行: bash supabase/tests/fixtures/run_pgtap.sh 44
--       (隔離 DB なら PGPORT=54399 bash supabase/tests/fixtures/run_pgtap.sh 44)
-- 全フィクスチャは rollback で消える。
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;

select plan(195);

create function public.qa_login_as(p_uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_uid::text, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

create function public.qa_login_without_sub() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('role', 'authenticated')::text, true);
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

create function public.qa_call(p_key text, p_fn text, p_payload jsonb) returns jsonb language plpgsql as $$
declare
  v jsonb;
  v_state text;
  v_hint text;
  v_msg text;
begin
  begin
    execute format('select public.%I($1)', p_fn) into v using p_payload;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_hint = pg_exception_hint, v_msg = message_text;
    v := jsonb_build_object('error', v_state, 'hint', nullif(v_hint, ''), 'message', v_msg);
  end;
  perform set_config('qa.' || p_key, coalesce(v::text, 'null'), true);
  return v;
end $$;

create function public.qa_ret(p_key text) returns jsonb language sql as $$
  select current_setting('qa.' || p_key)::jsonb
$$;

-- 例外の SQLSTATE と hint だけ (message は見ない)
create function public.qa_err(p_key text) returns jsonb language sql as $$
  select jsonb_build_object('error', public.qa_ret(p_key) ->> 'error', 'hint', public.qa_ret(p_key) ->> 'hint')
$$;

create function public.qa_id(p_prefix text, p_n int) returns uuid language sql immutable as $$
  select (p_prefix || '-0000-4000-a000-' || lpad(p_n::text, 12, '0'))::uuid
$$;
create function public.qa_u(n int) returns uuid language sql immutable as $$ select public.qa_id('44440000', n) $$;
create function public.qa_c(n int) returns uuid language sql immutable as $$ select public.qa_id('44441000', n) $$;
create function public.qa_r(n int) returns uuid language sql immutable as $$ select public.qa_id('44442000', n) $$;
create function public.qa_p(n int) returns uuid language sql immutable as $$ select public.qa_id('44443000', n) $$;
create function public.qa_l(n int) returns uuid language sql immutable as $$ select public.qa_id('44444000', n) $$;

-- 記録のラップを (距離, タイム) の距離順の配列で
create function public.qa_splits(p_record uuid) returns text language sql as $$
  select coalesce(string_agg(trim_scale(distance)::text || ':' || split_time::text, ',' order by distance), '')
    from public.split_times where record_id = p_record
$$;
-- 練習ログのタイムを (セット-本数:タイム) の順の配列で
create function public.qa_times(p_log uuid) returns text language sql as $$
  select coalesce(string_agg(set_number::text || '-' || rep_number::text || ':' || time::text, ',' order by set_number, rep_number), '')
    from public.practice_times where practice_log_id = p_log
$$;
create function public.qa_keys(p jsonb) returns text[] language sql immutable as $$
  select array_agg(k order by k) from jsonb_object_keys(p) k
$$;

-- -----------------------------------------------------------------------------
-- フィクスチャ (postgres)   ID: 4444xxxx-0000-4000-a000-0000000000NN
--   ユーザー (qa_u) 01 swimmer (無料・チーム T の管理者) / 02 other (無料・チーム T のメンバー) / 03 guardian / 04 premium
--   大会 (qa_c)  01 本人の短水路 / 02 本人の長水路 / 03 他人の大会 / 04 チーム T の大会 (user_id は 01) /
--               05 本人の短水路 (水路の変更用。本人の記録 3件 + 他人の記録 1件) / 06 本人の年末大会 (12-20〜21) / 08 premium の大会
--   記録 (qa_r) は各章の頭に書く
-- -----------------------------------------------------------------------------
insert into auth.users (id, email)
select public.qa_u(n), 'qa-mcp-update-' || n || '@example.test' from generate_series(1, 4) n;
insert into public.users (id, name)
select id, email from auth.users where email like 'qa-mcp-update-%@example.test'
on conflict (id) do nothing;

update public.user_subscriptions set plan = 'premium', status = 'active', premium_expires_at = null where id = public.qa_u(4);

insert into public.teams (id, name, invite_code, created_by) values
  (public.qa_id('44448000', 1), 'QA MCP UPDATE T', 'QA-MCP-UPDATE-T', public.qa_u(1));
insert into public.team_memberships (team_id, user_id, role, status, is_active, joined_at, is_swimmer) values
  (public.qa_id('44448000', 1), public.qa_u(1), 'admin',    'approved', true, '2026-01-01', true),
  (public.qa_id('44448000', 1), public.qa_u(2), 'user',     'approved', true, '2026-01-01', true),
  (public.qa_id('44448000', 1), public.qa_u(3), 'guardian', 'approved', true, '2026-01-01', false);

insert into public.competitions (id, user_id, created_by, team_id, title, date, end_date, pool_type) values
  (public.qa_c(1), public.qa_u(1), public.qa_u(1), null, 'QA 本人の短水路', '2026-11-01', null, 0),
  (public.qa_c(2), public.qa_u(1), public.qa_u(1), null, 'QA 本人の長水路', '2026-11-02', null, 1),
  (public.qa_c(3), public.qa_u(2), public.qa_u(2), null, 'QA 他人の大会', '2026-11-03', null, 0),
  (public.qa_c(4), public.qa_u(1), public.qa_u(1), public.qa_id('44448000', 1), 'QA チームの大会', '2026-11-04', null, 0),
  (public.qa_c(5), public.qa_u(1), public.qa_u(1), null, 'QA 水路を変える大会', '2026-11-05', null, 0),
  (public.qa_c(6), public.qa_u(1), public.qa_u(1), null, 'QA 年末大会', '2026-12-20', '2026-12-21', 0),
  (public.qa_c(8), public.qa_u(4), public.qa_u(4), null, 'QA premium の大会', '2026-11-08', null, 0);

-- 記録 (style 2 = 50m Fr・3 = 100m Fr・4 = 200m Fr・9 = 50m Br・10 = 100m Br・11 = 200m Br・14 = 100m Ba・21 = 200m IM)
--   01 本人 c01 100m Br 62.34 メモあり ラップ 50・100 (B・D)        02 他人 c03 100m Br 59.99 '他人のメモ' (C)
--   03 本人のチームの記録 (team_id T) c04 (C)                       04 本人 (team_id null) だがチームの大会 c04 (C)
--   05 本人 大会なし 50m Fr 27.50 短水路 (F)                         06 本人 c01 100m Br ラップ 25・50・75・100 (D・E)
--   07 本人 c01 200m Fr ゴール以外のラップ 5件 + 免除 5 (D)          08 本人 c01 100m Br ラップ 50・免除 4・タイマーの受け渡し (J)
--   09 本人 c01 100m Br ゴールのラップ 100 だけ (E)                  10〜12 本人 c05 / 13 他人 c05 (G)
--   14 本人 c01 100m Br ラップ 50・100 (E)                           15〜18 本人 c01 (F の移動)
--   19 premium c08 100m Br (D)                                       20 本人 c01 (B の混ぜもの)    21 本人 c01 created_via 'mcp' (B)
--   22 本人 c01 100m Br ラップ 25・50 (E。50m に変えると 50m のラップがゴールになる)
insert into public.records (id, user_id, competition_id, style_id, time, pool_type, note, team_id, created_via) values
  (public.qa_r(1),  public.qa_u(1), public.qa_c(1), 10, 62.34,  0, 'QA メモ', null, 'app'),
  (public.qa_r(2),  public.qa_u(2), public.qa_c(3), 10, 59.99,  0, '他人のメモ', null, 'app'),
  (public.qa_r(3),  public.qa_u(1), public.qa_c(4), 21, 140.50, 0, null, public.qa_id('44448000', 1), 'app'),
  (public.qa_r(4),  public.qa_u(1), public.qa_c(4), 14, 65.00,  0, null, null, 'app'),
  (public.qa_r(5),  public.qa_u(1), null,           2,  27.50,  0, null, null, 'app'),
  (public.qa_r(6),  public.qa_u(1), public.qa_c(1), 10, 63.00,  0, null, null, 'app'),
  (public.qa_r(7),  public.qa_u(1), public.qa_c(1), 4,  130.00, 0, null, null, 'app'),
  (public.qa_r(8),  public.qa_u(1), public.qa_c(1), 10, 62.00,  0, null, null, 'app'),
  (public.qa_r(9),  public.qa_u(1), public.qa_c(1), 10, 64.00,  0, null, null, 'app'),
  (public.qa_r(10), public.qa_u(1), public.qa_c(5), 2,  27.00,  0, null, null, 'app'),
  (public.qa_r(11), public.qa_u(1), public.qa_c(5), 3,  59.00,  0, null, null, 'app'),
  (public.qa_r(12), public.qa_u(1), public.qa_c(5), 10, 63.50,  0, null, null, 'app'),
  (public.qa_r(13), public.qa_u(2), public.qa_c(5), 10, 61.00,  0, null, null, 'app'),
  (public.qa_r(14), public.qa_u(1), public.qa_c(1), 10, 62.50,  0, null, null, 'app'),
  (public.qa_r(15), public.qa_u(1), public.qa_c(1), 10, 62.60,  0, null, null, 'app'),
  (public.qa_r(16), public.qa_u(1), public.qa_c(1), 10, 62.70,  0, null, null, 'app'),
  (public.qa_r(17), public.qa_u(1), public.qa_c(1), 10, 62.80,  0, null, null, 'app'),
  (public.qa_r(18), public.qa_u(1), public.qa_c(1), 10, 62.90,  0, null, null, 'app'),
  (public.qa_r(19), public.qa_u(4), public.qa_c(8), 10, 61.50,  0, null, null, 'app'),
  (public.qa_r(20), public.qa_u(1), public.qa_c(1), 10, 63.20,  0, null, null, 'app'),
  (public.qa_r(21), public.qa_u(1), public.qa_c(1), 10, 63.30,  0, null, null, 'mcp'),
  (public.qa_r(22), public.qa_u(1), public.qa_c(1), 10, 63.40,  0, null, null, 'app');

insert into public.split_times (record_id, distance, split_time)
select public.qa_r(r), d, t from (values
  (1, 50, 29.50), (1, 100, 62.34),
  (6, 25, 14.00), (6, 50, 29.80), (6, 75, 46.00), (6, 100, 63.00),
  (7, 25, 14.00), (7, 50, 30.00), (7, 75, 47.00), (7, 100, 64.00), (7, 125, 81.00),
  (8, 50, 29.00),
  (9, 100, 64.00),
  (14, 50, 29.70), (14, 100, 62.50),
  (22, 25, 14.50), (22, 50, 29.90)
) v(r, d, t);

insert into public.record_split_limit_exemptions (record_id, allowed_count) values
  (public.qa_r(7), 5),
  (public.qa_r(8), 4);

insert into public.timer_handoffs (id, user_id, finish_time, consumed_at, consumed_record_id) values
  (public.qa_id('44449000', 1), public.qa_u(1), 62.00, now(), public.qa_r(8));

-- 練習 (qa_p) と練習ログ (qa_l)
--   p01 本人の個人の練習 (l01 Fr Swim 50m 4本×1 サークル 60・タイム 30〜33)   p02 他人の練習 (l02 他人)
--   p03 チーム T の練習 (user_id 01。l03 本人・l04 他人)                         p04 本人 (削除用。l05 タイム 2件 + 免除・l06 タイム 1件・スキャナの受け渡し)
--   p05 本人 (l07 Fr 50m 20本×1・タイム 20件 + 免除 20)
insert into public.practices (id, user_id, created_by, team_id, date, title, place, note, created_via) values
  (public.qa_p(1), public.qa_u(1), public.qa_u(1), null, '2026-12-01', 'QA 朝練', 'QA プール', 'QA 練習メモ', 'app'),
  (public.qa_p(2), public.qa_u(2), public.qa_u(2), null, '2026-12-01', 'QA 他人の練習', null, null, 'app'),
  (public.qa_p(3), public.qa_u(1), public.qa_u(1), public.qa_id('44448000', 1), '2026-12-03', 'QA チーム練習', null, null, 'app'),
  (public.qa_p(4), public.qa_u(1), public.qa_u(1), null, '2026-12-04', 'QA 消す練習', null, null, 'app'),
  (public.qa_p(5), public.qa_u(1), public.qa_u(1), null, '2026-12-05', 'QA 免除の練習', null, null, 'app');

insert into public.practice_logs (id, user_id, practice_id, style, swim_category, distance, rep_count, set_count, circle, note, created_via) values
  (public.qa_l(1), public.qa_u(1), public.qa_p(1), 'Fr', 'Swim', 50, 4, 1, 60, 'QA ログのメモ', 'app'),
  (public.qa_l(2), public.qa_u(2), public.qa_p(2), 'Fr', 'Swim', 50, 1, 1, null, null, 'app'),
  (public.qa_l(3), public.qa_u(1), public.qa_p(3), 'Fly', 'Swim', 50, 2, 1, null, null, 'app'),
  (public.qa_l(4), public.qa_u(2), public.qa_p(3), 'Fly', 'Swim', 50, 2, 1, null, '他人のログ', 'app'),
  (public.qa_l(5), public.qa_u(1), public.qa_p(4), 'Br', 'Swim', 50, 2, 1, null, null, 'app'),
  (public.qa_l(6), public.qa_u(1), public.qa_p(4), 'Ba', 'Swim', 50, 1, 1, null, null, 'app'),
  (public.qa_l(7), public.qa_u(1), public.qa_p(5), 'Fr', 'Swim', 50, 20, 1, null, null, 'app');

insert into public.practice_times (user_id, practice_log_id, set_number, rep_number, time)
select u, l, 1, n, t from (
  select public.qa_u(1) u, public.qa_l(1) l, n, 29 + n t from generate_series(1, 4) n
  union all select public.qa_u(2), public.qa_l(4), n, 28 + n from generate_series(1, 2) n
  union all select public.qa_u(1), public.qa_l(3), n, 33 + n from generate_series(1, 2) n
  union all select public.qa_u(1), public.qa_l(5), n, 40 + n from generate_series(1, 2) n
  union all select public.qa_u(1), public.qa_l(6), 1, 45
  union all select public.qa_u(1), public.qa_l(7), n, 30 + n from generate_series(1, 20) n
) v;

insert into public.practice_log_time_limit_exemptions (practice_log_id, allowed_count) values
  (public.qa_l(5), 19),
  (public.qa_l(7), 20);

insert into public.scanner_handoffs (id, user_id, menu, swimmers, consumed_at, consumed_practice_id) values
  (public.qa_id('4444a000', 1), public.qa_u(1),
   jsonb_build_object('distance', 100, 'repCount', 6, 'setCount', 3, 'circle', 90, 'description', '6x3x100'), '[]'::jsonb,
   now(), public.qa_p(4));

-- 14.2 のフィクスチャ
--   チーム T2 (作成者 02。01 はメンバーでない) の大会 c10 に、本人 (01) の記録 r23 (team_id null) が入っている → 01 から大会が見えない
--   c11 本人の大会・p06 本人の練習は Google カレンダーと連携 (google_event_id あり)。r24 は c11 の記録、l08 は p06 のログ
--   p07 他人の練習 (連携あり)。l10 本人のログ (2本×1) に範囲外の 3本目のタイムがある古いデータ。r25 は O 章の水路と移し先の順序用
insert into public.teams (id, name, invite_code, created_by) values
  (public.qa_id('44448000', 2), 'QA MCP UPDATE T2', 'QA-MCP-UPDATE-T2', public.qa_u(2));
insert into public.team_memberships (team_id, user_id, role, status, is_active, joined_at, is_swimmer) values
  (public.qa_id('44448000', 2), public.qa_u(2), 'admin', 'approved', true, '2026-01-01', true);
insert into public.competitions (id, user_id, created_by, team_id, title, date, pool_type, google_event_id) values
  (public.qa_c(10), public.qa_u(2), public.qa_u(2), public.qa_id('44448000', 2), 'QA 見えないチームの大会', '2026-11-10', 0, null),
  (public.qa_c(11), public.qa_u(1), public.qa_u(1), null, 'QA カレンダー連携の大会', '2026-11-11', 0, 'qa-gcal-c11');
insert into public.records (id, user_id, competition_id, style_id, time, pool_type, team_id) values
  (public.qa_r(23), public.qa_u(1), public.qa_c(10), 10, 65.00, 0, null),
  (public.qa_r(24), public.qa_u(1), public.qa_c(11), 2,  28.00, 0, null),
  (public.qa_r(25), public.qa_u(1), public.qa_c(1),  10, 63.60, 0, null);
insert into public.practices (id, user_id, created_by, team_id, date, title, google_event_id) values
  (public.qa_p(6), public.qa_u(1), public.qa_u(1), null, '2026-12-06', 'QA カレンダー連携の練習', 'qa-gcal-p06'),
  (public.qa_p(7), public.qa_u(2), public.qa_u(2), null, '2026-12-07', 'QA 他人の連携の練習', 'qa-gcal-p07');
insert into public.practice_logs (id, user_id, practice_id, style, swim_category, distance, rep_count, set_count) values
  (public.qa_l(8),  public.qa_u(1), public.qa_p(6), 'Fr', 'Swim', 50, 2, 1),
  (public.qa_l(10), public.qa_u(1), public.qa_p(1), 'Fr', 'Swim', 50, 2, 1);
insert into public.practice_times (user_id, practice_log_id, set_number, rep_number, time)
select public.qa_u(1), public.qa_l(10), 1, n, 30 + n from generate_series(1, 3) n;

-- =============================================================================
-- A. 関数の定義 (36)
-- =============================================================================
create temp table qa_fns (fn text);
insert into qa_fns values ('mcp_update_record'), ('mcp_update_competition'), ('mcp_update_practice_log'),
  ('mcp_update_practice'), ('mcp_delete_record'), ('mcp_delete_practice');

select ok(to_regprocedure('public.' || fn || '(jsonb)') is not null, 'A-1: ' || fn || '(jsonb) がある') from qa_fns order by fn;
select is((select prorettype::regtype::text from pg_proc where oid = to_regprocedure('public.' || fn || '(jsonb)')),
  'jsonb', 'A-2: ' || fn || ' は jsonb を返す') from qa_fns order by fn;
select is((select prosecdef from pg_proc where oid = to_regprocedure('public.' || fn || '(jsonb)')),
  false, 'A-3: ' || fn || ' は SECURITY INVOKER (RLS と上限トリガ・保護者トリガを効かせる)') from qa_fns order by fn;
select ok(coalesce((select proconfig @> array['search_path=public'] from pg_proc where oid = to_regprocedure('public.' || fn || '(jsonb)')), false),
  'A-4: ' || fn || ' の search_path = public') from qa_fns order by fn;
select ok(coalesce((select has_function_privilege('authenticated', oid, 'execute') from pg_proc where oid = to_regprocedure('public.' || fn || '(jsonb)')), false),
  'A-5: authenticated は ' || fn || ' を実行できる') from qa_fns order by fn;
select ok(not coalesce((select has_function_privilege('anon', oid, 'execute') from pg_proc where oid = to_regprocedure('public.' || fn || '(jsonb)')), true),
  'A-6: anon は ' || fn || ' を実行できない') from qa_fns order by fn;

-- =============================================================================
-- B. mcp_update_record: 渡した項目だけを変え、created_via を変えない (12)
-- =============================================================================
select public.qa_login_as(public.qa_u(1));
select public.qa_call('b1', 'mcp_update_record', jsonb_build_object('id', public.qa_r(1), 'set', jsonb_build_object('time', 62.45, 'note', null))) is not null;
select public.qa_call('b2', 'mcp_update_record', jsonb_build_object('id', public.qa_r(20), 'set', jsonb_build_object(
  'note', 'QA 混ぜもの', 'user_id', public.qa_u(2), 'team_id', public.qa_id('44448000', 1), 'created_via', 'mcp', 'created_by', public.qa_u(2)))) is not null;
select public.qa_call('b3', 'mcp_update_record', jsonb_build_object('id', public.qa_r(21), 'set', jsonb_build_object('time', 63.00))) is not null;
select public.qa_call('b4', 'mcp_update_record', jsonb_build_object('id', public.qa_r(1), 'set', jsonb_build_object('reaction_time', 0.62))) is not null;
select public.qa_logout();

select is(public.qa_ret('b1') ->> 'error', null, 'B-1: 本人の個人の記録のタイムとメモを直せる');
select is(public.qa_keys(public.qa_ret('b1')), array['after', 'before'], 'B-2: 返り値の最上位のキーは before・after');
select is(public.qa_keys(public.qa_ret('b1') -> 'after'),
  array['competition', 'id', 'note', 'pool_type', 'reaction_time', 'splits', 'style_id', 'time'], 'B-3: 記録の形は id・style_id・time・reaction_time・note・pool_type・competition・splits');
select ok(public.qa_ret('b1') -> 'before' @> '{"time": 62.34, "note": "QA メモ", "style_id": 10, "pool_type": 0}'::jsonb
          and (public.qa_ret('b1') -> 'before' ->> 'id')::uuid = public.qa_r(1),
  'B-4: before は直す前の内容');
select ok(public.qa_ret('b1') -> 'after' @> '{"time": 62.45, "note": null, "style_id": 10, "reaction_time": null}'::jsonb,
  'B-5: after は直した後の内容 (note は null で消える・渡さない項目は変わらない)');
select is(public.qa_ret('b1') -> 'after' -> 'competition',
  jsonb_build_object('id', public.qa_c(1), 'title', 'QA 本人の短水路', 'date', '2026-11-01', 'end_date', null, 'place', null, 'pool_type', 0),
  'B-6: competition は記録の入っている大会');
select is(public.qa_ret('b1') -> 'after' -> 'splits', '[{"distance": 50, "split_time": 29.50}, {"distance": 100, "split_time": 62.34}]'::jsonb,
  'B-7: splits を渡さなければラップは変わらず、距離の順で返る');
select ok((select time = 62.45 and note is null and style_id = 10 and competition_id = public.qa_c(1) and pool_type = 0 and created_via = 'app'
             from public.records where id = public.qa_r(1)),
  'B-8: 表の記録も直り、created_via は app のまま');
select ok((select note = 'QA 混ぜもの' and user_id = public.qa_u(1) and team_id is null and created_via = 'app'
             from public.records where id = public.qa_r(20)),
  'B-9: set の user_id・team_id・created_via・created_by は使わない');
select ok((select time = 63.00 and created_via = 'mcp' from public.records where id = public.qa_r(21)),
  'B-10: MCP で作った記録を直しても (タイムは変わる) created_via は mcp のまま');
select ok((select reaction_time = 0.62 and time = 62.45 from public.records where id = public.qa_r(1)),
  'B-11: リアクションタイムだけを直すと、前に直したタイムはそのまま');
select is(public.qa_ret('b3') ->> 'error', null, 'B-12: created_via mcp の記録も直せる');

-- =============================================================================
-- C. 対象外の記録は存在しても P0002 で、内容を返さない (A7・A11) (17)
-- =============================================================================
select public.qa_login_as(public.qa_u(1));
select public.qa_call('c1', 'mcp_update_record', jsonb_build_object('id', public.qa_r(2), 'set', jsonb_build_object('time', 70))) is not null;
select public.qa_call('c2', 'mcp_update_record', jsonb_build_object('id', public.qa_r(3), 'set', jsonb_build_object('time', 150))) is not null;
select public.qa_call('c3', 'mcp_update_record', jsonb_build_object('id', public.qa_r(4), 'set', jsonb_build_object('time', 70))) is not null;
select public.qa_call('c4', 'mcp_update_record', jsonb_build_object('id', public.qa_r(99), 'set', jsonb_build_object('time', 70))) is not null;
select public.qa_call('c5', 'mcp_delete_record', jsonb_build_object('id', public.qa_r(2))) is not null;
select public.qa_call('c6', 'mcp_delete_record', jsonb_build_object('id', public.qa_r(3))) is not null;
select public.qa_call('c7', 'mcp_delete_record', jsonb_build_object('id', public.qa_r(4))) is not null;
select public.qa_logout();

select is(public.qa_err('c1'), '{"error": "P0002", "hint": "record_id"}'::jsonb, 'C-1: 他人の記録 (チーム管理者に見える) の修正は P0002・hint record_id');
select is(public.qa_err('c2'), '{"error": "P0002", "hint": "record_id"}'::jsonb, 'C-2: 本人のチームの記録 (team_id あり) の修正は P0002');
select is(public.qa_err('c3'), '{"error": "P0002", "hint": "record_id"}'::jsonb, 'C-3: チームの大会に入っている本人の記録 (team_id null) の修正は P0002');
select is(public.qa_err('c4'), '{"error": "P0002", "hint": "record_id"}'::jsonb, 'C-4: 存在しない記録の修正は P0002');
select is((select array_agg(distinct (public.qa_ret(k) ->> 'error') || ' ' || (public.qa_ret(k) ->> 'message')) from unnest(array['c1', 'c2', 'c3', 'c4']) k),
  array['P0002 not_found'], 'C-5: 他人・チーム・存在しないで、例外の SQLSTATE と message がまったく同じ (P0002 not_found。あるかどうかを漏らさない)');
select ok(public.qa_ret('c1')::text not like '%他人のメモ%' and public.qa_ret('c1')::text not like '%59.99%',
  'C-6: 他人の記録の内容を例外に含めない');
select ok((select time = 59.99 and note = '他人のメモ' from public.records where id = public.qa_r(2)), 'C-7: 他人の記録は変わらない');
select is((select time from public.records where id = public.qa_r(3)), 140.50::numeric, 'C-8: チームの記録は変わらない');
select is((select time from public.records where id = public.qa_r(4)), 65.00::numeric, 'C-9: チームの大会の記録は変わらない');
select is(public.qa_err('c5'), '{"error": "P0002", "hint": "record_id"}'::jsonb, 'C-10: 他人の記録の削除は P0002');
select is(public.qa_err('c6'), '{"error": "P0002", "hint": "record_id"}'::jsonb, 'C-11: チームの記録の削除は P0002');
select is(public.qa_err('c7'), '{"error": "P0002", "hint": "record_id"}'::jsonb, 'C-12: チームの大会の記録の削除は P0002');
select is((select count(*)::int from public.records where id in (public.qa_r(2), public.qa_r(3), public.qa_r(4))), 3,
  'C-13: 対象外の記録は消えない');

-- 14.2: 本人がメンバーでないチームの大会 (RLS で見えない) に入った本人の記録 (team_id null)
select public.qa_login_as(public.qa_u(1));
select public.qa_call('c8', 'mcp_update_record', jsonb_build_object('id', public.qa_r(23), 'set', jsonb_build_object('time', 70))) is not null;
select public.qa_logout();
select is(public.qa_err('c8'), '{"error": "P0002", "hint": "record_id"}'::jsonb,
  'C-14: 見えないチームの大会に入った本人の記録 (team_id null) の修正は P0002 (14.2)');
select is((select time from public.records where id = public.qa_r(23)), 65.00::numeric, 'C-15: その記録は変わらない');
select public.qa_login_as(public.qa_u(1));
select public.qa_call('c9', 'mcp_delete_record', jsonb_build_object('id', public.qa_r(23))) is not null;
select public.qa_logout();
select is(public.qa_err('c9'), '{"error": "P0002", "hint": "record_id"}'::jsonb, 'C-16: 見えないチームの大会に入った本人の記録の削除も P0002');
select is((select count(*)::int from public.records where id = public.qa_r(23)), 1, 'C-17: その記録は消えない');

-- =============================================================================
-- D. ラップの入れ替え: 入れ直しが拒否されたら元のラップが残る (A10)・免除・Premium (14)
-- =============================================================================
select public.qa_login_as(public.qa_u(1));
select public.qa_call('d1', 'mcp_update_record', jsonb_build_object('id', public.qa_r(1), 'set', '{}'::jsonb,
  'splits', '[{"distance": 50, "split_time": 29.40}, {"distance": 100, "split_time": 62.45}]'::jsonb)) is not null;
select public.qa_call('d2', 'mcp_update_record', jsonb_build_object('id', public.qa_r(1), 'set', jsonb_build_object('note', 'QA 書かれてはいけない'),
  'splits', '[{"distance": 20, "split_time": 12}, {"distance": 40, "split_time": 24}, {"distance": 60, "split_time": 36}, {"distance": 80, "split_time": 48}]'::jsonb)) is not null;
select public.qa_call('d3', 'mcp_update_record', jsonb_build_object('id', public.qa_r(7), 'set', '{}'::jsonb,
  'splits', '[{"distance": 20, "split_time": 12}, {"distance": 40, "split_time": 24}, {"distance": 60, "split_time": 36}, {"distance": 80, "split_time": 48}, {"distance": 120, "split_time": 75}]'::jsonb)) is not null;
select public.qa_call('d4', 'mcp_update_record', jsonb_build_object('id', public.qa_r(7), 'set', '{}'::jsonb,
  'splits', '[{"distance": 20, "split_time": 12}, {"distance": 40, "split_time": 24}, {"distance": 60, "split_time": 36}, {"distance": 80, "split_time": 48}, {"distance": 120, "split_time": 75}, {"distance": 160, "split_time": 100}]'::jsonb)) is not null;
select public.qa_call('d5', 'mcp_update_record', jsonb_build_object('id', public.qa_r(6), 'set', '{}'::jsonb,
  'splits', '[{"distance": 150, "split_time": 90}]'::jsonb)) is not null;
select public.qa_logout();
select public.qa_login_as(public.qa_u(4));
select public.qa_call('d6', 'mcp_update_record', jsonb_build_object('id', public.qa_r(19), 'set', '{}'::jsonb,
  'splits', '[{"distance": 10, "split_time": 6}, {"distance": 20, "split_time": 12}, {"distance": 30, "split_time": 18}, {"distance": 40, "split_time": 24}, {"distance": 50, "split_time": 30}]'::jsonb)) is not null;
select public.qa_logout();

select is(public.qa_ret('d1') ->> 'error', null, 'D-1: ラップを入れ替えられる');
select is(public.qa_splits(public.qa_r(1)), '50:29.40,100:62.45', 'D-2: 入れ替えた後のラップは渡したものだけ');
select is(public.qa_ret('d1') -> 'before' -> 'splits', '[{"distance": 50, "split_time": 29.50}, {"distance": 100, "split_time": 62.34}]'::jsonb,
  'D-3: before のラップは入れ替える前のもの');
select is(public.qa_err('d2'), '{"error": "23514", "hint": "split_time_limit"}'::jsonb,
  'D-4: 無料でゴール以外のラップ 4件は上限のトリガで例外 (23514・split_time_limit)');
select is(public.qa_splits(public.qa_r(1)), '50:29.40,100:62.45', 'D-5: 入れ直しが拒否されたら、消したはずの元のラップが残る (A10)');
select ok((select note is distinct from 'QA 書かれてはいけない' from public.records where id = public.qa_r(1)),
  'D-6: 同じ呼び出しのメモの変更も巻き戻る');
select is(public.qa_ret('d3') ->> 'error', null, 'D-7: 無料でも、免除 (allowed 5) のある記録は 5件に入れ直せる');
select is(public.qa_splits(public.qa_r(7)), '20:12.00,40:24.00,60:36.00,80:48.00,120:75.00', 'D-8: 免除の記録のラップが入れ替わる');
select is(public.qa_err('d4'), '{"error": "23514", "hint": "split_time_limit"}'::jsonb, 'D-9: 免除の件数 (5) を超える 6件は拒否');
select is(public.qa_splits(public.qa_r(7)), '20:12.00,40:24.00,60:36.00,80:48.00,120:75.00', 'D-10: 拒否されたら前のラップが残る');
select is(public.qa_err('d5'), '{"error": "22023", "hint": "splits"}'::jsonb, 'D-11: 種目の距離 (100m) を超えるラップ (150m) は 22023・hint splits');
select is(public.qa_splits(public.qa_r(6)), '25:14.00,50:29.80,75:46.00,100:63.00', 'D-12: 拒否されたら元のラップが残る');
select is(public.qa_ret('d6') ->> 'error', null, 'D-13: Premium はゴール以外のラップ 5件に入れ替えられる');
select is((select allowed_count from public.record_split_limit_exemptions where record_id = public.qa_r(19)), 5,
  'D-14: Premium で入れた分は免除として残る (既存のトリガ。解約後も入れ直せる)');

-- =============================================================================
-- E. 種目・距離の変更とラップ (A18) (13)
-- =============================================================================
-- 拒否の検査は、同じ行を変える成功の呼び出しより前に評価する (拒否 → すぐ検査 → 成功の順)。
-- 後に評価すると、拒否の検査が成功の後の状態を見て、拒否が効いていなくても通ってしまう (Phase B で 2件が落ちた)
-- 14: 100m Br・ラップ 50・100 → 50m Br。ラップを渡さないと 100m が距離を超える
select public.qa_login_as(public.qa_u(1));
select public.qa_call('e1', 'mcp_update_record', jsonb_build_object('id', public.qa_r(14), 'set', jsonb_build_object('style_id', 9))) is not null;
select public.qa_logout();
select is(public.qa_err('e1'), '{"error": "22023", "hint": "splits"}'::jsonb,
  'E-1: 100m → 50m で、変更後の距離を超えるラップがあり splits を渡さなければ 22023・hint splits');
select ok((select style_id = 10 from public.records where id = public.qa_r(14)) and public.qa_splits(public.qa_r(14)) = '50:29.70,100:62.50',
  'E-2: 拒否されたら種目もラップも変わらない');

select public.qa_login_as(public.qa_u(1));
select public.qa_call('e2', 'mcp_update_record', jsonb_build_object('id', public.qa_r(14), 'set', jsonb_build_object('style_id', 9, 'time', 29.80),
  'splits', '[{"distance": 25, "split_time": 14}, {"distance": 50, "split_time": 29.80}]'::jsonb)) is not null;
-- 09: 100m Br・ゴールのラップ 100 だけ → 100m Fr (距離は同じ)。ゴールのラップは残ってよい
select public.qa_call('e3', 'mcp_update_record', jsonb_build_object('id', public.qa_r(9), 'set', jsonb_build_object('style_id', 3))) is not null;
-- 06: 100m Br・ラップ 25・50・75・100 (ゴール以外 3件) → 200m Br。元のゴール 100 も数えに入って 4件になる
select public.qa_call('e4', 'mcp_update_record', jsonb_build_object('id', public.qa_r(6), 'set', jsonb_build_object('style_id', 11))) is not null;
select public.qa_logout();
select is(public.qa_ret('e2') ->> 'error', null, 'E-3: 新しいラップを一緒に渡せば種目を変えられる');
select ok((select style_id = 9 and time = 29.80 from public.records where id = public.qa_r(14)), 'E-4: 種目とタイムが変わる');
select is(public.qa_splits(public.qa_r(14)), '25:14.00,50:29.80', 'E-5: ラップが同じトランザクションで入れ替わる');
select is(public.qa_ret('e3') ->> 'error', null, 'E-6: 距離の変わらない種目の変更 (100m Br → 100m Fr) は、ゴールのラップがあっても通る');
select ok((select style_id = 3 from public.records where id = public.qa_r(9)) and public.qa_splits(public.qa_r(9)) = '100:64.00',
  'E-7: 種目が変わり、ゴールのラップは残る');
select is(public.qa_err('e4'), '{"error": "23514", "hint": "split_time_limit"}'::jsonb,
  'E-8: 無料で 100m → 200m にすると元のゴールも数えに入り 4件になるので、既存のトリガで拒否');
select ok((select style_id = 10 from public.records where id = public.qa_r(6)) and public.qa_splits(public.qa_r(6)) = '25:14.00,50:29.80,75:46.00,100:63.00',
  'E-9: 拒否されたら種目もラップも変わらない');

-- 新しいラップを一緒に渡せば、種目を変える前に古いラップを消すので、古いラップで上限に当たらない
select public.qa_login_as(public.qa_u(1));
select public.qa_call('e5', 'mcp_update_record', jsonb_build_object('id', public.qa_r(6), 'set', jsonb_build_object('style_id', 11, 'time', 130),
  'splits', '[{"distance": 50, "split_time": 30}, {"distance": 100, "split_time": 63}, {"distance": 150, "split_time": 97}, {"distance": 200, "split_time": 130}]'::jsonb)) is not null;
-- 22: 100m Br・ラップ 25・50 → 50m Br。50m を超えるラップは無いので、ちょうど 50m のラップはゴールとして残る (14.1 裁定2)
select public.qa_call('e6', 'mcp_update_record', jsonb_build_object('id', public.qa_r(22), 'set', jsonb_build_object('style_id', 9))) is not null;
select public.qa_logout();
select is(public.qa_ret('e5') ->> 'error', null, 'E-10: 新しいラップ (ゴール以外 3件) と一緒なら、無料でも 200m に変えられる (古いラップを先に消す)');
select ok((select style_id = 11 from public.records where id = public.qa_r(6)) and public.qa_splits(public.qa_r(6)) = '50:30.00,100:63.00,150:97.00,200:130.00',
  'E-11: 種目とラップが入れ替わる');
select is(public.qa_ret('e6') ->> 'error', null,
  'E-12: 100m → 50m で、ちょうど 50m のラップしか無ければ (超える地点が無い) splits を渡さなくても通る (14.1 裁定2)');
select ok((select style_id = 9 from public.records where id = public.qa_r(22)) and public.qa_splits(public.qa_r(22)) = '25:14.50,50:29.90',
  'E-13: 種目が 50m Br になり、50m のラップはゴールとして残る');

-- =============================================================================
-- F. 水路と大会の移動 (A19・A20) (20)
-- =============================================================================
select public.qa_login_as(public.qa_u(1));
select public.qa_call('f1', 'mcp_update_record', jsonb_build_object('id', public.qa_r(1), 'set', jsonb_build_object('pool_type', 1))) is not null;
select public.qa_call('f2', 'mcp_update_record', jsonb_build_object('id', public.qa_r(5), 'set', jsonb_build_object('pool_type', 1))) is not null;
select public.qa_call('f3', 'mcp_update_record', jsonb_build_object('id', public.qa_r(15), 'set', '{}'::jsonb,
  'competition', jsonb_build_object('mode', 'existing', 'id', public.qa_c(2)))) is not null;
select public.qa_call('f4', 'mcp_update_record', jsonb_build_object('id', public.qa_r(16), 'set', '{}'::jsonb,
  'competition', jsonb_build_object('mode', 'existing', 'id', public.qa_c(3)))) is not null;
select public.qa_call('f5', 'mcp_update_record', jsonb_build_object('id', public.qa_r(16), 'set', '{}'::jsonb,
  'competition', jsonb_build_object('mode', 'existing', 'id', public.qa_c(4)))) is not null;
select public.qa_call('f6', 'mcp_update_record', jsonb_build_object('id', public.qa_r(18), 'set', '{}'::jsonb,
  'competition', jsonb_build_object('mode', 'new', 'id', public.qa_c(3), 'title', 'QA 乗っ取り', 'date', '2026-12-06',
                                    'end_date', null, 'place', null, 'pool_type', 1))) is not null;
select public.qa_call('f7', 'mcp_update_record', jsonb_build_object('id', public.qa_r(17), 'set', '{}'::jsonb,
  'competition', jsonb_build_object('mode', 'new', 'id', public.qa_c(9), 'title', 'QA 新しい大会', 'date', '2026-12-06',
                                    'end_date', null, 'place', 'QA 会場', 'pool_type', 1))) is not null;
select public.qa_call('f8', 'mcp_update_record', jsonb_build_object('id', public.qa_r(17), 'set', '{}'::jsonb,
  'competition', jsonb_build_object('mode', 'new', 'id', public.qa_c(9), 'title', 'QA 新しい大会', 'date', '2026-12-06',
                                    'end_date', null, 'place', 'QA 会場', 'pool_type', 1))) is not null;
select public.qa_call('f9', 'mcp_update_record', jsonb_build_object('id', public.qa_r(5), 'set', jsonb_build_object('pool_type', 0),
  'competition', jsonb_build_object('mode', 'existing', 'id', public.qa_c(1)))) is not null;
select public.qa_logout();

select is(public.qa_err('f1'), '{"error": "22023", "hint": "pool"}'::jsonb, 'F-1: 大会に紐づく記録の水路を直接変える依頼は 22023・hint pool');
select is((select pool_type from public.records where id = public.qa_r(1)), 0::smallint, 'F-2: 拒否されたら水路は変わらない');
select is(public.qa_ret('f2') ->> 'error', null, 'F-3: 大会に紐づかない記録は水路を直接変えられる');
select ok((select pool_type = 1 and competition_id is null from public.records where id = public.qa_r(5))
          and public.qa_ret('f2') -> 'after' @> '{"pool_type": 1, "competition": null}'::jsonb,
  'F-4: 大会に紐づかない記録の水路が長水路になる');
select is(public.qa_ret('f3') ->> 'error', null, 'F-5: 本人の個人の大会 (長水路) へ移せる');
select ok((select competition_id = public.qa_c(2) and pool_type = 1 from public.records where id = public.qa_r(15)),
  'F-6: 移した記録の水路は移し先の大会 (長水路) に揃う');
select ok((public.qa_ret('f3') -> 'after' -> 'competition' ->> 'id')::uuid = public.qa_c(2)
          and (public.qa_ret('f3') -> 'before' -> 'competition' ->> 'id')::uuid = public.qa_c(1),
  'F-7: before は元の大会、after は移し先の大会');
select ok((select competition_id = public.qa_c(2) from public.records where id = public.qa_r(15))
          and (select count(*) = 1 from public.competitions where id = public.qa_c(1)),
  'F-8: 記録を移した後も、元の大会は消さない');
select is(public.qa_err('f4'), '{"error": "P0002", "hint": "competition"}'::jsonb, 'F-9: 他人の大会へは移せない (P0002・hint competition)');
select is(public.qa_err('f5'), '{"error": "P0002", "hint": "competition"}'::jsonb, 'F-10: チームの大会 (作成者は本人) へは移せない');
select is((select competition_id from public.records where id = public.qa_r(16)), public.qa_c(1), 'F-11: 拒否されたら記録は元の大会のまま');
select is(public.qa_err('f6'), '{"error": "P0002", "hint": "competition"}'::jsonb,
  'F-12: 新しい大会の id が他人の大会の id なら P0002 (他人の大会に入れない・作り直さない)');
select ok((select title = 'QA 他人の大会' and pool_type = 0 from public.competitions where id = public.qa_c(3))
          and (select competition_id = public.qa_c(1) from public.records where id = public.qa_r(18)),
  'F-13: 他人の大会は書き換わらず、記録も動かない');
select is(public.qa_ret('f7') ->> 'error', null, 'F-14: 新しい大会を作って移せる');
select ok((select user_id = public.qa_u(1) and created_by = public.qa_u(1) and team_id is null and created_via = 'mcp'
                  and title = 'QA 新しい大会' and pool_type = 1 and place = 'QA 会場'
             from public.competitions where id = public.qa_c(9)),
  'F-15: 新しい大会は本人の個人の大会 (created_via mcp)');
select ok((select competition_id = public.qa_c(9) and pool_type = 1 from public.records where id = public.qa_r(17)),
  'F-16: 記録は新しい大会に入り、水路が揃う');
select is(public.qa_ret('f8') ->> 'error', null, 'F-17: 同じ依頼 (同じ新しい大会の id) の再送は例外にならない');
select is((select count(*)::int from public.competitions where title = 'QA 新しい大会'), 1, 'F-18: 再送で大会が増えない');
select is(public.qa_err('f9'), '{"error": "22023", "hint": "pool"}'::jsonb, 'F-19: 大会へ移す依頼に水路を一緒に渡すと 22023・hint pool');
select is((select competition_id from public.records where id = public.qa_r(5)), null::uuid, 'F-20: 拒否されたら記録は移らない');

-- =============================================================================
-- G. mcp_update_competition: 水路を変えるとその大会の本人の記録が揃い、件数を返す (A19) (16)
-- =============================================================================
select public.qa_login_as(public.qa_u(1));
select public.qa_call('g1', 'mcp_update_competition', jsonb_build_object('id', public.qa_c(5), 'set', jsonb_build_object('pool_type', 1))) is not null;
select public.qa_call('g2', 'mcp_update_competition', jsonb_build_object('id', public.qa_c(5), 'set', jsonb_build_object('title', 'QA 改名した大会', 'created_via', 'mcp', 'user_id', public.qa_u(2)))) is not null;
select public.qa_call('g3', 'mcp_update_competition', jsonb_build_object('id', public.qa_c(5), 'set', jsonb_build_object('pool_type', 1))) is not null;
select public.qa_call('g4', 'mcp_update_competition', jsonb_build_object('id', public.qa_c(3), 'set', jsonb_build_object('pool_type', 1))) is not null;
select public.qa_call('g5', 'mcp_update_competition', jsonb_build_object('id', public.qa_c(4), 'set', jsonb_build_object('pool_type', 1))) is not null;
select public.qa_call('g6', 'mcp_update_competition', jsonb_build_object('id', public.qa_c(6), 'set', jsonb_build_object('date', '2026-12-22'))) is not null;
select public.qa_call('g7', 'mcp_update_competition', jsonb_build_object('id', public.qa_c(6), 'set', jsonb_build_object('end_date', null))) is not null;
select public.qa_logout();

select is(public.qa_ret('g1') ->> 'error', null, 'G-1: 本人の個人の大会の水路を変えられる');
select is(public.qa_keys(public.qa_ret('g1')), array['after', 'before', 'pool_changed_record_count'],
  'G-2: 返り値のキーは before・after・pool_changed_record_count');
select is((public.qa_ret('g1') ->> 'pool_changed_record_count')::int, 3,
  'G-3: 水路が変わった本人の記録の件数は 3 (同じ大会の他人の記録は数えない)');
select is((select array_agg(pool_type order by id) from public.records where id in (public.qa_r(10), public.qa_r(11), public.qa_r(12))),
  array[1, 1, 1]::smallint[], 'G-4: その大会の本人の記録の水路が長水路に揃う');
select ok(public.qa_ret('g1') -> 'before' @> '{"pool_type": 0}'::jsonb and public.qa_ret('g1') -> 'after' @> '{"pool_type": 1, "title": "QA 水路を変える大会"}'::jsonb,
  'G-5: before・after は大会の変更前と変更後');
select is(public.qa_keys(public.qa_ret('g1') -> 'after'), array['date', 'end_date', 'id', 'place', 'pool_type', 'title'],
  'G-6: 大会の形は id・title・date・end_date・place・pool_type');
select is((public.qa_ret('g2') ->> 'pool_changed_record_count')::int, 0, 'G-7: 大会名だけの変更では件数は 0');
select ok((select title = 'QA 改名した大会' and pool_type = 1 and created_via = 'app' and user_id = public.qa_u(1)
             from public.competitions where id = public.qa_c(5)),
  'G-8: 大会名が変わり、水路はそのまま、created_via・user_id は set で変わらない');
select is((public.qa_ret('g3') ->> 'pool_changed_record_count')::int, 0, 'G-9: 今と同じ水路を指定しても件数は 0');
select is(public.qa_err('g4'), '{"error": "P0002", "hint": "competition_id"}'::jsonb, 'G-10: 他人の大会は P0002・hint competition_id');
select is(public.qa_err('g5'), '{"error": "P0002", "hint": "competition_id"}'::jsonb, 'G-11: チームの大会 (作成者は本人) も P0002');
select ok((select pool_type = 0 from public.competitions where id = public.qa_c(3)) and (select pool_type = 0 from public.competitions where id = public.qa_c(4)),
  'G-12: 他人・チームの大会の水路は変わらない');
select is((select pool_type from public.records where id = public.qa_r(2)), 0::smallint, 'G-13: 他人の大会の記録の水路も変わらない');
select is(public.qa_err('g6'), '{"error": "22023", "hint": "end_date"}'::jsonb,
  'G-14: 開始日だけを今の終了日より後にすると 22023・hint end_date');
select is((select date from public.competitions where id = public.qa_c(6)), '2026-12-20'::date, 'G-15: 拒否されたら日付は変わらない');
select is((select end_date from public.competitions where id = public.qa_c(6)), null::date, 'G-16: end_date を null で消せる');

-- =============================================================================
-- H. mcp_update_practice_log: タイムの入れ替えの原子性・本数の範囲・免除 (A10) (18)
-- =============================================================================
-- E 章と同じく、拒否の検査は同じ行 (ログ 1) を変える成功の呼び出しより前に評価する
select public.qa_login_as(public.qa_u(1));
select public.qa_call('h1', 'mcp_update_practice_log', jsonb_build_object('id', public.qa_l(1), 'set', '{}'::jsonb, 'times', '[40, 41, 42, 43]'::jsonb)) is not null;
select public.qa_logout();
select is(public.qa_ret('h1') ->> 'error', null, 'H-1: 練習タイムを入れ替えられる');
select is(public.qa_times(public.qa_l(1)), '1-1:40.00,1-2:41.00,1-3:42.00,1-4:43.00', 'H-2: 入れ替えた後のタイムは渡したものだけ (並びの順に本数を振る)');
select is(public.qa_keys(public.qa_ret('h1') -> 'after'),
  array['circle', 'distance', 'id', 'note', 'practice_id', 'rep_count', 'set_count', 'style', 'swim_category', 'times'],
  'H-3: 練習ログの形');
select is(public.qa_ret('h1') -> 'before' -> 'times' -> 0, '{"set_number": 1, "rep_number": 1, "time": 30.00}'::jsonb, 'H-4: before のタイムは入れ替える前のもの');

select public.qa_login_as(public.qa_u(1));
select public.qa_call('h2', 'mcp_update_practice_log', jsonb_build_object('id', public.qa_l(1), 'set', jsonb_build_object('rep_count', 2))) is not null;
select public.qa_logout();
select is(public.qa_err('h2'), '{"error": "22023", "hint": "times"}'::jsonb,
  'H-5: 本数を減らして既存のタイムが範囲に収まらず、times を渡さなければ 22023・hint times');
select ok((select rep_count = 4 from public.practice_logs where id = public.qa_l(1)) and public.qa_times(public.qa_l(1)) = '1-1:40.00,1-2:41.00,1-3:42.00,1-4:43.00',
  'H-6: 拒否されたら本数もタイムも変わらない');

select public.qa_login_as(public.qa_u(1));
select public.qa_call('h3', 'mcp_update_practice_log', jsonb_build_object('id', public.qa_l(1), 'set', jsonb_build_object('rep_count', 2, 'set_count', 2),
  'times', '[50, 51, 52, 53]'::jsonb)) is not null;
select public.qa_call('h4', 'mcp_update_practice_log', jsonb_build_object('id', public.qa_l(1), 'set', '{}'::jsonb, 'times', '[60, 61, 62, 63, 64]'::jsonb)) is not null;
select public.qa_call('h5', 'mcp_update_practice_log', jsonb_build_object('id', public.qa_l(1), 'set', jsonb_build_object('rep_count', 19, 'set_count', 1),
  'times', (select jsonb_agg(30 + n) from generate_series(1, 19) n))) is not null;
select public.qa_call('h6', 'mcp_update_practice_log', jsonb_build_object('id', public.qa_l(7), 'set', '{}'::jsonb,
  'times', (select jsonb_agg(40 + n) from generate_series(1, 20) n))) is not null;
select public.qa_call('h7', 'mcp_update_practice_log', jsonb_build_object('id', public.qa_l(7), 'set', jsonb_build_object('rep_count', 21),
  'times', (select jsonb_agg(50 + n) from generate_series(1, 21) n))) is not null;
select public.qa_call('h8', 'mcp_update_practice_log', jsonb_build_object('id', public.qa_l(3), 'set', jsonb_build_object('note', 'QA'))) is not null;
select public.qa_call('h9', 'mcp_update_practice_log', jsonb_build_object('id', public.qa_l(4), 'set', jsonb_build_object('note', 'QA'))) is not null;
select public.qa_call('h10', 'mcp_update_practice_log', jsonb_build_object('id', public.qa_l(2), 'set', jsonb_build_object('note', 'QA'))) is not null;
select public.qa_logout();
select is(public.qa_ret('h3') ->> 'error', null, 'H-7: 本数・セット数と新しいタイムを一緒に渡せば変えられる');
select is(public.qa_times(public.qa_l(1)), '1-1:50.00,1-2:51.00,2-1:52.00,2-2:53.00', 'H-8: セット・本数は変更後の rep_count で振る');
select is(public.qa_err('h4'), '{"error": "22023", "hint": "times"}'::jsonb, 'H-9: 本数×セット数 (4) を超えるタイム (5件) は 22023・hint times');
select is(public.qa_times(public.qa_l(1)), '1-1:50.00,1-2:51.00,2-1:52.00,2-2:53.00', 'H-10: 拒否されたら前のタイムが残る');
select is(public.qa_err('h5'), '{"error": "23514", "hint": "practice_time_limit"}'::jsonb, 'H-11: 無料で 19件は上限のトリガで例外');
select ok((select rep_count = 2 and set_count = 2 from public.practice_logs where id = public.qa_l(1))
          and public.qa_times(public.qa_l(1)) = '1-1:50.00,1-2:51.00,2-1:52.00,2-2:53.00',
  'H-12: 入れ直しが拒否されたら、本数の変更も元のタイムの削除も巻き戻る (A10)');
select is(public.qa_ret('h6') ->> 'error', null, 'H-13: 無料でも、免除 (allowed 20) のあるログは 20件に入れ直せる');
select is(public.qa_err('h7'), '{"error": "23514", "hint": "practice_time_limit"}'::jsonb, 'H-14: 免除の件数を超える 21件は拒否');
select ok((select count(*) = 20 and min(time) = 41 and max(time) = 60 from public.practice_times where practice_log_id = public.qa_l(7))
          and (select rep_count = 20 from public.practice_logs where id = public.qa_l(7)),
  'H-15: 拒否されたら前の 20件 (h6 で入れたもの) だけが残り、本数も変わらない');
select is((select array_agg(public.qa_err(k) ->> 'error' order by k) from unnest(array['h10', 'h8', 'h9']) k), array['P0002', 'P0002', 'P0002'],
  'H-16: 他人のログ・チームの練習の本人のログ・チームの練習の他人のログは P0002');
select is(public.qa_err('h8') ->> 'hint', 'practice_log_id', 'H-17: hint は practice_log_id');

select public.qa_login_as(public.qa_u(1));
select public.qa_call('h11', 'mcp_update_practice_log', jsonb_build_object('id', public.qa_l(1), 'set', jsonb_build_object(
  'style', 'Ba', 'swim_category', 'Kick', 'circle', null, 'note', 'QA 直したメモ', 'created_via', 'mcp', 'user_id', public.qa_u(2)))) is not null;
select public.qa_logout();
select ok((select style = 'Ba' and swim_category = 'Kick' and circle is null and note = 'QA 直したメモ' and created_via = 'app' and user_id = public.qa_u(1)
             from public.practice_logs where id = public.qa_l(1)),
  'H-18: 種目・区分・サークル (null)・メモを直せ、created_via・user_id は set で変わらない');

-- =============================================================================
-- I. mcp_update_practice (7)
-- =============================================================================
select public.qa_login_as(public.qa_u(1));
select public.qa_call('i1', 'mcp_update_practice', jsonb_build_object('id', public.qa_p(1), 'set', jsonb_build_object('title', 'QA 夕練', 'note', null, 'team_id', public.qa_id('44448000', 1)))) is not null;
select public.qa_call('i2', 'mcp_update_practice', jsonb_build_object('id', public.qa_p(2), 'set', jsonb_build_object('title', 'QA'))) is not null;
select public.qa_call('i3', 'mcp_update_practice', jsonb_build_object('id', public.qa_p(3), 'set', jsonb_build_object('title', 'QA'))) is not null;
select public.qa_call('i4', 'mcp_update_practice', jsonb_build_object('id', public.qa_p(1), 'set', jsonb_build_object('date', '2026-12-02'))) is not null;
select public.qa_logout();

select is(public.qa_ret('i1') ->> 'error', null, 'I-1: 本人の個人の練習を直せる');
select ok(public.qa_ret('i1') = jsonb_build_object(
    'before', jsonb_build_object('id', public.qa_p(1), 'date', '2026-12-01', 'title', 'QA 朝練', 'place', 'QA プール', 'note', 'QA 練習メモ'),
    'after',  jsonb_build_object('id', public.qa_p(1), 'date', '2026-12-01', 'title', 'QA 夕練', 'place', 'QA プール', 'note', null)),
  'I-2: 返り値は { before, after } で、練習の形は id・date・title・place・note');
select ok((select title = 'QA 夕練' and note is null and team_id is null and created_via = 'app' from public.practices where id = public.qa_p(1)),
  'I-3: 表も直り、team_id・created_via は変わらない');
select is(public.qa_err('i2'), '{"error": "P0002", "hint": "practice_id"}'::jsonb, 'I-4: 他人の練習は P0002・hint practice_id');
select is(public.qa_err('i3'), '{"error": "P0002", "hint": "practice_id"}'::jsonb, 'I-5: チームの練習 (作成者は本人) も P0002');
select ok((select title = 'QA チーム練習' from public.practices where id = public.qa_p(3)) and (select title = 'QA 他人の練習' from public.practices where id = public.qa_p(2)),
  'I-6: 他人・チームの練習は変わらない');
select is((select date from public.practices where id = public.qa_p(1)), '2026-12-02'::date, 'I-7: 日付を直せる');

-- =============================================================================
-- J. mcp_delete_record: ラップ・免除が消え、タイマーの受け渡しは参照だけ外れる (7)
-- =============================================================================
select public.qa_login_as(public.qa_u(1));
select public.qa_call('j1', 'mcp_delete_record', jsonb_build_object('id', public.qa_r(8))) is not null;
select public.qa_call('j2', 'mcp_delete_record', jsonb_build_object('id', public.qa_r(8))) is not null;
select public.qa_logout();

select is(public.qa_ret('j1') ->> 'error', null, 'J-1: 本人の個人の記録を消せる');
select ok(public.qa_keys(public.qa_ret('j1')) = array['deleted']
          and public.qa_ret('j1') -> 'deleted' @> jsonb_build_object('id', public.qa_r(8), 'style_id', 10, 'time', 62.00, 'pool_type', 0,
                                                                   'splits', '[{"distance": 50, "split_time": 29.00}]'::jsonb)
          and (public.qa_ret('j1') -> 'deleted' -> 'competition' ->> 'title') = 'QA 本人の短水路',
  'J-2: 返り値は { deleted } で、消す前の記録 (大会・ラップを含む)');
select is((select count(*)::int from public.records where id = public.qa_r(8)), 0, 'J-3: 記録が消える');
select is((select count(*)::int from public.split_times where record_id = public.qa_r(8)), 0, 'J-4: ラップも消える (CASCADE)');
select is((select count(*)::int from public.record_split_limit_exemptions where record_id = public.qa_r(8)), 0, 'J-5: 免除も消える (CASCADE)');
select ok((select consumed_record_id is null and consumed_at is not null from public.timer_handoffs where id = public.qa_id('44449000', 1)),
  'J-6: タイマーの受け渡しは行が残り、consumed_record_id だけが NULL になる (SET NULL。削除は止まらない)');
select is(public.qa_err('j2'), '{"error": "P0002", "hint": "record_id"}'::jsonb, 'J-7: 削除の再送は P0002 (すでに無い)');

-- =============================================================================
-- K. mcp_delete_practice: ログ・タイム・免除が消え、スキャナの受け渡しは参照だけ外れる (10)
-- =============================================================================
select public.qa_login_as(public.qa_u(1));
select public.qa_call('k1', 'mcp_delete_practice', jsonb_build_object('id', public.qa_p(4))) is not null;
select public.qa_call('k2', 'mcp_delete_practice', jsonb_build_object('id', public.qa_p(4))) is not null;
select public.qa_call('k3', 'mcp_delete_practice', jsonb_build_object('id', public.qa_p(3))) is not null;
select public.qa_call('k4', 'mcp_delete_practice', jsonb_build_object('id', public.qa_p(2))) is not null;
select public.qa_logout();

select is(public.qa_ret('k1') ->> 'error', null, 'K-1: 本人の個人の練習を消せる');
select is(public.qa_ret('k1') -> 'deleted',
  jsonb_build_object('id', public.qa_p(4), 'date', '2026-12-04', 'title', 'QA 消す練習', 'place', null, 'note', null, 'log_count', 2, 'time_count', 3),
  'K-2: 返り値は消す前の練習と、ログ・タイムの件数');
select is((select count(*)::int from public.practices where id = public.qa_p(4)), 0, 'K-3: 練習が消える');
select is((select count(*)::int from public.practice_logs where id in (public.qa_l(5), public.qa_l(6))), 0, 'K-4: 練習ログも消える (CASCADE)');
select is((select count(*)::int from public.practice_times where practice_log_id in (public.qa_l(5), public.qa_l(6))), 0, 'K-5: 練習タイムも消える');
select is((select count(*)::int from public.practice_log_time_limit_exemptions where practice_log_id = public.qa_l(5)), 0, 'K-6: 免除も消える');
select ok((select consumed_practice_id is null and consumed_at is not null from public.scanner_handoffs where id = public.qa_id('4444a000', 1)),
  'K-7: スキャナの受け渡しは行が残り、consumed_practice_id だけが NULL になる');
select is(public.qa_err('k2'), '{"error": "P0002", "hint": "practice_id"}'::jsonb, 'K-8: 削除の再送は P0002');
select ok(public.qa_err('k3') = '{"error": "P0002", "hint": "practice_id"}'::jsonb and public.qa_err('k4') = '{"error": "P0002", "hint": "practice_id"}'::jsonb,
  'K-9: チームの練習 (作成者は本人)・他人の練習の削除は P0002');
select ok((select count(*) = 2 from public.practices where id in (public.qa_p(2), public.qa_p(3)))
          and (select count(*) = 2 from public.practice_logs where id in (public.qa_l(3), public.qa_l(4)))
          and (select count(*) = 4 from public.practice_times where practice_log_id in (public.qa_l(3), public.qa_l(4))),
  'K-10: チーム・他人の練習とそのログ・タイム (他のメンバーの分を含む) は消えない');

-- =============================================================================
-- N. Google カレンダーと連携した練習・大会は、修正・削除しない (14.2) (10)
--    記録・練習ログはカレンダーに送らないので、連携した大会の記録・連携した練習のログは直せる
-- =============================================================================
select public.qa_login_as(public.qa_u(1));
select public.qa_call('n1', 'mcp_update_competition', jsonb_build_object('id', public.qa_c(11), 'set', jsonb_build_object('title', 'QA 書き換え'))) is not null;
select public.qa_call('n2', 'mcp_update_competition', jsonb_build_object('id', public.qa_c(11), 'set', jsonb_build_object('pool_type', 1))) is not null;
select public.qa_call('n3', 'mcp_update_practice', jsonb_build_object('id', public.qa_p(6), 'set', jsonb_build_object('date', '2026-12-08'))) is not null;
select public.qa_call('n4', 'mcp_delete_practice', jsonb_build_object('id', public.qa_p(6))) is not null;
select public.qa_call('n5', 'mcp_update_practice', jsonb_build_object('id', public.qa_p(7), 'set', jsonb_build_object('title', 'QA'))) is not null;
select public.qa_call('n6', 'mcp_delete_practice', jsonb_build_object('id', public.qa_p(7))) is not null;
select public.qa_logout();
select is(public.qa_err('n1'), '{"error": "22023", "hint": "google_calendar"}'::jsonb, 'N-1: 連携した大会の大会名の修正は 22023・hint google_calendar');
select is(public.qa_err('n2'), '{"error": "22023", "hint": "google_calendar"}'::jsonb, 'N-2: 連携した大会の水路の修正も 22023');
select ok((select title = 'QA カレンダー連携の大会' and pool_type = 0 from public.competitions where id = public.qa_c(11))
          and (select pool_type = 0 from public.records where id = public.qa_r(24)),
  'N-3: 連携した大会も、その記録の水路も変わらない');
select is(public.qa_err('n3'), '{"error": "22023", "hint": "google_calendar"}'::jsonb, 'N-4: 連携した練習の日付の修正は 22023・hint google_calendar');
select is(public.qa_err('n4'), '{"error": "22023", "hint": "google_calendar"}'::jsonb, 'N-5: 連携した練習の削除も 22023');
select ok((select date = '2026-12-06' from public.practices where id = public.qa_p(6))
          and (select count(*) = 1 from public.practice_logs where id = public.qa_l(8)),
  'N-6: 連携した練習は変わらず、消えず、ログも残る');
select ok(public.qa_err('n5') = '{"error": "P0002", "hint": "practice_id"}'::jsonb and public.qa_err('n6') = '{"error": "P0002", "hint": "practice_id"}'::jsonb,
  'N-7: 他人の連携した練習は P0002 (連携しているかを漏らさない)');
select ok((select title = 'QA 他人の連携の練習' from public.practices where id = public.qa_p(7)), 'N-8: 他人の練習は変わらない');
select public.qa_login_as(public.qa_u(1));
select public.qa_call('n7', 'mcp_update_record', jsonb_build_object('id', public.qa_r(24), 'set', jsonb_build_object('time', 27.80))) is not null;
select public.qa_call('n8', 'mcp_update_practice_log', jsonb_build_object('id', public.qa_l(8), 'set', jsonb_build_object('note', 'QA 連携した練習のログ'))) is not null;
select public.qa_logout();
select ok(public.qa_ret('n7') ->> 'error' is null and (select time = 27.80 from public.records where id = public.qa_r(24)),
  'N-9: 連携した大会に入っている記録のタイムは直せる (記録はカレンダーに送らない)');
select ok(public.qa_ret('n8') ->> 'error' is null and (select note = 'QA 連携した練習のログ' from public.practice_logs where id = public.qa_l(8)),
  'N-10: 連携した練習のログは直せる (練習ログはカレンダーに送らない)');

-- =============================================================================
-- O. 範囲外の既存タイムの拒否は本数・セット数を減らしたときだけ / 水路の拒否は移し先を探すより先 (4)
-- =============================================================================
select public.qa_login_as(public.qa_u(1));
select public.qa_call('o1', 'mcp_update_practice_log', jsonb_build_object('id', public.qa_l(10), 'set', jsonb_build_object('note', 'QA メモだけ'))) is not null;
select public.qa_call('o2', 'mcp_update_record', jsonb_build_object('id', public.qa_r(25), 'set', jsonb_build_object('pool_type', 1),
  'competition', jsonb_build_object('mode', 'existing', 'id', public.qa_c(3)))) is not null;
select public.qa_logout();
select is(public.qa_ret('o1') ->> 'error', null, 'O-1: 本数・セット数を減らさない修正は、範囲外の既存タイム (古いデータ) があっても通る');
select ok((select note = 'QA メモだけ' and rep_count = 2 from public.practice_logs where id = public.qa_l(10)) and public.qa_times(public.qa_l(10)) = '1-1:31.00,1-2:32.00,1-3:33.00',
  'O-2: メモだけが変わり、既存のタイムは残る');
select is(public.qa_err('o2'), '{"error": "22023", "hint": "pool"}'::jsonb,
  'O-3: 水路と一緒に他人の大会へ移す依頼は、P0002 (移し先) より先に 22023・hint pool');
select ok((select competition_id = public.qa_c(1) and pool_type = 0 from public.records where id = public.qa_r(25)), 'O-4: 記録は移らず、水路も変わらない');

-- =============================================================================
-- L. 保護者アカウント: 対象が無くても、まず 42501・guardian_read_only (A9) (7)
-- =============================================================================
select public.qa_login_as(public.qa_u(3));
select public.qa_call('l1', 'mcp_update_record', jsonb_build_object('id', public.qa_r(1), 'set', jsonb_build_object('time', 70))) is not null;
select public.qa_call('l2', 'mcp_update_competition', jsonb_build_object('id', public.qa_c(99), 'set', jsonb_build_object('title', 'QA'))) is not null;
select public.qa_call('l3', 'mcp_update_practice_log', jsonb_build_object('id', public.qa_l(1), 'set', jsonb_build_object('note', 'QA'))) is not null;
select public.qa_call('l4', 'mcp_update_practice', jsonb_build_object('id', public.qa_p(99), 'set', jsonb_build_object('title', 'QA'))) is not null;
select public.qa_call('l5', 'mcp_delete_record', jsonb_build_object('id', public.qa_r(1))) is not null;
select public.qa_call('l6', 'mcp_delete_practice', jsonb_build_object('id', public.qa_p(1))) is not null;
select public.qa_logout();

select is(public.qa_err('l1'), '{"error": "42501", "hint": "guardian_read_only"}'::jsonb, 'L-1: 保護者の記録の修正は 42501・guardian_read_only (他人の記録の id でも not_found より先)');
select is(public.qa_err('l2'), '{"error": "42501", "hint": "guardian_read_only"}'::jsonb, 'L-2: 保護者の大会の修正は、存在しない id でも 42501');
select is(public.qa_err('l3'), '{"error": "42501", "hint": "guardian_read_only"}'::jsonb, 'L-3: 保護者の練習ログの修正は 42501');
select is(public.qa_err('l4'), '{"error": "42501", "hint": "guardian_read_only"}'::jsonb, 'L-4: 保護者の練習の修正は 42501');
select is(public.qa_err('l5'), '{"error": "42501", "hint": "guardian_read_only"}'::jsonb, 'L-5: 保護者の記録の削除は 42501');
select is(public.qa_err('l6'), '{"error": "42501", "hint": "guardian_read_only"}'::jsonb, 'L-6: 保護者の練習の削除は 42501');
select ok((select count(*) = 1 from public.records where id = public.qa_r(1)) and (select count(*) = 1 from public.practices where id = public.qa_p(1)),
  'L-7: 保護者の呼び出しでは何も消えない');

-- =============================================================================
-- M. 本人が分からない呼び出し (4)
-- =============================================================================
select public.qa_login_without_sub();
select public.qa_call('m1', 'mcp_update_record', jsonb_build_object('id', public.qa_r(1), 'set', jsonb_build_object('time', 99))) is not null;
select public.qa_call('m2', 'mcp_delete_practice', jsonb_build_object('id', public.qa_p(1))) is not null;
select public.qa_logout();
select public.qa_login_anon();
select public.qa_call('m3', 'mcp_delete_record', jsonb_build_object('id', public.qa_r(1))) is not null;
select public.qa_logout();

select ok(public.qa_ret('m1') ->> 'error' is not null and (select time <> 99 from public.records where id = public.qa_r(1)),
  'M-1: auth.uid() が無い修正は例外で、何も変えない');
select ok(public.qa_ret('m2') ->> 'error' is not null and (select count(*) = 1 from public.practices where id = public.qa_p(1)),
  'M-2: auth.uid() が無い削除は例外で、何も消さない');
select is(public.qa_ret('m3') ->> 'error', '42501', 'M-3: anon は呼べない (実行権限なし)');
select is((select count(*)::int from public.records where id = public.qa_r(1)), 1, 'M-4: anon の呼び出しで何も消えない');

select * from finish();
rollback;
