-- =============================================================================
-- user_team_calendar_colors: チーム管理者が自チームの行を SELECT できるようにする
-- (総点検 2026-11-29 / pgTAP 07 V12-2)
--
-- DELETE ポリシーは 20260806000001 から `本人 OR is_team_admin(team_id)` だが、SELECT が本人限定の
-- ままだった。`DELETE ... WHERE user_id = 除名対象` は SELECT ポリシーで見えない行を対象にできない
-- ため 0 行になり、除名時の後片付け (packages/shared/api/teams/members.ts の
-- deleteTeamCalendarColors) が何も消していなかった。
--
-- 方法の選択:
--   - team_memberships にトリガを足す案は、team_memberships のトリガを並行して直している
--     ため採らない
--   - 片付けを SECURITY DEFINER の RPC にする案はアプリの変更が要る
--   - SELECT に管理者の枝を足すのが最小。見えるようになるのは自チームのメンバーの
--     「色の選択」だけ。アプリの読み取り (packages/shared/hooks/queries/calendarColors.ts) は
--     すべて `.eq("user_id", userId)` で本人に絞っており、calendar_view もこのテーブルを
--     参照していないので、管理者の画面に他人の色が混ざることは無い
-- =============================================================================

DROP POLICY IF EXISTS "Users can view own calendar colors" ON "public"."user_team_calendar_colors";
CREATE POLICY "Users can view own calendar colors" ON "public"."user_team_calendar_colors"
  FOR SELECT
  USING (
    (SELECT "auth"."uid"()) = "user_id"
    OR public.is_team_admin("team_id", (SELECT "auth"."uid"()))
  );
