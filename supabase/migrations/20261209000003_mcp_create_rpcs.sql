-- =============================================================================
-- MCP サーバの作成ツール (docs/specs/mcp-server.md 13章): 練習ログ・大会記録を1つのトランザクションで作る RPC
-- =============================================================================
-- SECURITY INVOKER: RLS・無料プランの上限トリガ・保護者アカウントのトリガがそのまま効く。
--   途中で拒否されたら、親 (練習・大会) も含めて何も残らない。
-- 書く行は全部 user_id = auth.uid()・created_via = 'mcp'。payload の user_id・team_id・created_via・記録の pool_type は使わない。
-- 冪等: payload の id (Worker が request_id から決める) が本人の行として既にあれば、何も書かずに保存済みの内容を返す。
-- created_at は入力の順に clock_timestamp() で増やす (アプリのログ・記録の並びが入力どおりになる)。
-- =============================================================================

CREATE OR REPLACE FUNCTION public.mcp_create_practice_log(p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY INVOKER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_practice_id uuid := (p_payload #>> '{practice,id}')::uuid;
  v_already boolean;
  v_log jsonb;
  v_time jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'authentication required' USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- 同じ依頼が同時に来ても、後の1本は主キーの重複で落ちずに保存済みの内容を返す
  --   (先の1本がコミットするまで待ってから DO NOTHING になる)
  INSERT INTO public.practices (id, user_id, created_by, team_id, date, title, place, note, created_via)
  VALUES (
    v_practice_id, v_uid, v_uid, NULL,
    (p_payload #>> '{practice,date}')::date,
    p_payload #>> '{practice,title}',
    p_payload #>> '{practice,place}',
    p_payload #>> '{practice,note}',
    'mcp'
  )
  ON CONFLICT (id) DO NOTHING;
  v_already := NOT FOUND;

  IF v_already THEN
    -- 他人の練習の id だった: 内容を返さずに拒否する
    IF NOT EXISTS (SELECT 1 FROM public.practices p WHERE p.id = v_practice_id AND p.user_id = v_uid) THEN
      RAISE EXCEPTION 'practice id already exists' USING ERRCODE = 'unique_violation';
    END IF;
  ELSE
    FOR v_log IN SELECT value FROM jsonb_array_elements(p_payload -> 'logs') LOOP
      INSERT INTO public.practice_logs
        (id, user_id, practice_id, style, swim_category, rep_count, set_count, distance, circle, note, created_via, created_at)
      VALUES (
        (v_log ->> 'id')::uuid, v_uid, v_practice_id,
        v_log ->> 'style',
        (v_log ->> 'swim_category')::public.swim_category_enum,
        (v_log ->> 'rep_count')::integer,
        (v_log ->> 'set_count')::integer,
        (v_log ->> 'distance')::integer,
        (v_log ->> 'circle')::numeric,
        v_log ->> 'note',
        'mcp', clock_timestamp()
      );

      FOR v_time IN SELECT value FROM jsonb_array_elements(v_log -> 'times') LOOP
        INSERT INTO public.practice_times (id, user_id, practice_log_id, set_number, rep_number, time, created_at)
        VALUES (
          (v_time ->> 'id')::uuid, v_uid, (v_log ->> 'id')::uuid,
          (v_time ->> 'set_number')::integer,
          (v_time ->> 'rep_number')::integer,
          (v_time ->> 'time')::numeric,
          clock_timestamp()
        );
      END LOOP;
    END LOOP;
  END IF;

  RETURN jsonb_build_object(
    'already_saved', v_already,
    'practice', (
      SELECT jsonb_build_object('id', p.id, 'date', p.date, 'title', p.title, 'place', p.place, 'note', p.note)
        FROM public.practices p WHERE p.id = v_practice_id
    ),
    'logs', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'id', l.id, 'style', l.style, 'swim_category', l.swim_category, 'distance', l.distance,
          'rep_count', l.rep_count, 'set_count', l.set_count, 'circle', l.circle, 'note', l.note,
          'times', COALESCE((
            SELECT jsonb_agg(
              jsonb_build_object('set_number', t.set_number, 'rep_number', t.rep_number, 'time', t.time)
              ORDER BY t.set_number, t.rep_number)
              FROM public.practice_times t WHERE t.practice_log_id = l.id
          ), '[]'::jsonb)
        ) ORDER BY l.created_at, l.id)
        FROM public.practice_logs l WHERE l.practice_id = v_practice_id AND l.user_id = v_uid
    ), '[]'::jsonb)
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.mcp_create_competition_result(p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY INVOKER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_mode text := p_payload #>> '{competition,mode}';
  v_competition_id uuid := (p_payload #>> '{competition,id}')::uuid;
  v_pool_type smallint;
  v_already boolean;
  v_record jsonb;
  v_split jsonb;
  v_record_ids uuid[];
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'authentication required' USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF v_mode IS DISTINCT FROM 'existing' AND v_mode IS DISTINCT FROM 'new' THEN
    RAISE EXCEPTION 'competition.mode must be existing or new' USING ERRCODE = 'invalid_parameter_value';
  END IF;

  SELECT array_agg((r ->> 'id')::uuid) INTO v_record_ids FROM jsonb_array_elements(p_payload -> 'records') r;

  IF v_mode = 'existing' THEN
    SELECT c.pool_type INTO v_pool_type
      FROM public.competitions c
     WHERE c.id = v_competition_id AND c.user_id = v_uid AND c.team_id IS NULL;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'competition_not_found' USING ERRCODE = 'no_data_found';
    END IF;
  END IF;

  v_already := EXISTS (SELECT 1 FROM public.records r WHERE r.id = ANY (v_record_ids) AND r.user_id = v_uid);

  IF NOT v_already THEN
    IF v_mode = 'new' THEN
      v_pool_type := (p_payload #>> '{competition,pool_type}')::smallint;
      -- 同じ依頼が同時に来ても、後の1本は主キーの重複で落ちずに保存済みの内容を返す
      INSERT INTO public.competitions (id, user_id, created_by, team_id, title, date, end_date, place, pool_type, created_via)
      VALUES (
        v_competition_id, v_uid, v_uid, NULL,
        p_payload #>> '{competition,title}',
        (p_payload #>> '{competition,date}')::date,
        (p_payload #>> '{competition,end_date}')::date,
        p_payload #>> '{competition,place}',
        v_pool_type,
        'mcp'
      )
      ON CONFLICT (id) DO NOTHING;
      IF NOT FOUND THEN
        IF NOT EXISTS (SELECT 1 FROM public.competitions c WHERE c.id = v_competition_id AND c.user_id = v_uid) THEN
          RAISE EXCEPTION 'competition id already exists' USING ERRCODE = 'unique_violation';
        END IF;
        v_already := true;
      END IF;
    END IF;

    IF NOT v_already THEN
      FOR v_record IN SELECT value FROM jsonb_array_elements(p_payload -> 'records') LOOP
        INSERT INTO public.records
          (id, user_id, competition_id, style_id, time, pool_type, reaction_time, note, is_relaying, team_id, created_via, created_at)
        VALUES (
          (v_record ->> 'id')::uuid, v_uid, v_competition_id,
          (v_record ->> 'style_id')::integer,
          (v_record ->> 'time')::numeric,
          v_pool_type,
          (v_record ->> 'reaction_time')::numeric,
          v_record ->> 'note',
          false, NULL, 'mcp', clock_timestamp()
        )
        ON CONFLICT (id) DO NOTHING;
        IF NOT FOUND THEN
          -- 同時に来た同じ依頼の記録が先にコミットされた (他人の記録の id なら、下の返り値で自分の行が無く空になる)
          v_already := true;
          EXIT;
        END IF;

        FOR v_split IN SELECT value FROM jsonb_array_elements(v_record -> 'splits') LOOP
          INSERT INTO public.split_times (id, record_id, distance, split_time, created_at)
          VALUES (
            (v_split ->> 'id')::uuid, (v_record ->> 'id')::uuid,
            (v_split ->> 'distance')::numeric,
            (v_split ->> 'split_time')::numeric,
            clock_timestamp()
          );
        END LOOP;
      END LOOP;
    END IF;
  END IF;

  -- 保存済みのときは、依頼の大会ではなく、保存済みの記録が実際に入っている大会を返す
  IF v_already THEN
    SELECT COALESCE(
             (SELECT r.competition_id FROM public.records r
               WHERE r.id = ANY (v_record_ids) AND r.user_id = v_uid
               ORDER BY r.created_at, r.id LIMIT 1),
             v_competition_id)
      INTO v_competition_id;
  END IF;

  RETURN jsonb_build_object(
    'already_saved', v_already,
    'competition', (
      SELECT jsonb_build_object('id', c.id, 'title', c.title, 'date', c.date, 'end_date', c.end_date, 'place', c.place, 'pool_type', c.pool_type)
        FROM public.competitions c WHERE c.id = v_competition_id
    ),
    'records', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'id', r.id, 'style_id', r.style_id, 'time', r.time, 'reaction_time', r.reaction_time, 'note', r.note,
          'splits', COALESCE((
            SELECT jsonb_agg(jsonb_build_object('distance', s.distance, 'split_time', s.split_time) ORDER BY s.created_at, s.id)
              FROM public.split_times s WHERE s.record_id = r.id
          ), '[]'::jsonb)
        ) ORDER BY r.created_at, r.id)
        FROM public.records r WHERE r.id = ANY (v_record_ids) AND r.user_id = v_uid
    ), '[]'::jsonb)
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.mcp_create_practice_log(jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.mcp_create_practice_log(jsonb) FROM anon;
GRANT EXECUTE ON FUNCTION public.mcp_create_practice_log(jsonb) TO authenticated;

REVOKE ALL ON FUNCTION public.mcp_create_competition_result(jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.mcp_create_competition_result(jsonb) FROM anon;
GRANT EXECUTE ON FUNCTION public.mcp_create_competition_result(jsonb) TO authenticated;

COMMENT ON FUNCTION public.mcp_create_practice_log(jsonb) IS
  'MCP の create_practice_log。練習・ログ・タイムを1つのトランザクションで作る (SECURITY INVOKER)。payload の練習の id が本人の行として既にあれば何も書かず保存済みの内容を返す';
COMMENT ON FUNCTION public.mcp_create_competition_result(jsonb) IS
  'MCP の create_competition_result。大会 (新規なら) と記録・ラップを1つのトランザクションで作る (SECURITY INVOKER)。使えない大会は P0002。payload の記録の id が本人の行として既にあれば何も書かず保存済みの内容を返す';
