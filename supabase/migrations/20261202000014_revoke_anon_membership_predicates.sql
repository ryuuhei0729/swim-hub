-- =============================================================================
-- 未ログイン (anon) からメンバーシップの判定関数を呼べないようにする
-- (総点検 2026-11-29 #339/#341 所見8)
--
-- is_team_member / is_team_admin / is_pending_team_member / shares_active_team は SECURITY DEFINER で、
-- anon と PUBLIC に EXECUTE があった。anon が任意の UUID で
-- `is_team_member(team, X) = true かつ shares_active_team(X, 管理者) = false` を問い合わせると、
-- X が保護者 (guardian) かどうかが分かる (20261202000000 が is_guardian_user を閉じた理由と同じ)。
--
-- anon がこれらを評価する経路の洗い出し (全 migration を当てた DB で確認):
--   - anon がテーブル権限を持つ public のテーブルは competitions (SELECT)・contact_messages (INSERT)・
--     styles (SELECT) だけ。判定関数を呼ぶポリシーは competitions の
--     "Users can view competitions" (roles=public) だけだった。contact_messages は WITH CHECK (true)、
--     styles は USING (true)、storage.objects のポリシーは判定関数を呼ばない
--   - anon が実行できる SECURITY INVOKER の関数・ビューで、判定関数を呼ぶものは無い
--     (calendar_view には anon の権限が無い)
--   - アプリから判定関数を rpc() で呼んでいる箇所は無い。competitions を読むのは web の
--     (authenticated) 配下のページと API ルート、mobile のログイン後の画面だけ
--
-- 20261201000008 が判定関数を外さなかったのは「anon の competitions の SELECT がエラーになる」ため。
-- 実際、ポリシーを roles=public のまま REVOKE だけすると、anon の `select from competitions` は
-- `permission denied for function is_team_member` になった (専用の検証 DB で確認)。
-- そこで competitions の SELECT ポリシーを authenticated だけに適用する。anon には適用される
-- ポリシーが無くなり、判定関数を評価せずに 0 行になる (今も anon は auth.uid() が NULL なので 0 行)。
-- anon の competitions の SELECT 権限は残す (未ログインの select がエラーではなく 0 行のまま)。
-- =============================================================================

ALTER POLICY "Users can view competitions" ON "public"."competitions" TO "authenticated";

REVOKE EXECUTE ON FUNCTION "public"."is_team_member"("uuid", "uuid") FROM PUBLIC, "anon";
REVOKE EXECUTE ON FUNCTION "public"."is_team_admin"("uuid", "uuid") FROM PUBLIC, "anon";
REVOKE EXECUTE ON FUNCTION "public"."is_pending_team_member"("uuid", "uuid") FROM PUBLIC, "anon";
REVOKE EXECUTE ON FUNCTION "public"."shares_active_team"("uuid", "uuid") FROM PUBLIC, "anon";

GRANT EXECUTE ON FUNCTION "public"."is_team_member"("uuid", "uuid") TO "authenticated", "service_role";
GRANT EXECUTE ON FUNCTION "public"."is_team_admin"("uuid", "uuid") TO "authenticated", "service_role";
GRANT EXECUTE ON FUNCTION "public"."is_pending_team_member"("uuid", "uuid") TO "authenticated", "service_role";
GRANT EXECUTE ON FUNCTION "public"."shares_active_team"("uuid", "uuid") TO "authenticated", "service_role";
