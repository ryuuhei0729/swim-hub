-- =============================================================================
-- entries: チーム大会のエントリーは、受付中のときだけ一般メンバーが作成・更新・削除できる
-- (総点検 2026-11-29 #338 mobile 所見13 / F19)
--
-- 変更前は entries の INSERT / UPDATE / DELETE のポリシーが「管理者、または本人かつ現役メンバー」
-- だけを見ていて、受付状況 (competitions.entry_status) はアプリでしか守られていなかった。
--
-- アプリの判定 (packages/shared/utils/entryStatus.ts の resolveEntryStatus):
--   - 大会日 (date) が過去なら DB の値に関わらず "closed"
--   - それ以外は DB の entry_status ("before" / "open" / "closed")。未設定なら "before"
--     (DB の列は NOT NULL DEFAULT 'before' なので未設定は起きない)
--   - 一般メンバーが自分のエントリーを作成・編集・削除できるのは "open" のときだけ
--     (apps/mobile/utils/entryRowPermissions.ts の canEditOrDeleteEntryRow、web の TeamCompetitionEntryModal)
--   - 管理者は受付状況に関わらず代理で操作できる
--
-- サーバー側の判定 (entry_write_allowed):
--   - 大会が個人の大会 (team_id IS NULL) なら常に可 (従来どおり)
--   - 呼び出し元がその大会のチームの管理者なら常に可
--   - それ以外は entry_status = 'open' かつ大会日が UTC-12 の今日以降のときだけ可
-- 「過去」の境界は 20260820000000 と同じ UTC-12 (Anywhere on Earth) にする。アプリは端末の
-- ローカル日付で判定するので、DB はどの端末よりも遅く締め切る (DB が拒否する ⊆ アプリが拒否する)。
-- 大会のチームは entries.team_id ではなく competitions.team_id で見る (team_id を NULL にした
-- エントリーでも、チーム大会なら締切が効くようにするため)。
--
-- 本人の枝も直す: 変更前は `team_id IS NULL` なら所属を見なかったので、チーム外のユーザーが
-- 他チームの受付中の大会に team_id NULL の自分のエントリーを作れた。team_id NULL の枝は
-- 「大会が個人の大会 (competitions.team_id IS NULL)」のときだけにする。この確認は呼び出し元の
-- RLS で competitions を読むので、実際には「自分が見える個人の大会 = 自分の個人の大会」に限られる
-- (ローカルの開発 DB の team_id NULL のエントリー 30 件は、すべて本人の個人の大会のもので、
-- チームの大会や他人の個人の大会に付いたものは 0 件だった)。
--
-- RLS で止めるので、受付外の UPDATE / DELETE は 0 行になる (エラーにはならない)。
-- 外部キーの ON DELETE CASCADE は RLS を通らないので、大会・チーム・ユーザーの削除で消えるエントリーには
-- 影響しない (締切の大会を管理者が消すとエントリーも消えることを supabase/tests/31 の E-14 で確認)。
-- SELECT ポリシーは変えない。
-- =============================================================================

CREATE OR REPLACE FUNCTION "public"."entry_write_allowed"("p_competition_id" uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT NOT EXISTS (
    SELECT 1
    FROM public.competitions c
    WHERE c.id = p_competition_id
      AND c.team_id IS NOT NULL
      AND NOT public.is_team_admin(c.team_id, (SELECT auth.uid()))
      AND NOT (
        c.entry_status = 'open'
        AND c.date >= (now() AT TIME ZONE 'UTC' - INTERVAL '12 hours')::date
      )
  );
$$;

COMMENT ON FUNCTION "public"."entry_write_allowed"("p_competition_id" uuid) IS
  'entries の RLS 用。個人の大会、呼び出し元がその大会のチームの管理者、または受付中 (entry_status = open かつ大会日が UTC-12 の今日以降) なら true。アプリの resolveEntryStatus と同じ規則で、過去の境界だけ UTC-12 にしてアプリより遅く締め切る。存在しない大会は true を返す (外部キーで止まる)。anon は実行不可。';

REVOKE ALL ON FUNCTION "public"."entry_write_allowed"("p_competition_id" uuid) FROM PUBLIC, "anon";
GRANT EXECUTE ON FUNCTION "public"."entry_write_allowed"("p_competition_id" uuid) TO "authenticated", "service_role";

DROP POLICY IF EXISTS "Users can create own entries" ON "public"."entries";
CREATE POLICY "Users can create own entries" ON "public"."entries"
  FOR INSERT
  WITH CHECK (
    (
      public.is_team_admin("team_id", (SELECT "auth"."uid"()))
      OR (
        "user_id" = (SELECT "auth"."uid"())
        AND (
          (
            "team_id" IS NULL
            AND EXISTS (
              SELECT 1 FROM "public"."competitions" c
              WHERE c.id = "entries"."competition_id" AND c.team_id IS NULL
            )
          )
          OR public.is_team_member("team_id", (SELECT "auth"."uid"()))
        )
      )
    )
    AND public.entry_write_allowed("competition_id")
  );

DROP POLICY IF EXISTS "Users can update own entries" ON "public"."entries";
CREATE POLICY "Users can update own entries" ON "public"."entries"
  FOR UPDATE
  USING (
    (
      public.is_team_admin("team_id", (SELECT "auth"."uid"()))
      OR (
        "user_id" = (SELECT "auth"."uid"())
        AND (
          (
            "team_id" IS NULL
            AND EXISTS (
              SELECT 1 FROM "public"."competitions" c
              WHERE c.id = "entries"."competition_id" AND c.team_id IS NULL
            )
          )
          OR public.is_team_member("team_id", (SELECT "auth"."uid"()))
        )
      )
    )
    AND public.entry_write_allowed("competition_id")
  )
  WITH CHECK (
    (
      public.is_team_admin("team_id", (SELECT "auth"."uid"()))
      OR (
        "user_id" = (SELECT "auth"."uid"())
        AND (
          (
            "team_id" IS NULL
            AND EXISTS (
              SELECT 1 FROM "public"."competitions" c
              WHERE c.id = "entries"."competition_id" AND c.team_id IS NULL
            )
          )
          OR public.is_team_member("team_id", (SELECT "auth"."uid"()))
        )
      )
    )
    AND public.entry_write_allowed("competition_id")
  );

DROP POLICY IF EXISTS "Users can delete own entries" ON "public"."entries";
CREATE POLICY "Users can delete own entries" ON "public"."entries"
  FOR DELETE
  USING (
    (
      public.is_team_admin("team_id", (SELECT "auth"."uid"()))
      OR (
        "user_id" = (SELECT "auth"."uid"())
        AND (
          (
            "team_id" IS NULL
            AND EXISTS (
              SELECT 1 FROM "public"."competitions" c
              WHERE c.id = "entries"."competition_id" AND c.team_id IS NULL
            )
          )
          OR public.is_team_member("team_id", (SELECT "auth"."uid"()))
        )
      )
    )
    AND public.entry_write_allowed("competition_id")
  );
