-- =============================================================================
-- MCP サーバ (docs/specs/mcp-server.md 5章): ツール呼び出しログとレート制限
-- =============================================================================
-- Worker に service_role は置かない (A15) ので、どちらも利用者本人の権限 (authenticated) で書く。
--
-- mcp_tool_calls: 本文 (タイム・メモ・入力・出力) は保存しない。90日より古い行は pg_cron で消す。
-- mcp_rate_limits: カウンタ。本人には直接触らせず、reserve_mcp_tool_call() (SECURITY DEFINER) だけが書く。
-- どちらにも保護者アカウントのトリガを付ける (保護者は MCP を使えない。Contract 11章 裁定1)。
-- =============================================================================

-- -----------------------------------------------------------------------------
-- mcp_tool_calls
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "public"."mcp_tool_calls" (
  "id"          uuid PRIMARY KEY DEFAULT "gen_random_uuid"(),
  "user_id"     uuid NOT NULL DEFAULT "auth"."uid"() REFERENCES "public"."users"("id") ON DELETE CASCADE,
  "tool"        text NOT NULL CHECK (char_length("tool") <= 64),
  "client_name" text CHECK (char_length("client_name") <= 100),
  "status"      text NOT NULL CHECK ("status" IN ('ok', 'error')),
  "error_code"  text CHECK (char_length("error_code") <= 64),
  "duration_ms" integer CHECK ("duration_ms" >= 0),
  "created_at"  timestamp with time zone NOT NULL DEFAULT "now"()
);

ALTER TABLE "public"."mcp_tool_calls" OWNER TO "postgres";
COMMENT ON TABLE "public"."mcp_tool_calls" IS 'MCP サーバのツール呼び出しログ (本文は保存しない。90日で消す)';

CREATE INDEX IF NOT EXISTS "mcp_tool_calls_user_id_created_at_idx"
  ON "public"."mcp_tool_calls" ("user_id", "created_at");
CREATE INDEX IF NOT EXISTS "mcp_tool_calls_created_at_idx"
  ON "public"."mcp_tool_calls" ("created_at");

ALTER TABLE "public"."mcp_tool_calls" ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "MCP tool calls select policy" ON "public"."mcp_tool_calls";
CREATE POLICY "MCP tool calls select policy" ON "public"."mcp_tool_calls"
FOR SELECT TO "authenticated" USING ("user_id" = (SELECT "auth"."uid"()));

DROP POLICY IF EXISTS "MCP tool calls insert policy" ON "public"."mcp_tool_calls";
CREATE POLICY "MCP tool calls insert policy" ON "public"."mcp_tool_calls"
FOR INSERT TO "authenticated" WITH CHECK ("user_id" = (SELECT "auth"."uid"()));

REVOKE ALL ON TABLE "public"."mcp_tool_calls" FROM PUBLIC;
REVOKE ALL ON TABLE "public"."mcp_tool_calls" FROM "anon";
REVOKE ALL ON TABLE "public"."mcp_tool_calls" FROM "authenticated";
GRANT SELECT ON TABLE "public"."mcp_tool_calls" TO "authenticated";
GRANT INSERT ON TABLE "public"."mcp_tool_calls" TO "authenticated";
GRANT ALL ON TABLE "public"."mcp_tool_calls" TO "service_role";

DROP TRIGGER IF EXISTS "guardian_read_only_guard" ON "public"."mcp_tool_calls";
CREATE TRIGGER "guardian_read_only_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "public"."mcp_tool_calls"
  FOR EACH STATEMENT EXECUTE FUNCTION "public"."guardian_read_only_guard"();

-- 90日より古い行を毎日 18:30 UTC (日本時間 3:30) に消す。
-- cron の DELETE は auth.uid() が NULL で is_guardian_account() が false なので保護者トリガで止まらない。
-- pg_cron が無い環境では NOTICE だけで完走する。
DO $migration$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.schedule(
      'cleanup-mcp-tool-calls',
      '30 18 * * *',
      $job$DELETE FROM public.mcp_tool_calls WHERE created_at < now() - interval '90 days'$job$
    );
  ELSE
    RAISE NOTICE 'pg_cron is not installed: skipping cleanup-mcp-tool-calls registration';
  END IF;
END $migration$;

-- -----------------------------------------------------------------------------
-- mcp_rate_limits
--   (user_id, window_type) に1行。窓が変わったら同じ行を1から数え直す。
--   窓の始まり: 分 = date_trunc('minute', now())、日 = 日本時間の暦日の 0:00
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "public"."mcp_rate_limits" (
  "user_id"      uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE CASCADE,
  "window_type"  text NOT NULL CHECK ("window_type" IN ('minute', 'day')),
  "window_start" timestamp with time zone NOT NULL,
  "count"        integer NOT NULL DEFAULT 0,
  PRIMARY KEY ("user_id", "window_type")
);

