-- =============================================================================
-- MCP サーバの修正・削除ツール (docs/specs/mcp-server.md 14章): 1つのトランザクションで直す・消す RPC
-- =============================================================================
-- SECURITY INVOKER: RLS・無料プランの上限トリガ・保護者アカウントのトリガがそのまま効く。
--   途中で拒否されたら (入れ直しの上限など)、消したラップ・タイムも含めて何も変わらない。
-- 対象にできるのは本人の個人の行だけ (チーム・他人・存在しない id は同じ P0002 'not_found'。hint は入力の項目名)。
--   保護者は対象を探す前に 42501 + hint guardian_read_only。成り立たない依頼は 22023 + hint (splits・times・pool・end_date)。
-- payload の set は、キーがある項目だけを変える (null でもそのキーの値にする)。
--   user_id・team_id・created_via・created_by・id は set にあっても使わない (created_via は変えない)。
-- Google カレンダーと連携している練習・大会 (google_event_id あり) の修正・削除は、予定が取り残されるので 22023 + hint google_calendar で拒否する。
-- ラップ・タイムを入れ替えるときは、種目・本数を変える前に古い行を消し、変えた後に入れ直す
--   (古いラップが既存の種目変更のトリガに数えられて拒否されない)。
-- =============================================================================

-- 記録 1件の before/after/deleted に返す形。呼び出し元の権限で読み、本人の行以外は返さない
CREATE OR REPLACE FUNCTION public.mcp_record_snapshot(p_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SECURITY INVOKER
 SET search_path TO 'public'
AS $function$
  SELECT jsonb_build_object(
    'id', r.id, 'style_id', r.style_id, 'time', r.time, 'reaction_time', r.reaction_time, 'note', r.note,
    'pool_type', r.pool_type,
    'competition', (
      SELECT jsonb_build_object('id', c.id, 'title', c.title, 'date', c.date, 'end_date', c.end_date,
                                'place', c.place, 'pool_type', c.pool_type)
        FROM public.competitions c WHERE c.id = r.competition_id
    ),
    'splits', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('distance', s.distance, 'split_time', s.split_time) ORDER BY s.distance)
        FROM public.split_times s WHERE s.record_id = r.id
    ), '[]'::jsonb)
  )
  FROM public.records r
  WHERE r.id = p_id AND r.user_id = auth.uid();
$function$;

-- 練習ログ 1件の before/after に返す形
CREATE OR REPLACE FUNCTION public.mcp_practice_log_snapshot(p_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SECURITY INVOKER
 SET search_path TO 'public'
AS $function$
  SELECT jsonb_build_object(
    'id', l.id, 'practice_id', l.practice_id, 'style', l.style, 'swim_category', l.swim_category,
    'distance', l.distance, 'rep_count', l.rep_count, 'set_count', l.set_count, 'circle', l.circle, 'note', l.note,
    'times', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('set_number', t.set_number, 'rep_number', t.rep_number, 'time', t.time)
                       ORDER BY t.set_number, t.rep_number)
        FROM public.practice_times t WHERE t.practice_log_id = l.id
    ), '[]'::jsonb)
  )
  FROM public.practice_logs l
  WHERE l.id = p_id AND l.user_id = auth.uid();
$function$;

