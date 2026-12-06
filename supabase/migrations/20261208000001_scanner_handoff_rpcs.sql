-- =============================================================================
-- scanner_handoffs の RPC: 状態の取得と使用済みにする (consume)
-- =============================================================================
-- 仕様: docs/specs/scanner-handoff.md (§1.4 / §1.5)
--
-- どちらも SECURITY DEFINER。テーブルの UPDATE 権限を authenticated に与えずに済ませる。
-- 期限の境界: 有効 = expires_at > now() (expires_at = now() ちょうどは expired)。
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 状態: 'ok' | 'not_found' | 'other_account' | 'expired' | 'consumed' (行の中身は返さない)
-- 優先順位: not_found → other_account → consumed → expired → ok
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION "public"."get_scanner_handoff_status"("p_id" uuid) RETURNS text
LANGUAGE "plpgsql"
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.scanner_handoffs%ROWTYPE;
BEGIN
  SELECT * INTO v_row FROM public.scanner_handoffs WHERE id = p_id;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;
  IF v_row.user_id IS DISTINCT FROM auth.uid() THEN RETURN 'other_account'; END IF;
  IF v_row.consumed_at IS NOT NULL THEN RETURN 'consumed'; END IF;
  IF v_row.expires_at <= now() THEN RETURN 'expired'; END IF;
  RETURN 'ok';
END;
$$;

ALTER FUNCTION "public"."get_scanner_handoff_status"(uuid) OWNER TO "postgres";
COMMENT ON FUNCTION "public"."get_scanner_handoff_status"(uuid) IS 'scanner_handoffs の状態 (ok / not_found / other_account / expired / consumed) だけを返す';

REVOKE ALL ON FUNCTION "public"."get_scanner_handoff_status"(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION "public"."get_scanner_handoff_status"(uuid) FROM "anon";
GRANT EXECUTE ON FUNCTION "public"."get_scanner_handoff_status"(uuid) TO "authenticated", "service_role";

-- -----------------------------------------------------------------------------
-- consume: 'ok' | 'already' | 'not_found' | 'other_account' | 'expired' | 'consumed' | 'forbidden'
--   - 同じ p_practice_id で使用済み → 'already' (冪等)、別の練習で使用済み → 'consumed'
--   - 認可 (claim の前): p_practice_id が (a) 自分の個人練習、または (b) 自分が管理者のチームの練習
--   - p_practice_log_id (個人): 自分のログで、p_practice_id の練習のものでなければ 'forbidden'
--   - claim は UPDATE の更新行数で判定する (読んでから書かない)
-- チームでは保存の証明ができない (replace_practice_logs が ID を採番する)。claim は「保存済みの申告」。
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION "public"."consume_scanner_handoff"(
  "p_id" uuid,
  "p_practice_id" uuid,
  "p_practice_log_id" uuid DEFAULT NULL
) RETURNS text
LANGUAGE "plpgsql"
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_row public.scanner_handoffs%ROWTYPE;
  v_practice_team_id uuid;
  v_practice_owner uuid;
  v_found boolean;
  v_authorized boolean;
  v_updated integer;
BEGIN
  IF v_uid IS NULL THEN RETURN 'forbidden'; END IF;

  SELECT * INTO v_row FROM public.scanner_handoffs WHERE id = p_id;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;
  IF v_row.user_id <> v_uid THEN RETURN 'other_account'; END IF;
  IF v_row.consumed_at IS NOT NULL THEN
    RETURN CASE WHEN v_row.consumed_practice_id IS NOT DISTINCT FROM p_practice_id
                 AND p_practice_id IS NOT NULL THEN 'already' ELSE 'consumed' END;
  END IF;
  IF v_row.expires_at <= now() THEN RETURN 'expired'; END IF;

  -- 認可
  SELECT p.team_id, p.user_id, true INTO v_practice_team_id, v_practice_owner, v_found
  FROM public.practices p WHERE p.id = p_practice_id;
  IF v_found IS NOT TRUE THEN RETURN 'forbidden'; END IF;

  IF v_practice_team_id IS NULL THEN
    v_authorized := (v_practice_owner = v_uid);
  ELSE
    v_authorized := public.is_team_admin(v_practice_team_id, v_uid) IS TRUE;
  END IF;
  IF NOT v_authorized THEN RETURN 'forbidden'; END IF;

  IF p_practice_log_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.practice_logs pl
    WHERE pl.id = p_practice_log_id AND pl.user_id = v_uid AND pl.practice_id = p_practice_id
  ) THEN
    RETURN 'forbidden';
  END IF;

  -- claim
  UPDATE public.scanner_handoffs
  SET consumed_at = now(), consumed_practice_id = p_practice_id
  WHERE id = p_id AND user_id = v_uid AND consumed_at IS NULL AND expires_at > now();
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated = 1 THEN RETURN 'ok'; END IF;

  -- 読んでから claim までの間に他の呼び出しが先に使った / 期限が来た
  SELECT * INTO v_row FROM public.scanner_handoffs WHERE id = p_id;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;
  IF v_row.consumed_at IS NOT NULL THEN
    RETURN CASE WHEN v_row.consumed_practice_id IS NOT DISTINCT FROM p_practice_id THEN 'already' ELSE 'consumed' END;
  END IF;
  RETURN 'expired';
END;
$$;

ALTER FUNCTION "public"."consume_scanner_handoff"(uuid, uuid, uuid) OWNER TO "postgres";
COMMENT ON FUNCTION "public"."consume_scanner_handoff"(uuid, uuid, uuid) IS 'scanner_handoffs を使用済みにする (練習ログの保存後に本体が呼ぶ)';

REVOKE ALL ON FUNCTION "public"."consume_scanner_handoff"(uuid, uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION "public"."consume_scanner_handoff"(uuid, uuid, uuid) FROM "anon";
GRANT EXECUTE ON FUNCTION "public"."consume_scanner_handoff"(uuid, uuid, uuid) TO "authenticated", "service_role";
