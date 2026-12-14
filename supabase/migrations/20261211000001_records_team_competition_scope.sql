-- =============================================================================
-- F4: records の本人の枝で、所属外のチーム・見えない大会を指定できないようにする
--
-- 変更前の INSERT / UPDATE の本人の枝は auth.uid() = user_id だけで、team_id・competition_id
-- に他チームのものを指定できた。他チームの大会記録一覧 (competition_id だけで引く) に偽の記録が
-- 混ざった。
--
-- INSERT: 本人の枝に次を足す (管理者の枝は 20261202000015 の定義から変えない)。
--   - team_id が NULL か、呼び出し元がその team の現役メンバー (is_team_member)
--   - competition_id が NULL か、呼び出し元に見える大会。competitions の SELECT ポリシー
--     ("Users can view competitions") をそのまま使うため、副問い合わせは RLS を掛けたまま引く
--
-- UPDATE: 本人の枝のポリシーは変えず、team_id・competition_id が変わるときだけ BEFORE UPDATE
-- トリガで同じ検査をする。ポリシーにすると、退会者が自分の過去の記録 (もう見えない大会に
-- 紐づく) の note・動画パスを更新できなくなるため。値が変わらない更新・NULL への更新は検査しない。
-- auth.uid() が NULL (service_role・postgres) は検査しない。
-- =============================================================================

DROP POLICY IF EXISTS "Records insert policy" ON "public"."records";
CREATE POLICY "Records insert policy" ON "public"."records"
  FOR INSERT
  WITH CHECK (
    (
      (SELECT "auth"."uid"()) = "user_id"
      AND (
        "team_id" IS NULL
        OR "public"."is_team_member"("team_id", (SELECT "auth"."uid"()))
      )
      AND (
        "competition_id" IS NULL
        OR EXISTS (
          SELECT 1 FROM "public"."competitions" vc
          WHERE vc.id = "records"."competition_id"
        )
      )
    )
    OR (
      "team_id" IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM "public"."team_memberships" tm
        WHERE tm.team_id = "records"."team_id"
          AND tm.user_id = (SELECT "auth"."uid"())
          AND tm.role = 'admin'
          AND tm.status = 'approved'
          AND tm.is_active = true
      )
      AND EXISTS (
        SELECT 1 FROM "public"."team_memberships" tm
        WHERE tm.team_id = "records"."team_id"
          AND tm.user_id = "records"."user_id"
          AND tm.status = 'approved'
          AND tm.is_active = true
      )
      AND (
        "competition_id" IS NULL
        OR EXISTS (
          SELECT 1 FROM "public"."competitions" c
          WHERE c.id = "records"."competition_id"
            AND c.team_id = "records"."team_id"
        )
      )
    )
  );

CREATE OR REPLACE FUNCTION "public"."records_team_competition_scope_guard"()
RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET search_path = public
    AS $$
DECLARE
  v_caller uuid := auth.uid();
BEGIN
  IF v_caller IS NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.team_id IS NOT NULL
     AND NEW.team_id IS DISTINCT FROM OLD.team_id
     AND NOT public.is_team_member(NEW.team_id, v_caller) THEN
    RAISE EXCEPTION 'records.team_id must be a team the caller belongs to'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- SECURITY INVOKER なので、competitions の SELECT ポリシーが掛かる (見える大会だけ)
  IF NEW.competition_id IS NOT NULL
     AND NEW.competition_id IS DISTINCT FROM OLD.competition_id
     AND NOT EXISTS (SELECT 1 FROM public.competitions c WHERE c.id = NEW.competition_id) THEN
    RAISE EXCEPTION 'records.competition_id must be a competition visible to the caller'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION "public"."records_team_competition_scope_guard"() IS
  'records の team_id・competition_id が変わる UPDATE を、呼び出し元が所属するチーム・見える大会に限る (INSERT は RLS ポリシーで検査)';

REVOKE ALL ON FUNCTION "public"."records_team_competition_scope_guard"() FROM PUBLIC;
REVOKE ALL ON FUNCTION "public"."records_team_competition_scope_guard"() FROM "anon";
REVOKE ALL ON FUNCTION "public"."records_team_competition_scope_guard"() FROM "authenticated";

DROP TRIGGER IF EXISTS "records_team_competition_scope_guard" ON "public"."records";
CREATE TRIGGER "records_team_competition_scope_guard"
  BEFORE UPDATE OF "team_id", "competition_id" ON "public"."records"
  FOR EACH ROW EXECUTE FUNCTION "public"."records_team_competition_scope_guard"();
