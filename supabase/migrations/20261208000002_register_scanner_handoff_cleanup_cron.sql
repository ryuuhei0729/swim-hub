-- =============================================================================
-- scanner_handoffs の定期削除 (毎時 17 分)
-- =============================================================================
-- 仕様: docs/specs/scanner-handoff.md §1.9
-- 期限切れ (expires_at <= now()) の行を、使用済み・未使用とも消す。R2 のファイルは無いので SQL だけ。
-- cron の DELETE は auth.uid() が NULL で is_guardian_account() が false なので保護者トリガで止まらない。
-- pg_cron が無い環境 (ローカルの一部など) では NOTICE だけで完走する。
-- =============================================================================
DO $migration$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.schedule(
      'cleanup-scanner-handoffs',
      '17 * * * *',
      $job$DELETE FROM public.scanner_handoffs WHERE expires_at <= now()$job$
    );
  ELSE
    RAISE NOTICE 'pg_cron is not installed: skipping cleanup-scanner-handoffs registration';
  END IF;
END $migration$;
