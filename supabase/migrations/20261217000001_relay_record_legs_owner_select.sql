-- =============================================================================
-- relay_record_legs: 脚が指す records の持ち主 (本人) も読めるようにする (Sprint Contract fix5 D5、2026-12-17)
--
-- 既存の SELECT は「そのチームの現役・承認済みメンバー」だけ。チームを外れた本人が自分の大会フォームで記録を保存するとき、
-- リレーの脚の記録 (relay_record_legs.record_id が指す records) を見分けられず、個人の記録として割り当てかねない。
-- 自分の記録に紐づく脚の行だけ読めるように、SELECT のポリシーを足す (既存のポリシーは変えない。追加のみ・冪等)。
-- records の SELECT ポリシーは relay_record_legs を参照しないので、RLS が循環しない。
-- 本人以外には読めないまま (records.user_id = auth.uid() の行だけ)。
-- =============================================================================
DROP POLICY IF EXISTS "Record owners can view their relay record legs" ON "public"."relay_record_legs";
CREATE POLICY "Record owners can view their relay record legs" ON "public"."relay_record_legs"
  FOR SELECT TO "authenticated"
  USING (
    "record_id" IS NOT NULL
    AND EXISTS (
      SELECT 1
        FROM "public"."records" r
       WHERE r."id" = "relay_record_legs"."record_id"
         AND r."user_id" = (SELECT "auth"."uid"())
    )
  );
