-- =============================================================================
-- SwimHub Scanner → SwimHub 解析結果の受け渡し: scanner_handoffs
-- =============================================================================
-- 仕様: docs/specs/scanner-handoff.md (§1.1 / §1.2 / §1.8)
--
-- 概要:
--   SwimHub Scanner (別アプリ) が解析結果 (メニューと選手ごとのタイム) を自分の行として書き、
--   SwimHub 本体が読んで入力済みのフォームを開く。練習ログへの保存は本体だけが行う。
--
-- 権限:
--   - SELECT: 自分の行で、未使用 (consumed_at IS NULL)・未期限切れ (expires_at > now()) のものだけ。
--     「状態 RPC が ok なら読める、ok 以外は読めない」を DB で保証する。
--   - INSERT: 列単位 GRANT で id / menu / swimmers だけ。user_id は auth.uid() の既定値、
--     expires_at / created_at / consumed_* はクライアントに指定させない。
--   - UPDATE / DELETE: ポリシーも権限も作らない。使用済みにするのは RPC consume_scanner_handoff
--     (20261208000001)、期限切れの削除は pg_cron (20261208000002)。
--   - 保護者アカウント: guardian_read_only_guard で INSERT を拒否する。
--   - 暴走防止: 同じユーザーの未期限切れの行が 50 件以上なら INSERT を拒否する (P0001)。
--
-- 期限の境界: 有効 = expires_at > now()。expires_at = now() ちょうどは期限切れ。
--
-- 冪等性: IF NOT EXISTS / CREATE OR REPLACE / DROP ... IF EXISTS。
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 形の検証 (§1.2)。境界の正本は scanner の validateScanResult と scan-timesheet。
-- 本体 shared の parseScannerHandoffPayload・scanner の buildScannerHandoffPayload と同じ値。
-- 値を変えるときは 3 か所を同時に直す。型が合わないときは例外ではなく false を返す。
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION "public"."scanner_handoff_payload_is_valid"("menu" "jsonb", "swimmers" "jsonb")
RETURNS boolean
LANGUAGE "plpgsql"
IMMUTABLE
SET search_path = public
AS $$
DECLARE
  v_rep integer;
  v_set integer;
  v_num numeric;
  v_swimmer jsonb;
  v_time jsonb;
  v_nos integer[] := ARRAY[]::integer[];
