-- =============================================================================
-- storage.objects の保護者向け RESTRICTIVE ポリシーで is_guardian_account() を (SELECT ...) で包む
-- (総点検 2026-11-29 #339/#341 所見16。性能のみ)
--
-- 20261129000000 のポリシーは `NOT public.is_guardian_account()` をそのまま書いていて、
-- 行ごとに関数を呼んでいた。引数の無い STABLE 関数なので (SELECT ...) で包めば
-- InitPlan として1文につき1回だけ評価される (Supabase advisor の auth_rls_initplan と同じ考え方)。
-- 判定の中身・ポリシー名・RESTRICTIVE・対象ロール (authenticated) は変えない。
-- =============================================================================

ALTER POLICY "Guardian accounts cannot insert objects" ON "storage"."objects"
  WITH CHECK (NOT (SELECT public.is_guardian_account()));

ALTER POLICY "Guardian accounts cannot update objects" ON "storage"."objects"
  USING (NOT (SELECT public.is_guardian_account()))
  WITH CHECK (NOT (SELECT public.is_guardian_account()));

ALTER POLICY "Guardian accounts cannot delete objects" ON "storage"."objects"
  USING (NOT (SELECT public.is_guardian_account()));
