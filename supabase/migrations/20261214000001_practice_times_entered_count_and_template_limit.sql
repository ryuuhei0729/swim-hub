-- =============================================================================
-- Sprint Contract v2 D1・D2 (2026-12-14)
--
-- D1: Free の練習タイム上限 (1 ログ 18 件) は「入力したタイム (time > 0)」だけで数える。
--     配布済みの古い mobile は空欄のマスを time = 0 の行として送るため、空欄を数えると
--     入力 18 件以内でも弾かれていた。
--       - NEW が time <= 0 (空欄) の行は判定しない
--       - 件数は time > 0 の行だけ数える
--       - UPDATE で time を 0 → 正の値にする経路も判定する (抜け道にしない。
--         トリガの対象列に time を足す)
--     既存の time = 0 行の掃除はしない。免除 (Premium の期間に超えて保存したログ) の扱いは変えない。
--
-- D2: 練習ログテンプレートは Premium を含む全員 10 件まで。BEFORE INSERT トリガで、
--     ユーザー単位でロックしてから数える。既に 11 件以上ある人のデータは消さない (増やせないだけ)。
--     エラーは HINT template_limit (共有の planLimitError.ts が画面の上限文言に引き当てる)。
-- =============================================================================

-- ---- D1 ----------------------------------------------------------------------
CREATE OR REPLACE FUNCTION "public"."enforce_free_practice_times_limit"()
RETURNS "trigger"
    LANGUAGE "plpgsql"
    SECURITY DEFINER
    SET search_path = public
    AS $$
DECLARE
  c_limit CONSTANT integer := 18;
  v_caller uuid := auth.uid();
  v_total integer;
BEGIN
  IF v_caller IS NULL THEN
    RETURN NEW;
  END IF;

  -- 空欄 (time <= 0) は入力した件数に数えないので判定しない
  IF NEW."time" IS NULL OR NEW."time" <= 0 THEN
    RETURN NEW;
  END IF;

  -- 入力済みのタイムのまま、同じログに留まる UPDATE は件数が増えない
  IF TG_OP = 'UPDATE'
     AND NEW.practice_log_id IS NOT DISTINCT FROM OLD.practice_log_id
     AND OLD."time" > 0 THEN
    RETURN NEW;
  END IF;

  -- 同じログへの同時の書き込みで上限をすり抜けないよう、親のログ行をロックしてから数える
  PERFORM 1 FROM public.practice_logs pl WHERE pl.id = NEW.practice_log_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;

  -- この行を入れた後の入力済み件数。同じ文で先に入った行も数えに入る
  -- (行単位の BEFORE トリガの中の SQL は、同じ文の処理済みの行を見る)
  SELECT count(*) + 1 INTO v_total
    FROM public.practice_times pt
   WHERE pt.practice_log_id = NEW.practice_log_id
     AND pt."time" > 0
     AND pt.id <> NEW.id;

  IF v_total <= c_limit THEN
    RETURN NEW;
  END IF;

  -- 上限を超える: 入力者が Premium なら通し、免除を記録する (件数は大きい方を残す)
  IF public.is_premium_user(v_caller) THEN
    INSERT INTO public.practice_log_time_limit_exemptions (practice_log_id, allowed_count)
    VALUES (NEW.practice_log_id, v_total)
    ON CONFLICT (practice_log_id) DO UPDATE
      SET allowed_count = GREATEST(practice_log_time_limit_exemptions.allowed_count, EXCLUDED.allowed_count),
          updated_at = now();
    RETURN NEW;
  END IF;

  -- Free の入力者: 以前 Premium の人が入れた件数までの入れ直しだけ通す
  IF EXISTS (
    SELECT 1 FROM public.practice_log_time_limit_exemptions e
     WHERE e.practice_log_id = NEW.practice_log_id
       AND v_total <= e.allowed_count
  ) THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'PREMIUM_REQUIRED: practice_time_limit (free plan allows % times per practice log)', c_limit
    USING ERRCODE = 'check_violation', HINT = 'practice_time_limit';
END;
$$;

-- time の UPDATE (0 → 正の値) も判定する
DROP TRIGGER IF EXISTS "enforce_free_practice_times_limit" ON "public"."practice_times";
CREATE TRIGGER "enforce_free_practice_times_limit"
  BEFORE INSERT OR UPDATE OF "practice_log_id", "time" ON "public"."practice_times"
  FOR EACH ROW EXECUTE FUNCTION "public"."enforce_free_practice_times_limit"();

-- ---- D2 ----------------------------------------------------------------------
CREATE OR REPLACE FUNCTION "public"."enforce_practice_log_templates_limit"()
RETURNS "trigger"
    LANGUAGE "plpgsql"
    SECURITY DEFINER
    SET search_path = public
    AS $$
DECLARE
  c_limit CONSTANT integer := 10;
  v_count integer;
BEGIN
  -- 同じ利用者の同時の作成で上限をすり抜けないよう、ユーザー単位でロックしてから数える
  PERFORM pg_advisory_xact_lock(hashtextextended('practice_log_templates:' || NEW.user_id::text, 0));

  SELECT count(*) INTO v_count
    FROM public.practice_log_templates t
   WHERE t.user_id = NEW.user_id;

  IF v_count >= c_limit THEN
    RAISE EXCEPTION 'TEMPLATE_LIMIT: template_limit (up to % templates per user)', c_limit
      USING ERRCODE = 'check_violation', HINT = 'template_limit';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION "public"."enforce_practice_log_templates_limit"() FROM PUBLIC;
REVOKE ALL ON FUNCTION "public"."enforce_practice_log_templates_limit"() FROM "anon";
REVOKE ALL ON FUNCTION "public"."enforce_practice_log_templates_limit"() FROM "authenticated";

DROP TRIGGER IF EXISTS "enforce_practice_log_templates_limit" ON "public"."practice_log_templates";
CREATE TRIGGER "enforce_practice_log_templates_limit"
  BEFORE INSERT ON "public"."practice_log_templates"
  FOR EACH ROW EXECUTE FUNCTION "public"."enforce_practice_log_templates_limit"();