BEGIN
  -- menu
  IF menu IS NULL OR jsonb_typeof(menu) <> 'object' THEN RETURN false; END IF;
  IF octet_length(menu::text) > 4096 THEN RETURN false; END IF;

  IF jsonb_typeof(menu -> 'distance') IS DISTINCT FROM 'number' THEN RETURN false; END IF;
  v_num := (menu ->> 'distance')::numeric;
  IF v_num <> trunc(v_num) OR v_num < 1 OR v_num > 4000 THEN RETURN false; END IF;

  IF jsonb_typeof(menu -> 'repCount') IS DISTINCT FROM 'number' THEN RETURN false; END IF;
  v_num := (menu ->> 'repCount')::numeric;
  IF v_num <> trunc(v_num) OR v_num < 1 OR v_num > 50 THEN RETURN false; END IF;
  v_rep := v_num::integer;

  IF jsonb_typeof(menu -> 'setCount') IS DISTINCT FROM 'number' THEN RETURN false; END IF;
  v_num := (menu ->> 'setCount')::numeric;
  IF v_num <> trunc(v_num) OR v_num < 1 OR v_num > 20 THEN RETURN false; END IF;
  v_set := v_num::integer;

  -- circle: 無い / null / 0 < x <= 3600
  IF menu ? 'circle' AND jsonb_typeof(menu -> 'circle') <> 'null' THEN
    IF jsonb_typeof(menu -> 'circle') <> 'number' THEN RETURN false; END IF;
    v_num := (menu ->> 'circle')::numeric;
    IF v_num <= 0 OR v_num > 3600 THEN RETURN false; END IF;
  END IF;

  -- description: 無い / null / 500 文字以下の文字列
  IF menu ? 'description' AND jsonb_typeof(menu -> 'description') <> 'null' THEN
    IF jsonb_typeof(menu -> 'description') <> 'string' THEN RETURN false; END IF;
    IF char_length(menu ->> 'description') > 500 THEN RETURN false; END IF;
  END IF;

  -- swimmers
  IF swimmers IS NULL OR jsonb_typeof(swimmers) <> 'array' THEN RETURN false; END IF;
  IF jsonb_array_length(swimmers) > 200 THEN RETURN false; END IF;
  IF octet_length(swimmers::text) > 262144 THEN RETURN false; END IF;

  FOR v_swimmer IN SELECT value FROM jsonb_array_elements(swimmers) LOOP
    IF jsonb_typeof(v_swimmer) <> 'object' THEN RETURN false; END IF;

    IF jsonb_typeof(v_swimmer -> 'no') IS DISTINCT FROM 'number' THEN RETURN false; END IF;
    v_num := (v_swimmer ->> 'no')::numeric;
    IF v_num <> trunc(v_num) OR v_num < 1 OR v_num > 1000 THEN RETURN false; END IF;
    IF v_num::integer = ANY (v_nos) THEN RETURN false; END IF;
    v_nos := v_nos || v_num::integer;

    IF jsonb_typeof(v_swimmer -> 'name') IS DISTINCT FROM 'string' THEN RETURN false; END IF;
    IF char_length(v_swimmer ->> 'name') > 100 THEN RETURN false; END IF;

    IF jsonb_typeof(v_swimmer -> 'style') IS DISTINCT FROM 'string' THEN RETURN false; END IF;
    IF (v_swimmer ->> 'style') NOT IN ('Fr', 'Br', 'Ba', 'Fly', 'IM') THEN RETURN false; END IF;

    IF jsonb_typeof(v_swimmer -> 'times') IS DISTINCT FROM 'array' THEN RETURN false; END IF;
    IF jsonb_array_length(v_swimmer -> 'times') > v_rep * v_set THEN RETURN false; END IF;
    FOR v_time IN SELECT value FROM jsonb_array_elements(v_swimmer -> 'times') LOOP
      IF jsonb_typeof(v_time) = 'null' THEN CONTINUE; END IF;
      IF jsonb_typeof(v_time) <> 'number' THEN RETURN false; END IF;
      v_num := (v_time #>> '{}')::numeric;
      IF v_num <= 0 OR v_num >= 36000 THEN RETURN false; END IF;
    END LOOP;
  END LOOP;

  RETURN true;
END;
$$;

ALTER FUNCTION "public"."scanner_handoff_payload_is_valid"("jsonb", "jsonb") OWNER TO "postgres";
COMMENT ON FUNCTION "public"."scanner_handoff_payload_is_valid"("jsonb", "jsonb") IS 'scanner_handoffs の menu / swimmers の形の検証 (CHECK から呼ぶ)。境界は scanner の validateScanResult・scan-timesheet と同じ';

REVOKE ALL ON FUNCTION "public"."scanner_handoff_payload_is_valid"("jsonb", "jsonb") FROM PUBLIC;
REVOKE ALL ON FUNCTION "public"."scanner_handoff_payload_is_valid"("jsonb", "jsonb") FROM "anon";
GRANT EXECUTE ON FUNCTION "public"."scanner_handoff_payload_is_valid"("jsonb", "jsonb") TO "authenticated", "service_role";

-- -----------------------------------------------------------------------------
-- テーブル
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "public"."scanner_handoffs" (
  "id"                   uuid PRIMARY KEY,
  "user_id"              uuid NOT NULL DEFAULT "auth"."uid"() REFERENCES "public"."users"("id") ON DELETE CASCADE,
  "menu"                 jsonb NOT NULL,
  "swimmers"             jsonb NOT NULL,
  "created_at"           timestamp with time zone NOT NULL DEFAULT "now"(),
  "expires_at"           timestamp with time zone NOT NULL DEFAULT ("now"() + interval '24 hours'),
  "consumed_at"          timestamp with time zone,
  "consumed_practice_id" uuid REFERENCES "public"."practices"("id") ON DELETE SET NULL,
  CONSTRAINT "scanner_handoffs_payload_valid"
    CHECK ("public"."scanner_handoff_payload_is_valid"("menu", "swimmers"))
);

ALTER TABLE "public"."scanner_handoffs" OWNER TO "postgres";
COMMENT ON TABLE "public"."scanner_handoffs" IS 'SwimHub Scanner から SwimHub 本体への解析結果の受け渡し (24 時間で期限切れ。保存は本体だけが行う)';

CREATE INDEX IF NOT EXISTS "scanner_handoffs_user_id_expires_at_idx"
  ON "public"."scanner_handoffs" ("user_id", "expires_at");
CREATE INDEX IF NOT EXISTS "scanner_handoffs_expires_at_idx"
  ON "public"."scanner_handoffs" ("expires_at");
-- consumed_practice_id の外部キー (ON DELETE SET NULL) の走査用
CREATE INDEX IF NOT EXISTS "scanner_handoffs_consumed_practice_id_idx"
  ON "public"."scanner_handoffs" ("consumed_practice_id") WHERE "consumed_practice_id" IS NOT NULL;

-- -----------------------------------------------------------------------------
-- RLS (UPDATE / DELETE のポリシーは作らない)
-- -----------------------------------------------------------------------------
ALTER TABLE "public"."scanner_handoffs" ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Scanner handoffs select policy" ON "public"."scanner_handoffs";
CREATE POLICY "Scanner handoffs select policy" ON "public"."scanner_handoffs"
FOR SELECT TO "authenticated" USING (
  "user_id" = (SELECT "auth"."uid"())
  AND "consumed_at" IS NULL
  AND "expires_at" > "now"()
);

DROP POLICY IF EXISTS "Scanner handoffs insert policy" ON "public"."scanner_handoffs";
CREATE POLICY "Scanner handoffs insert policy" ON "public"."scanner_handoffs"
FOR INSERT TO "authenticated" WITH CHECK (
  "user_id" = (SELECT "auth"."uid"())
);

-- -----------------------------------------------------------------------------
-- テーブル権限 (列単位)
-- -----------------------------------------------------------------------------
REVOKE ALL ON TABLE "public"."scanner_handoffs" FROM PUBLIC;
REVOKE ALL ON TABLE "public"."scanner_handoffs" FROM "anon";
REVOKE ALL ON TABLE "public"."scanner_handoffs" FROM "authenticated";
GRANT SELECT ON TABLE "public"."scanner_handoffs" TO "authenticated";
GRANT INSERT ("id", "menu", "swimmers") ON TABLE "public"."scanner_handoffs" TO "authenticated";
GRANT ALL ON TABLE "public"."scanner_handoffs" TO "service_role";

-- -----------------------------------------------------------------------------
-- 保護者アカウントは書き込めない (新しいテーブルには自動では付かない)
-- -----------------------------------------------------------------------------
DROP TRIGGER IF EXISTS "guardian_read_only_guard" ON "public"."scanner_handoffs";
CREATE TRIGGER "guardian_read_only_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "public"."scanner_handoffs"
  FOR EACH STATEMENT EXECUTE FUNCTION "public"."guardian_read_only_guard"();

-- -----------------------------------------------------------------------------
-- 暴走防止: 未期限切れの行が 1 ユーザー 50 件以上なら INSERT を拒否する
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION "public"."scanner_handoffs_enforce_limit"() RETURNS "trigger"
LANGUAGE "plpgsql"
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF (
    SELECT count(*) FROM public.scanner_handoffs h
    WHERE h.user_id = NEW.user_id AND h.expires_at > now()
  ) >= 50 THEN
    RAISE EXCEPTION 'too many pending scanner handoffs'
      USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;

ALTER FUNCTION "public"."scanner_handoffs_enforce_limit"() OWNER TO "postgres";
REVOKE ALL ON FUNCTION "public"."scanner_handoffs_enforce_limit"() FROM PUBLIC;
REVOKE ALL ON FUNCTION "public"."scanner_handoffs_enforce_limit"() FROM "anon";
REVOKE ALL ON FUNCTION "public"."scanner_handoffs_enforce_limit"() FROM "authenticated";

DROP TRIGGER IF EXISTS "scanner_handoffs_enforce_limit" ON "public"."scanner_handoffs";
CREATE TRIGGER "scanner_handoffs_enforce_limit"
  BEFORE INSERT ON "public"."scanner_handoffs"
  FOR EACH ROW EXECUTE FUNCTION "public"."scanner_handoffs_enforce_limit"();