ALTER TABLE "public"."mcp_rate_limits" OWNER TO "postgres";
COMMENT ON TABLE "public"."mcp_rate_limits" IS 'MCP サーバのレート制限のカウンタ。reserve_mcp_tool_call() だけが書く (ポリシー無し・本人に GRANT 無し)';

ALTER TABLE "public"."mcp_rate_limits" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE "public"."mcp_rate_limits" FROM PUBLIC;
REVOKE ALL ON TABLE "public"."mcp_rate_limits" FROM "anon";
REVOKE ALL ON TABLE "public"."mcp_rate_limits" FROM "authenticated";
GRANT ALL ON TABLE "public"."mcp_rate_limits" TO "service_role";

DROP TRIGGER IF EXISTS "guardian_read_only_guard" ON "public"."mcp_rate_limits";
CREATE TRIGGER "guardian_read_only_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "public"."mcp_rate_limits"
  FOR EACH STATEMENT EXECUTE FUNCTION "public"."guardian_read_only_guard"();

-- -----------------------------------------------------------------------------
-- reserve_mcp_tool_call(): 1分 30回・1日 500回
--   20260803000001_atomic_usage_reservation_rpc.sql と同じ、INSERT ... ON CONFLICT DO UPDATE ... WHERE の1文。
--   対象は auth.uid() だけ (他人の枠は消費させない)。上限は関数内定数で、呼び出し側から渡させない。
--   1分の上限で拒否した呼び出しは日の枠を消費しない。日の上限で拒否したときは、先に数えた分の枠を戻す。
--   窓の始まりは GREATEST で単調にする (呼び出し元のずれで過去の窓に巻き戻って、数え直しにならないように)。
--   初回の INSERT 経路では WHERE が評価されないが、上限は 1 以上の定数なので初回は必ず通ってよい。
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION "public"."reserve_mcp_tool_call"()
RETURNS TABLE("allowed" boolean, "limited_by" text)
LANGUAGE "plpgsql"
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_minute_limit CONSTANT integer := 30;
  v_day_limit CONSTANT integer := 500;
  v_uid uuid := auth.uid();
  v_minute_start timestamptz := date_trunc('minute', now());
  v_day_start timestamptz := date_trunc('day', now() AT TIME ZONE 'Asia/Tokyo') AT TIME ZONE 'Asia/Tokyo';
  v_count integer;
BEGIN
  IF v_uid IS NULL THEN
    RETURN QUERY SELECT false, NULL::text;
    RETURN;
  END IF;

  INSERT INTO public.mcp_rate_limits AS r (user_id, window_type, window_start, count)
  VALUES (v_uid, 'minute', v_minute_start, 1)
  ON CONFLICT (user_id, window_type)
  DO UPDATE SET
    count = CASE WHEN r.window_start < EXCLUDED.window_start THEN 1 ELSE r.count + 1 END,
    window_start = GREATEST(r.window_start, EXCLUDED.window_start)
  WHERE r.window_start < EXCLUDED.window_start OR r.count < v_minute_limit
  RETURNING r.count INTO v_count;

  IF v_count IS NULL THEN
    RETURN QUERY SELECT false, 'minute'::text;
    RETURN;
  END IF;

  v_count := NULL;
  INSERT INTO public.mcp_rate_limits AS r (user_id, window_type, window_start, count)
  VALUES (v_uid, 'day', v_day_start, 1)
  ON CONFLICT (user_id, window_type)
  DO UPDATE SET
    count = CASE WHEN r.window_start < EXCLUDED.window_start THEN 1 ELSE r.count + 1 END,
    window_start = GREATEST(r.window_start, EXCLUDED.window_start)
  WHERE r.window_start < EXCLUDED.window_start OR r.count < v_day_limit
  RETURNING r.count INTO v_count;

  IF v_count IS NULL THEN
    UPDATE public.mcp_rate_limits
    SET count = GREATEST(count - 1, 0)
    WHERE user_id = v_uid AND window_type = 'minute' AND window_start = v_minute_start;
    RETURN QUERY SELECT false, 'day'::text;
    RETURN;
  END IF;

  RETURN QUERY SELECT true, NULL::text;
END;
$$;

ALTER FUNCTION "public"."reserve_mcp_tool_call"() OWNER TO "postgres";

COMMENT ON FUNCTION "public"."reserve_mcp_tool_call"() IS
  'MCP のツール呼び出しの枠 (1分 30回・1日 500回、日は日本時間の暦日) を原子的に予約する。対象は auth.uid()。拒否したときは limited_by に minute か day を返す。';

REVOKE ALL ON FUNCTION "public"."reserve_mcp_tool_call"() FROM PUBLIC;
REVOKE ALL ON FUNCTION "public"."reserve_mcp_tool_call"() FROM "anon";
GRANT EXECUTE ON FUNCTION "public"."reserve_mcp_tool_call"() TO "authenticated", "service_role";