CREATE OR REPLACE FUNCTION public.mcp_update_record(p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY INVOKER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_id uuid := (p_payload ->> 'id')::uuid;
  v_set jsonb := COALESCE(p_payload -> 'set', '{}'::jsonb);
  v_mode text := p_payload #>> '{competition,mode}';
  v_competition_id uuid;
  v_old_style_id integer;
  v_old_competition_id uuid;
  v_new_style_id integer;
  v_old_distance integer;
  v_new_distance integer;
  v_pool_type smallint;
  v_before jsonb;
  v_split jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'authentication required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF public.is_guardian_account() THEN
    RAISE EXCEPTION 'guardian accounts are read-only' USING ERRCODE = '42501', HINT = 'guardian_read_only';
  END IF;

  SELECT r.style_id, r.competition_id, r.pool_type INTO v_old_style_id, v_old_competition_id, v_pool_type
    FROM public.records r
    LEFT JOIN public.competitions c ON c.id = r.competition_id
   WHERE r.id = v_id AND r.user_id = v_uid AND r.team_id IS NULL AND (r.competition_id IS NULL OR (c.id IS NOT NULL AND c.team_id IS NULL))
   FOR UPDATE OF r;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002', HINT = 'record_id';
  END IF;
  v_before := public.mcp_record_snapshot(v_id);

  -- 水路は大会に従う。大会に入る記録・入る予定の記録の水路は直接変えられない
  IF v_set ? 'pool_type' AND (v_mode IS NOT NULL OR v_old_competition_id IS NOT NULL) THEN
    RAISE EXCEPTION 'pool_type of a record in a competition follows the competition' USING ERRCODE = '22023', HINT = 'pool';
  END IF;

  v_competition_id := v_old_competition_id;
  IF v_mode = 'existing' THEN
    v_competition_id := (p_payload #>> '{competition,id}')::uuid;
    SELECT c.pool_type INTO v_pool_type
      FROM public.competitions c WHERE c.id = v_competition_id AND c.user_id = v_uid AND c.team_id IS NULL;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002', HINT = 'competition';
    END IF;
  ELSIF v_mode = 'new' THEN
    v_competition_id := (p_payload #>> '{competition,id}')::uuid;
    -- 同じ依頼の再送では、作らずに本人の大会へ移す
    INSERT INTO public.competitions (id, user_id, created_by, team_id, title, date, end_date, place, pool_type, created_via)
    VALUES (
      v_competition_id, v_uid, v_uid, NULL,
      p_payload #>> '{competition,title}',
      (p_payload #>> '{competition,date}')::date,
      (p_payload #>> '{competition,end_date}')::date,
      p_payload #>> '{competition,place}',
      (p_payload #>> '{competition,pool_type}')::smallint,
      'mcp'
    )
    ON CONFLICT (id) DO NOTHING;
    SELECT c.pool_type INTO v_pool_type
      FROM public.competitions c WHERE c.id = v_competition_id AND c.user_id = v_uid AND c.team_id IS NULL;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002', HINT = 'competition';
    END IF;
  ELSIF v_mode IS NOT NULL THEN
    RAISE EXCEPTION 'competition.mode must be existing or new' USING ERRCODE = 'invalid_parameter_value';
  ELSIF v_set ? 'pool_type' THEN
    v_pool_type := (v_set ->> 'pool_type')::smallint;
  END IF;

  v_new_style_id := CASE WHEN v_set ? 'style_id' THEN (v_set ->> 'style_id')::integer ELSE v_old_style_id END;
  SELECT s.distance INTO v_old_distance FROM public.styles s WHERE s.id = v_old_style_id;
  SELECT s.distance INTO v_new_distance FROM public.styles s WHERE s.id = v_new_style_id;

  -- 変更後の距離を超える地点のラップは残せない (ちょうど変更後の距離のラップはゴールとして残る)
  IF p_payload ? 'splits' THEN
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_payload -> 'splits') s WHERE (s ->> 'distance')::numeric > v_new_distance) THEN
      RAISE EXCEPTION 'split distance exceeds the race distance' USING ERRCODE = '22023', HINT = 'splits';
    END IF;
  ELSIF v_new_distance IS DISTINCT FROM v_old_distance
        AND EXISTS (SELECT 1 FROM public.split_times s WHERE s.record_id = v_id AND s.distance > v_new_distance) THEN
    RAISE EXCEPTION 'split distance exceeds the race distance' USING ERRCODE = '22023', HINT = 'splits';
  END IF;

  IF p_payload ? 'splits' THEN
    DELETE FROM public.split_times WHERE record_id = v_id;
  END IF;

  UPDATE public.records r
     SET time = CASE WHEN v_set ? 'time' THEN (v_set ->> 'time')::numeric ELSE r.time END,
         reaction_time = CASE WHEN v_set ? 'reaction_time' THEN (v_set ->> 'reaction_time')::numeric ELSE r.reaction_time END,
         note = CASE WHEN v_set ? 'note' THEN v_set ->> 'note' ELSE r.note END,
         style_id = v_new_style_id,
         competition_id = v_competition_id,
         pool_type = v_pool_type
   WHERE r.id = v_id;

  IF p_payload ? 'splits' THEN
    FOR v_split IN SELECT value FROM jsonb_array_elements(p_payload -> 'splits') LOOP
      INSERT INTO public.split_times (record_id, distance, split_time, created_at)
      VALUES (v_id, (v_split ->> 'distance')::numeric, (v_split ->> 'split_time')::numeric, clock_timestamp());
    END LOOP;
  END IF;

  RETURN jsonb_build_object('before', v_before, 'after', public.mcp_record_snapshot(v_id));
END;
$function$;

CREATE OR REPLACE FUNCTION public.mcp_update_competition(p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY INVOKER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_id uuid := (p_payload ->> 'id')::uuid;
  v_set jsonb := COALESCE(p_payload -> 'set', '{}'::jsonb);
  v_old public.competitions%ROWTYPE;
  v_date date;
  v_end_date date;
  v_pool_type smallint;
  v_changed integer := 0;
  v_before jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'authentication required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF public.is_guardian_account() THEN
    RAISE EXCEPTION 'guardian accounts are read-only' USING ERRCODE = '42501', HINT = 'guardian_read_only';
  END IF;

  SELECT * INTO v_old FROM public.competitions c WHERE c.id = v_id AND c.user_id = v_uid AND c.team_id IS NULL FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002', HINT = 'competition_id';
  END IF;
  IF v_old.google_event_id IS NOT NULL THEN
    RAISE EXCEPTION 'competition is linked to Google Calendar' USING ERRCODE = '22023', HINT = 'google_calendar';
  END IF;
  v_before := jsonb_build_object('id', v_old.id, 'title', v_old.title, 'date', v_old.date, 'end_date', v_old.end_date,
                                 'place', v_old.place, 'pool_type', v_old.pool_type);

  v_date := CASE WHEN v_set ? 'date' THEN (v_set ->> 'date')::date ELSE v_old.date END;
  v_end_date := CASE WHEN v_set ? 'end_date' THEN (v_set ->> 'end_date')::date ELSE v_old.end_date END;
  IF v_end_date IS NOT NULL AND v_end_date < v_date THEN
    RAISE EXCEPTION 'end_date is before date' USING ERRCODE = '22023', HINT = 'end_date';
  END IF;
  v_pool_type := CASE WHEN v_set ? 'pool_type' THEN (v_set ->> 'pool_type')::smallint ELSE v_old.pool_type END;

  -- 水路が変わると、既存のトリガがこの大会の記録の水路を揃える。返すのは本人の記録の件数
  IF v_pool_type IS DISTINCT FROM v_old.pool_type THEN
    SELECT count(*) INTO v_changed FROM public.records r
     WHERE r.competition_id = v_id AND r.user_id = v_uid AND r.pool_type IS DISTINCT FROM v_pool_type;
  END IF;

  UPDATE public.competitions c
     SET title = CASE WHEN v_set ? 'title' THEN v_set ->> 'title' ELSE c.title END,
         date = v_date,
         end_date = v_end_date,
         place = CASE WHEN v_set ? 'place' THEN v_set ->> 'place' ELSE c.place END,
         pool_type = v_pool_type
   WHERE c.id = v_id;

  RETURN jsonb_build_object(
    'before', v_before,
    'after', (
      SELECT jsonb_build_object('id', c.id, 'title', c.title, 'date', c.date, 'end_date', c.end_date,
                                'place', c.place, 'pool_type', c.pool_type)
        FROM public.competitions c WHERE c.id = v_id
    ),
    'pool_changed_record_count', v_changed
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.mcp_update_practice_log(p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY INVOKER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_id uuid := (p_payload ->> 'id')::uuid;
  v_set jsonb := COALESCE(p_payload -> 'set', '{}'::jsonb);
  v_old public.practice_logs%ROWTYPE;
  v_rep_count integer;
  v_set_count integer;
  v_before jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'authentication required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF public.is_guardian_account() THEN
    RAISE EXCEPTION 'guardian accounts are read-only' USING ERRCODE = '42501', HINT = 'guardian_read_only';
  END IF;

  SELECT l.* INTO v_old
    FROM public.practice_logs l
    JOIN public.practices p ON p.id = l.practice_id
   WHERE l.id = v_id AND l.user_id = v_uid AND p.user_id = v_uid AND p.team_id IS NULL
   FOR UPDATE OF l;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002', HINT = 'practice_log_id';
  END IF;
  v_before := public.mcp_practice_log_snapshot(v_id);

  v_rep_count := CASE WHEN v_set ? 'rep_count' THEN (v_set ->> 'rep_count')::integer ELSE v_old.rep_count END;
  v_set_count := CASE WHEN v_set ? 'set_count' THEN (v_set ->> 'set_count')::integer ELSE v_old.set_count END;

  IF p_payload ? 'times' THEN
    IF jsonb_array_length(p_payload -> 'times') > v_rep_count * v_set_count THEN
      RAISE EXCEPTION 'too many times for rep_count x set_count' USING ERRCODE = '22023', HINT = 'times';
    END IF;
  ELSIF (v_rep_count < v_old.rep_count OR v_set_count < v_old.set_count)
        AND EXISTS (SELECT 1 FROM public.practice_times t
                     WHERE t.practice_log_id = v_id AND (t.rep_number > v_rep_count OR t.set_number > v_set_count)) THEN
    RAISE EXCEPTION 'existing times are out of range of rep_count x set_count' USING ERRCODE = '22023', HINT = 'times';
  END IF;

  IF p_payload ? 'times' THEN
    DELETE FROM public.practice_times WHERE practice_log_id = v_id;
  END IF;

  UPDATE public.practice_logs l
     SET style = CASE WHEN v_set ? 'style' THEN v_set ->> 'style' ELSE l.style END,
         swim_category = CASE WHEN v_set ? 'swim_category' THEN (v_set ->> 'swim_category')::public.swim_category_enum ELSE l.swim_category END,
         distance = CASE WHEN v_set ? 'distance' THEN (v_set ->> 'distance')::integer ELSE l.distance END,
         rep_count = v_rep_count,
         set_count = v_set_count,
         circle = CASE WHEN v_set ? 'circle' THEN (v_set ->> 'circle')::numeric ELSE l.circle END,
         note = CASE WHEN v_set ? 'note' THEN v_set ->> 'note' ELSE l.note END
   WHERE l.id = v_id;

  IF p_payload ? 'times' THEN
    INSERT INTO public.practice_times (user_id, practice_log_id, set_number, rep_number, time, created_at)
    SELECT v_uid, v_id, ((t.n - 1) / v_rep_count) + 1, ((t.n - 1) % v_rep_count) + 1, t.v::numeric, clock_timestamp()
      FROM jsonb_array_elements_text(p_payload -> 'times') WITH ORDINALITY AS t(v, n);
  END IF;

  RETURN jsonb_build_object('before', v_before, 'after', public.mcp_practice_log_snapshot(v_id));
END;
$function$;

CREATE OR REPLACE FUNCTION public.mcp_update_practice(p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY INVOKER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_id uuid := (p_payload ->> 'id')::uuid;
  v_set jsonb := COALESCE(p_payload -> 'set', '{}'::jsonb);
  v_old public.practices%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'authentication required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF public.is_guardian_account() THEN
    RAISE EXCEPTION 'guardian accounts are read-only' USING ERRCODE = '42501', HINT = 'guardian_read_only';
  END IF;

  SELECT * INTO v_old FROM public.practices p WHERE p.id = v_id AND p.user_id = v_uid AND p.team_id IS NULL FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002', HINT = 'practice_id';
  END IF;
  IF v_old.google_event_id IS NOT NULL THEN
    RAISE EXCEPTION 'practice is linked to Google Calendar' USING ERRCODE = '22023', HINT = 'google_calendar';
  END IF;

  UPDATE public.practices p
     SET date = CASE WHEN v_set ? 'date' THEN (v_set ->> 'date')::date ELSE p.date END,
         title = CASE WHEN v_set ? 'title' THEN v_set ->> 'title' ELSE p.title END,
         place = CASE WHEN v_set ? 'place' THEN v_set ->> 'place' ELSE p.place END,
         note = CASE WHEN v_set ? 'note' THEN v_set ->> 'note' ELSE p.note END
   WHERE p.id = v_id;

  RETURN jsonb_build_object(
    'before', jsonb_build_object('id', v_old.id, 'date', v_old.date, 'title', v_old.title, 'place', v_old.place, 'note', v_old.note),
    'after', (
      SELECT jsonb_build_object('id', p.id, 'date', p.date, 'title', p.title, 'place', p.place, 'note', p.note)
        FROM public.practices p WHERE p.id = v_id
    )
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.mcp_delete_record(p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY INVOKER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_id uuid := (p_payload ->> 'id')::uuid;
  v_deleted jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'authentication required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF public.is_guardian_account() THEN
    RAISE EXCEPTION 'guardian accounts are read-only' USING ERRCODE = '42501', HINT = 'guardian_read_only';
  END IF;

  PERFORM 1
    FROM public.records r
    LEFT JOIN public.competitions c ON c.id = r.competition_id
   WHERE r.id = v_id AND r.user_id = v_uid AND r.team_id IS NULL AND (r.competition_id IS NULL OR (c.id IS NOT NULL AND c.team_id IS NULL))
   FOR UPDATE OF r;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002', HINT = 'record_id';
  END IF;

  v_deleted := public.mcp_record_snapshot(v_id);
  DELETE FROM public.records WHERE id = v_id;
  RETURN jsonb_build_object('deleted', v_deleted);
END;
$function$;

CREATE OR REPLACE FUNCTION public.mcp_delete_practice(p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY INVOKER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_id uuid := (p_payload ->> 'id')::uuid;
  v_old public.practices%ROWTYPE;
  v_log_count integer;
  v_time_count integer;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'authentication required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF public.is_guardian_account() THEN
    RAISE EXCEPTION 'guardian accounts are read-only' USING ERRCODE = '42501', HINT = 'guardian_read_only';
  END IF;

  SELECT * INTO v_old FROM public.practices p WHERE p.id = v_id AND p.user_id = v_uid AND p.team_id IS NULL FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002', HINT = 'practice_id';
  END IF;
  IF v_old.google_event_id IS NOT NULL THEN
    RAISE EXCEPTION 'practice is linked to Google Calendar' USING ERRCODE = '22023', HINT = 'google_calendar';
  END IF;

  SELECT count(*) INTO v_log_count FROM public.practice_logs l WHERE l.practice_id = v_id;
  SELECT count(*) INTO v_time_count
    FROM public.practice_times t JOIN public.practice_logs l ON l.id = t.practice_log_id WHERE l.practice_id = v_id;

  DELETE FROM public.practices WHERE id = v_id;

  RETURN jsonb_build_object('deleted', jsonb_build_object(
    'id', v_old.id, 'date', v_old.date, 'title', v_old.title, 'place', v_old.place, 'note', v_old.note,
    'log_count', v_log_count, 'time_count', v_time_count));
END;
$function$;

REVOKE ALL ON FUNCTION public.mcp_record_snapshot(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.mcp_record_snapshot(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.mcp_record_snapshot(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.mcp_practice_log_snapshot(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.mcp_practice_log_snapshot(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.mcp_practice_log_snapshot(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.mcp_update_record(jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.mcp_update_record(jsonb) FROM anon;
GRANT EXECUTE ON FUNCTION public.mcp_update_record(jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.mcp_update_competition(jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.mcp_update_competition(jsonb) FROM anon;
GRANT EXECUTE ON FUNCTION public.mcp_update_competition(jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.mcp_update_practice_log(jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.mcp_update_practice_log(jsonb) FROM anon;
GRANT EXECUTE ON FUNCTION public.mcp_update_practice_log(jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.mcp_update_practice(jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.mcp_update_practice(jsonb) FROM anon;
GRANT EXECUTE ON FUNCTION public.mcp_update_practice(jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.mcp_delete_record(jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.mcp_delete_record(jsonb) FROM anon;
GRANT EXECUTE ON FUNCTION public.mcp_delete_record(jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.mcp_delete_practice(jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.mcp_delete_practice(jsonb) FROM anon;
GRANT EXECUTE ON FUNCTION public.mcp_delete_practice(jsonb) TO authenticated;

COMMENT ON FUNCTION public.mcp_update_record(jsonb) IS
  'MCP の update_my_record。記録の項目・ラップの入れ替え・大会の移動を1つのトランザクションで行う (SECURITY INVOKER)。対象外は P0002 not_found、成り立たない依頼は 22023';
COMMENT ON FUNCTION public.mcp_update_competition(jsonb) IS
  'MCP の update_my_competition。大会を直し、水路が変わった本人の記録の件数を返す (SECURITY INVOKER)';
COMMENT ON FUNCTION public.mcp_update_practice_log(jsonb) IS
  'MCP の update_my_practice_log。ログの項目と練習タイムの入れ替えを1つのトランザクションで行う (SECURITY INVOKER)';
COMMENT ON FUNCTION public.mcp_update_practice(jsonb) IS
  'MCP の update_my_practice。練習の日付・タイトル・場所・メモを直す (SECURITY INVOKER)';
COMMENT ON FUNCTION public.mcp_delete_record(jsonb) IS
  'MCP の delete_my_record。本人の個人の記録を1件消し、消した内容を返す (SECURITY INVOKER)';
COMMENT ON FUNCTION public.mcp_delete_practice(jsonb) IS
  'MCP の delete_my_practice。本人の個人の練習を1件消し、消した内容と件数を返す (SECURITY INVOKER)';
COMMENT ON FUNCTION public.mcp_record_snapshot(uuid) IS 'mcp_update_record・mcp_delete_record の返り値の形 (本人の記録だけ)';
COMMENT ON FUNCTION public.mcp_practice_log_snapshot(uuid) IS 'mcp_update_practice_log の返り値の形 (本人のログだけ)';
