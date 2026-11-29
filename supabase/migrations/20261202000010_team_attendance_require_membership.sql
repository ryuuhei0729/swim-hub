-- =============================================================================
-- team_attendance: 本人の出欠行も「その練習・大会のチームの現役メンバー」に限る
-- (総点検 2026-11-29 F15)
--
-- 変更前の INSERT の WITH CHECK は `user_id = auth.uid() OR 管理者` で、
-- 所属していないユーザー (脱退済みの元メンバーなど) でも練習・大会の UUID を知っていれば
-- 他チームの出欠に自分の行を足せた。UPDATE は USING が同じ式で WITH CHECK が無く、新しい行も USING
-- (user_id = auth.uid() OR 管理者) でしか検査されない。WHERE などで列を読む UPDATE には SELECT ポリシー
-- (チームのメンバーだけ) も新しい行に掛かるので付け替えは止まるが、WHERE の無い UPDATE (自分が更新できる
-- 全行が対象) では SELECT ポリシーが掛からず、自分の行を所属していないチームの練習へ付け替えられた
-- (supabase/tests/30 の A-10b で、修正前の定義に戻すと付け替えが通ることを確認)。
--
-- 変更後:
--   - 本人の枝: user_id = auth.uid() かつ、practice_id / competition_id のチームで is_team_member
--   - 管理者の枝 (代理入力・予定作成時の自動作成トリガ): 変更なし
--   - UPDATE は USING と WITH CHECK に同じ式を置く (付け替え先も検査する)
--   - SELECT・DELETE は変えない (DELETE ポリシーは元から無い)
--
-- web の useMyAttendanceSaver を upsert (onConflict practice_id,user_id / competition_id,user_id)
-- にしても、本人・管理者とも INSERT と UPDATE の両方のポリシーを満たす
-- (supabase/tests/30_team_attendance_membership.test.sql で確認)。
-- =============================================================================

DROP POLICY IF EXISTS "Users can manage own attendance" ON "public"."team_attendance";
CREATE POLICY "Users can manage own attendance" ON "public"."team_attendance"
  FOR INSERT
  WITH CHECK (
    (
      "user_id" = (SELECT "auth"."uid"())
      AND (
        (
          "practice_id" IS NOT NULL
          AND (
            SELECT public.is_team_member(p.team_id, (SELECT "auth"."uid"()))
            FROM "public"."practices" p
            WHERE p.id = "team_attendance"."practice_id"
            LIMIT 1
          )
        )
        OR (
          "competition_id" IS NOT NULL
          AND (
            SELECT public.is_team_member(c.team_id, (SELECT "auth"."uid"()))
            FROM "public"."competitions" c
            WHERE c.id = "team_attendance"."competition_id"
            LIMIT 1
          )
        )
      )
    )
    OR (
      "practice_id" IS NOT NULL
      AND (
        SELECT public.is_team_admin(p.team_id, (SELECT "auth"."uid"()))
        FROM "public"."practices" p
        WHERE p.id = "team_attendance"."practice_id"
        LIMIT 1
      )
    )
    OR (
      "competition_id" IS NOT NULL
      AND (
        SELECT public.is_team_admin(c.team_id, (SELECT "auth"."uid"()))
        FROM "public"."competitions" c
        WHERE c.id = "team_attendance"."competition_id"
        LIMIT 1
      )
    )
  );

DROP POLICY IF EXISTS "Users can update own attendance" ON "public"."team_attendance";
CREATE POLICY "Users can update own attendance" ON "public"."team_attendance"
  FOR UPDATE
  USING (
    (
      "user_id" = (SELECT "auth"."uid"())
      AND (
        (
          "practice_id" IS NOT NULL
          AND (
            SELECT public.is_team_member(p.team_id, (SELECT "auth"."uid"()))
            FROM "public"."practices" p
            WHERE p.id = "team_attendance"."practice_id"
            LIMIT 1
          )
        )
        OR (
          "competition_id" IS NOT NULL
          AND (
            SELECT public.is_team_member(c.team_id, (SELECT "auth"."uid"()))
            FROM "public"."competitions" c
            WHERE c.id = "team_attendance"."competition_id"
            LIMIT 1
          )
        )
      )
    )
    OR (
      "practice_id" IS NOT NULL
      AND (
        SELECT public.is_team_admin(p.team_id, (SELECT "auth"."uid"()))
        FROM "public"."practices" p
        WHERE p.id = "team_attendance"."practice_id"
        LIMIT 1
      )
    )
    OR (
      "competition_id" IS NOT NULL
      AND (
        SELECT public.is_team_admin(c.team_id, (SELECT "auth"."uid"()))
        FROM "public"."competitions" c
        WHERE c.id = "team_attendance"."competition_id"
        LIMIT 1
      )
    )
  )
  WITH CHECK (
    (
      "user_id" = (SELECT "auth"."uid"())
      AND (
        (
          "practice_id" IS NOT NULL
          AND (
            SELECT public.is_team_member(p.team_id, (SELECT "auth"."uid"()))
            FROM "public"."practices" p
            WHERE p.id = "team_attendance"."practice_id"
            LIMIT 1
          )
        )
        OR (
          "competition_id" IS NOT NULL
          AND (
            SELECT public.is_team_member(c.team_id, (SELECT "auth"."uid"()))
            FROM "public"."competitions" c
            WHERE c.id = "team_attendance"."competition_id"
            LIMIT 1
          )
        )
      )
    )
    OR (
      "practice_id" IS NOT NULL
      AND (
        SELECT public.is_team_admin(p.team_id, (SELECT "auth"."uid"()))
        FROM "public"."practices" p
        WHERE p.id = "team_attendance"."practice_id"
        LIMIT 1
      )
    )
    OR (
      "competition_id" IS NOT NULL
      AND (
        SELECT public.is_team_admin(c.team_id, (SELECT "auth"."uid"()))
        FROM "public"."competitions" c
        WHERE c.id = "team_attendance"."competition_id"
        LIMIT 1
      )
    )
  );
