-- =============================================================================
-- save_team_practice_logs: チーム練習ログの代理入力の差分保存 (Sprint Contract fix5 D1、2026-12-17)
--
-- 旧 replace_practice_logs は「練習のログを全部消して入れ直す」ため、管理者が画面を開いた後に
-- 本人が直した値・メモ・タグ・動画・作成経路・ログ id を巻き込んで壊していた。
-- この関数は送られたログだけを書き、送られなかったログには触らない。
--   - p_logs の要素 (id 必須): その id がこの練習の既存ログなら列・タイム・タグを書き換える
--     (id・video_path・video_thumbnail_path・created_via・created_at・免除は変えない)。
--     どこにも無い id なら、その id で新しく作る (応答が失われた再送でも二重に作らない)
--   - p_delete_log_ids: 挙げたログだけを消す。既に無い id は何もしない (再送のため)
--   - 呼べるのはチーム練習のチームの現役の管理者だけ。個人練習は対象外
--   - 対象 (書き換え・作成・削除するログの持ち主) は、そのチームの現役メンバー (保護者を除く) だけ。
--     除名者・非 active のログを消す・直す手段は作らない
--   - 楽観ロックはしない (後勝ち)
--   - 何か1つでも不正・失敗なら例外を投げ、全体をロールバックする
-- 旧 replace_practice_logs は変えずに残す (配布済みの古いアプリ・scanner の経路のため)。追加のみ。
-- =============================================================================
CREATE OR REPLACE FUNCTION public.save_team_practice_logs(
  p_practice_id uuid,
  p_logs jsonb,
  p_delete_log_ids uuid[] DEFAULT '{}'
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_caller uuid := auth.uid();
  v_team_id uuid;
  v_found boolean;
  v_log jsonb;
  v_time jsonb;
  v_tag_id uuid;
  v_log_id uuid;
  v_user_id uuid;
  v_existing_practice uuid;
  v_existing_user uuid;
  v_swim_category public.swim_category_enum;
  v_log_ids uuid[] := ARRAY[]::uuid[];
  v_seen uuid[] := ARRAY[]::uuid[];
  v_delete_ids uuid[] := COALESCE(p_delete_log_ids, ARRAY[]::uuid[]);
  v_time_value numeric;
  v_allowed integer;
BEGIN
  -- ===========================================================================
  -- 認可 (SECURITY DEFINER のため RLS は効かない。書く前に全部確かめる)
  -- ===========================================================================
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT p.team_id, true INTO v_team_id, v_found
    FROM public.practices p WHERE p.id = p_practice_id;
  IF v_found IS NOT TRUE THEN
    RAISE EXCEPTION 'practice not found or not authorized' USING ERRCODE = '42501';
  END IF;

  -- 個人練習は対象外。チーム練習は、そのチームの現役の管理者だけ
  IF v_team_id IS NULL OR public.is_team_admin(v_team_id, v_caller) IS NOT TRUE THEN
    RAISE EXCEPTION 'not authorized to modify this practice' USING ERRCODE = '42501';
  END IF;

  IF p_logs IS NULL OR jsonb_typeof(p_logs) <> 'array' THEN
    RAISE EXCEPTION 'p_logs must be a JSON array' USING ERRCODE = '22023';
  END IF;

  -- ===========================================================================
  -- 事前検証 (1件でも不正なら何も書かずに拒否する)
  -- ===========================================================================
  FOR v_log IN SELECT * FROM jsonb_array_elements(p_logs)
  LOOP
    IF jsonb_typeof(v_log->'id') IS DISTINCT FROM 'string' THEN
      RAISE EXCEPTION 'log id is required' USING ERRCODE = '22023';
    END IF;
    v_log_id := (v_log->>'id')::uuid;

    IF jsonb_typeof(v_log->'user_id') IS DISTINCT FROM 'string' THEN
      RAISE EXCEPTION 'user_id is required' USING ERRCODE = '22023';
    END IF;
    v_user_id := (v_log->>'user_id')::uuid;

    IF v_log_id = ANY (v_seen) THEN
      RAISE EXCEPTION 'duplicate log id in p_logs' USING ERRCODE = '22023';
    END IF;
    v_seen := array_append(v_seen, v_log_id);

    IF v_log_id = ANY (v_delete_ids) THEN
      RAISE EXCEPTION 'a log id cannot be both saved and deleted' USING ERRCODE = '22023';
    END IF;

    -- 持ち主は、そのチームの現役メンバー (保護者を除く)
    IF NOT EXISTS (
      SELECT 1 FROM public.team_memberships tm
       WHERE tm.team_id = v_team_id AND tm.user_id = v_user_id
         AND tm.is_active = true AND tm.role <> 'guardian'
    ) OR public.is_guardian_user(v_user_id) THEN
      RAISE EXCEPTION 'not authorized: user_id is not an active member of the team' USING ERRCODE = '42501';
    END IF;

    -- 既存ログなら、この練習のログで持ち主が同じこと (別の練習・持ち主の付け替えは不可)
    SELECT pl.practice_id, pl.user_id INTO v_existing_practice, v_existing_user
      FROM public.practice_logs pl WHERE pl.id = v_log_id;
    IF FOUND AND (v_existing_practice <> p_practice_id OR v_existing_user <> v_user_id) THEN
      RAISE EXCEPTION 'not authorized: log belongs to another practice or user' USING ERRCODE = '42501';
    END IF;

    -- タグ: 呼び出し元 / ログの持ち主 / チームのメンバー (元を含む) / 同じチームの練習で使われているタグだけ
    IF jsonb_typeof(v_log->'tag_ids') = 'array' THEN
      FOR v_tag_id IN SELECT value::uuid FROM jsonb_array_elements_text(v_log->'tag_ids')
      LOOP
        IF NOT EXISTS (
          SELECT 1
            FROM public.practice_tags t
           WHERE t.id = v_tag_id
             AND (
               t.user_id = v_caller
               OR t.user_id = v_user_id
               OR EXISTS (
                 SELECT 1 FROM public.team_memberships tm
                  WHERE tm.team_id = v_team_id AND tm.user_id = t.user_id
               )
               OR EXISTS (
                 SELECT 1
                   FROM public.practice_log_tags plt
                   JOIN public.practice_logs pl ON pl.id = plt.practice_log_id
                   JOIN public.practices p2 ON p2.id = pl.practice_id
                  WHERE plt.practice_tag_id = t.id AND p2.team_id = v_team_id
               )
             )
        ) THEN
          RAISE EXCEPTION 'not authorized: tag is not allowed for this log' USING ERRCODE = '42501';
        END IF;
      END LOOP;
    END IF;
  END LOOP;

  -- 削除: この練習のログで、持ち主が現役メンバー (保護者を除く) のものだけ。既に無い id は無視する
  IF EXISTS (
    SELECT 1
      FROM public.practice_logs pl
     WHERE pl.id = ANY (v_delete_ids)
       AND (
         pl.practice_id <> p_practice_id
         OR NOT EXISTS (
           SELECT 1 FROM public.team_memberships tm
            WHERE tm.team_id = v_team_id AND tm.user_id = pl.user_id
              AND tm.is_active = true AND tm.role <> 'guardian'
         )
         OR public.is_guardian_user(pl.user_id)
       )
  ) THEN
    RAISE EXCEPTION 'not authorized: log cannot be deleted' USING ERRCODE = '42501';
  END IF;

  -- ===========================================================================
  -- 書き込み
  -- ===========================================================================
  DELETE FROM public.practice_logs
   WHERE id = ANY (v_delete_ids) AND practice_id = p_practice_id;

  FOR v_log IN SELECT * FROM jsonb_array_elements(p_logs)
  LOOP
    v_log_id := (v_log->>'id')::uuid;
    v_user_id := (v_log->>'user_id')::uuid;

    IF jsonb_typeof(v_log->'style') IS DISTINCT FROM 'string' THEN
      RAISE EXCEPTION 'style is required' USING ERRCODE = '22023';
    END IF;
    v_swim_category := COALESCE(NULLIF(v_log->>'swim_category', ''), 'Swim')::public.swim_category_enum;

    IF EXISTS (SELECT 1 FROM public.practice_logs pl WHERE pl.id = v_log_id) THEN
      UPDATE public.practice_logs SET
        style = v_log->>'style',
        swim_category = v_swim_category,
        rep_count = (v_log->>'rep_count')::integer,
        set_count = (v_log->>'set_count')::integer,
        distance = (v_log->>'distance')::integer,
        circle = CASE WHEN jsonb_typeof(v_log->'circle') IN ('number', 'string') THEN (v_log->>'circle')::numeric ELSE NULL END,
        note = NULLIF(v_log->>'note', '')
       WHERE id = v_log_id;
      -- 入れ直す前に、このログが正当に持てていた件数 (免除と、今のタイム件数の大きい方) を控える。
      -- 免除の行が無いまま 19 件以上あるログ (auth.uid() が無い経路で入ったもの) も、Free の管理者が直せるように
      -- 旧 replace_practice_logs と同じく免除として引き継ぐ
      SELECT GREATEST(
               COALESCE((SELECT e.allowed_count FROM public.practice_log_time_limit_exemptions e WHERE e.practice_log_id = v_log_id), 0),
               (SELECT count(*) FROM public.practice_times pt WHERE pt.practice_log_id = v_log_id AND pt.time > 0)
             )::integer
        INTO v_allowed;
      IF v_allowed > 18 THEN
        INSERT INTO public.practice_log_time_limit_exemptions (practice_log_id, allowed_count)
        VALUES (v_log_id, v_allowed)
        ON CONFLICT (practice_log_id) DO UPDATE
          SET allowed_count = GREATEST(practice_log_time_limit_exemptions.allowed_count, EXCLUDED.allowed_count),
              updated_at = now();
      END IF;
      -- タイムとタグは、そのログの分だけ入れ直す (ログ行は残すので免除も残る)
      DELETE FROM public.practice_times WHERE practice_log_id = v_log_id;
      DELETE FROM public.practice_log_tags WHERE practice_log_id = v_log_id;
    ELSE
      INSERT INTO public.practice_logs (id, practice_id, user_id, style, swim_category, rep_count, set_count, distance, circle, note)
      VALUES (
        v_log_id, p_practice_id, v_user_id, v_log->>'style', v_swim_category,
        (v_log->>'rep_count')::integer,
        (v_log->>'set_count')::integer,
        (v_log->>'distance')::integer,
        CASE WHEN jsonb_typeof(v_log->'circle') IN ('number', 'string') THEN (v_log->>'circle')::numeric ELSE NULL END,
        NULLIF(v_log->>'note', '')
      );
    END IF;

    IF jsonb_typeof(v_log->'practice_times') = 'array' THEN
      FOR v_time IN SELECT * FROM jsonb_array_elements(v_log->'practice_times')
      LOOP
        v_time_value := (v_time->>'time')::numeric;
        -- 空欄 (0 以下) は保存しない (差分計算も同じ扱い)
        IF v_time_value IS NOT NULL AND v_time_value > 0 THEN
          INSERT INTO public.practice_times (practice_log_id, user_id, set_number, rep_number, time)
          VALUES (v_log_id, v_user_id, (v_time->>'set_number')::integer, (v_time->>'rep_number')::integer, v_time_value);
        END IF;
      END LOOP;
    END IF;

    IF jsonb_typeof(v_log->'tag_ids') = 'array' THEN
      INSERT INTO public.practice_log_tags (practice_log_id, practice_tag_id)
      SELECT DISTINCT v_log_id, value::uuid FROM jsonb_array_elements_text(v_log->'tag_ids');
    END IF;

    v_log_ids := array_append(v_log_ids, v_log_id);
  END LOOP;

  RETURN jsonb_build_object('success', true, 'log_ids', to_jsonb(v_log_ids));
END;
$function$;

COMMENT ON FUNCTION public.save_team_practice_logs(uuid, jsonb, uuid[]) IS
  'チーム練習ログの代理入力の差分保存。送ったログだけを書き (id 指定の UPDATE・新規 INSERT)、p_delete_log_ids のログだけを消す。管理者のみ。失敗は例外で全体ロールバック';

REVOKE ALL ON FUNCTION public.save_team_practice_logs(uuid, jsonb, uuid[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.save_team_practice_logs(uuid, jsonb, uuid[]) FROM anon;
GRANT EXECUTE ON FUNCTION public.save_team_practice_logs(uuid, jsonb, uuid[]) TO authenticated, service_role;
