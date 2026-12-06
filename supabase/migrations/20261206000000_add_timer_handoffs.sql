-- =============================================================================
-- SwimHub Timer → SwimHub 計測結果の受け渡し: timer_handoffs
-- =============================================================================
-- 仕様: docs/specs/timer-handoff.md (§1.1 受け渡しデータ / §1.3 状態 RPC / §2 W1)
--
-- 概要:
--   SwimHub Timer が計測結果 (タイム・スプリット・メモ・動画のパス) を 1 行で本体に渡す。
--   本体は状態 RPC で行の状態を確かめ、記録を保存したあと consume API で使用済みにする。
--   期限 (24 時間) を過ぎた行は Edge Function cleanup-timer-handoffs が消す。
--
-- 権限:
--   - SELECT / INSERT: 本人だけ。anon は何もできない。DELETE は authenticated に付けない (cron が消す)
--   - UPDATE: 自分の未使用・期限内の行に対し consumed_at / consumed_record_id だけ。
--     consumed_record_id は自分の記録だけ (records の SELECT は同じチームの他人の記録も見えるので user_id で絞る)
--   - 保護者アカウントは書き込めない (guardian_read_only_guard)
--   - expires_at / created_at はクライアントが指定できない (列 GRANT に無く、既定値が入る)
--
-- 冪等性: IF NOT EXISTS / CREATE OR REPLACE / DROP ... IF EXISTS。
-- =============================================================================

CREATE TABLE IF NOT EXISTS "public"."timer_handoffs" (
  "id"                   "uuid" NOT NULL,
  "user_id"              "uuid" DEFAULT "auth"."uid"() NOT NULL,
  "race_distance"        numeric(10,1),
  "finish_time"          numeric(10,2) NOT NULL,
  "splits"               "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
  "finish_memo"          "text",
  "video_path"           "text",
  "video_thumbnail_path" "text",
  "created_at"           timestamp with time zone DEFAULT "now"() NOT NULL,
  "expires_at"           timestamp with time zone DEFAULT ("now"() + interval '24 hours') NOT NULL,
  "consumed_at"          timestamp with time zone,
  "consumed_record_id"   "uuid",
  CONSTRAINT "timer_handoffs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "timer_handoffs_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE CASCADE,
  CONSTRAINT "timer_handoffs_consumed_record_id_fkey"
    FOREIGN KEY ("consumed_record_id") REFERENCES "public"."records"("id") ON DELETE SET NULL,
  CONSTRAINT "timer_handoffs_race_distance_check"
    CHECK ("race_distance" IS NULL OR "race_distance" > 0),
  CONSTRAINT "timer_handoffs_finish_time_check"
    CHECK ("finish_time" > 0 AND "finish_time" < 36000),
  CONSTRAINT "timer_handoffs_splits_check"
    CHECK (CASE WHEN "jsonb_typeof"("splits") = 'array' THEN "jsonb_array_length"("splits") <= 100 ELSE false END),
  CONSTRAINT "timer_handoffs_finish_memo_check"
    CHECK ("finish_memo" IS NULL OR "char_length"("finish_memo") <= 500),
  -- 一時動画・サムネイルは、その行の user_id と id から決まるパスに固定する
  CONSTRAINT "timer_handoffs_video_path_check"
    CHECK ("video_path" IS NULL
      OR "video_path" = 'videos/' || "user_id"::"text" || '/timer-handoff/' || "id"::"text" || '.mp4'),
  CONSTRAINT "timer_handoffs_video_thumbnail_path_check"
    CHECK ("video_thumbnail_path" IS NULL
      OR "video_thumbnail_path" = 'thumbnails/' || "user_id"::"text" || '/timer-handoff/' || "id"::"text" || '.jpg')
);

ALTER TABLE "public"."timer_handoffs" OWNER TO "postgres";

COMMENT ON TABLE "public"."timer_handoffs" IS 'SwimHub Timer から本体への計測結果の受け渡し (24 時間で期限切れ)。仕様は docs/specs/timer-handoff.md';
COMMENT ON COLUMN "public"."timer_handoffs"."id" IS 'Timer が発行する。#53 では本体が発行した requestId';
COMMENT ON COLUMN "public"."timer_handoffs"."splits" IS '[{ "distance": number, "split_time": number, "memo": string }] 累計タイム。ゴールは含まない';
COMMENT ON COLUMN "public"."timer_handoffs"."expires_at" IS '既定は作成から 24 時間後。クライアントは指定できない';
COMMENT ON COLUMN "public"."timer_handoffs"."consumed_record_id" IS '紐づいた記録。記録が消えたら NULL (consumed_at は残る)';

-- 期限切れの行の定期削除用 / consumed_record_id の FK 用
CREATE INDEX IF NOT EXISTS "idx_timer_handoffs_expires_at" ON "public"."timer_handoffs" USING "btree" ("expires_at");
CREATE INDEX IF NOT EXISTS "idx_timer_handoffs_user_id" ON "public"."timer_handoffs" USING "btree" ("user_id");
CREATE INDEX IF NOT EXISTS "idx_timer_handoffs_consumed_record_id"
  ON "public"."timer_handoffs" USING "btree" ("consumed_record_id") WHERE ("consumed_record_id" IS NOT NULL);

