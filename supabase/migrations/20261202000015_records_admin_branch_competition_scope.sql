-- =============================================================================
-- records: 管理者の代理入力の枝を relay_records と揃える
-- (総点検 2026-11-29 #336 「records の RLS」)
--
-- 変更前の INSERT / UPDATE / DELETE の管理者の枝は
--   team_id IS NOT NULL
--   AND 呼び出し元がその team の admin (is_active = true)
--   AND 記録の持ち主がその team の現役メンバー
-- で、次の2点が relay_records / relay_record_legs と揃っていなかった。
--   1. competition_id がそのチームの大会かを見ていない。管理者は自チームのメンバーの記録を、
--      他チームの大会や、そのメンバーの個人大会に紐付けて作れた
--   2. admin の判定に status = 'approved' が無い。team_memberships_is_active_check
--      (is_active = (status = 'approved' AND left_at IS NULL)) により is_active = true は
--      approved を含意するので、今の制約の下で結果は変わらない。relay 系と同じ書き方に揃える
--
-- 変更後の管理者の枝 (INSERT の WITH CHECK、UPDATE・DELETE の USING。UPDATE は WITH CHECK が
-- 無いので USING が新しい行にも使われ、付け替え先の大会も検査される):
--   上の条件 + status = 'approved'
--   + (competition_id IS NULL OR その大会の team_id = records.team_id)
-- competition_id が NULL の記録は許したままにする。大会を消すと records_competition_id_fkey
-- (ON DELETE SET NULL) で NULL になり、ローカルの開発 DB でも team_id がある記録 286 件中
-- 88 件が NULL だった。これを管理者が直せなくなるのを避けるため。
--
-- 本人の枝 (auth.uid() = user_id) と SELECT ポリシーは変えない。
-- =============================================================================

DROP POLICY IF EXISTS "Records insert policy" ON "public"."records";
CREATE POLICY "Records insert policy" ON "public"."records"
  FOR INSERT
  WITH CHECK (
    (SELECT "auth"."uid"()) = "user_id"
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

DROP POLICY IF EXISTS "Records update policy" ON "public"."records";
CREATE POLICY "Records update policy" ON "public"."records"
  FOR UPDATE
  USING (
    (SELECT "auth"."uid"()) = "user_id"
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

DROP POLICY IF EXISTS "Records delete policy" ON "public"."records";
CREATE POLICY "Records delete policy" ON "public"."records"
  FOR DELETE
  USING (
    (SELECT "auth"."uid"()) = "user_id"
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