-- 保護者アカウントの書き込み禁止 (20261129000000 で付けたものを新テーブルにも付ける)
CREATE OR REPLACE TRIGGER "guardian_read_only_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "public"."timer_handoffs"
  FOR EACH STATEMENT EXECUTE FUNCTION "public"."guardian_read_only_guard"();

-- -----------------------------------------------------------------------------
-- RLS
-- -----------------------------------------------------------------------------
ALTER TABLE "public"."timer_handoffs" ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Timer handoffs select policy" ON "public"."timer_handoffs";
CREATE POLICY "Timer handoffs select policy" ON "public"."timer_handoffs"
FOR SELECT TO "authenticated" USING (
  "user_id" = (SELECT "auth"."uid"())
);

DROP POLICY IF EXISTS "Timer handoffs insert policy" ON "public"."timer_handoffs";
CREATE POLICY "Timer handoffs insert policy" ON "public"."timer_handoffs"
FOR INSERT TO "authenticated" WITH CHECK (
  "user_id" = (SELECT "auth"."uid"())
);

DROP POLICY IF EXISTS "Timer handoffs update policy" ON "public"."timer_handoffs";
CREATE POLICY "Timer handoffs update policy" ON "public"."timer_handoffs"
FOR UPDATE TO "authenticated" USING (
  "user_id" = (SELECT "auth"."uid"())
  AND "consumed_at" IS NULL
  AND "expires_at" > "now"()
) WITH CHECK (
  "user_id" = (SELECT "auth"."uid"())
  AND (
    "consumed_record_id" IS NULL
    OR EXISTS (
      SELECT 1 FROM "public"."records" r
      WHERE r."id" = "consumed_record_id" AND r."user_id" = (SELECT "auth"."uid"())
    )
  )
);

-- -----------------------------------------------------------------------------
-- テーブル権限 (列単位)
-- -----------------------------------------------------------------------------
REVOKE ALL ON TABLE "public"."timer_handoffs" FROM PUBLIC;
REVOKE ALL ON TABLE "public"."timer_handoffs" FROM "anon";
REVOKE ALL ON TABLE "public"."timer_handoffs" FROM "authenticated";
GRANT SELECT ON TABLE "public"."timer_handoffs" TO "authenticated";
GRANT INSERT ("id", "user_id", "race_distance", "finish_time", "splits", "finish_memo", "video_path", "video_thumbnail_path")
  ON TABLE "public"."timer_handoffs" TO "authenticated";
GRANT UPDATE ("consumed_at", "consumed_record_id") ON TABLE "public"."timer_handoffs" TO "authenticated";
GRANT ALL ON TABLE "public"."timer_handoffs" TO "service_role";

-- -----------------------------------------------------------------------------
-- RPC: 受け渡しの状態 (行の中身は返さない)
-- -----------------------------------------------------------------------------
-- RLS では「別アカウントの行」と「存在しない行」を区別できないので、SECURITY DEFINER で状態だけ返す。
-- 優先順位: 行が無い → not_found / 自分の行でない → other_account (期限・使用済みに関係なく) /
--           使用済み → consumed / 期限切れ → expired / それ以外 → ok
CREATE OR REPLACE FUNCTION "public"."get_timer_handoff_status"("p_id" "uuid")
RETURNS "text"
    LANGUAGE "plpgsql"
    STABLE
    SECURITY DEFINER
    SET search_path = public
    AS $$
DECLARE
  v_caller uuid;
  v_user_id uuid;
  v_consumed_at timestamptz;
  v_expires_at timestamptz;
BEGIN
  v_caller := auth.uid();
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'auth_required' USING ERRCODE = 'P0001';
  END IF;

  SELECT h.user_id, h.consumed_at, h.expires_at
    INTO v_user_id, v_consumed_at, v_expires_at
  FROM public.timer_handoffs h
  WHERE h.id = p_id;

  IF NOT FOUND THEN
    RETURN 'not_found';
  END IF;
  IF v_user_id <> v_caller THEN
    RETURN 'other_account';
  END IF;
  IF v_consumed_at IS NOT NULL THEN
    RETURN 'consumed';
  END IF;
  IF v_expires_at <= now() THEN
    RETURN 'expired';
  END IF;
  RETURN 'ok';
END;
$$;

ALTER FUNCTION "public"."get_timer_handoff_status"("uuid") OWNER TO "postgres";

COMMENT ON FUNCTION "public"."get_timer_handoff_status"("uuid") IS '受け渡しの状態を ok / not_found / other_account / expired / consumed のどれかで返す。行の中身は返さない';

REVOKE ALL ON FUNCTION "public"."get_timer_handoff_status"("uuid") FROM PUBLIC;
REVOKE ALL ON FUNCTION "public"."get_timer_handoff_status"("uuid") FROM "anon";
GRANT EXECUTE ON FUNCTION "public"."get_timer_handoff_status"("uuid") TO "authenticated";
