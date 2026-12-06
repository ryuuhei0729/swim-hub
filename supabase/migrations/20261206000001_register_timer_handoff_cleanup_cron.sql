-- =============================================================================
-- timer_handoffs の定期削除の cron 登録
--
-- 仕様: docs/specs/timer-handoff.md §2 W2 (weekly-usage-report の cron と同じ形)
--   pg_cron (毎時 17 分)
--     → invoke_timer_handoff_cleanup()  … vault の project_url と timer_handoff_cleanup_cron_secret で pg_net.http_post
--       → Edge Function cleanup-timer-handoffs
--
-- vault に値が無い環境 (ローカル・CI) では invoke_timer_handoff_cleanup() は NOTICE を出して何もしない。
-- secret の値はこの migration に書かない。
-- =============================================================================

-- pg_net は initial_schema.sql で DROP されている。失敗しても migration は通す
DO $migration$
BEGIN
  CREATE EXTENSION IF NOT EXISTS "pg_net" WITH SCHEMA "extensions";
EXCEPTION
  WHEN OTHERS THEN
    RAISE NOTICE 'pg_net の有効化に失敗しました (%). invoke_timer_handoff_cleanup() は HTTP を送れません。', SQLERRM;
END $migration$;

-- cron 専用 (postgres)。vault の secret が2つ揃い、pg_net があるときだけ Edge Function を呼ぶ
CREATE OR REPLACE FUNCTION "public"."invoke_timer_handoff_cleanup"()
RETURNS void
LANGUAGE "plpgsql"
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_url text;
  v_secret text;
BEGIN
  IF to_regclass('vault.decrypted_secrets') IS NULL THEN
    RAISE NOTICE 'vault が無いため timer_handoffs の定期削除を呼び出しません。';
    RETURN;
  END IF;

  SELECT decrypted_secret INTO v_url FROM vault.decrypted_secrets WHERE name = 'project_url' LIMIT 1;
  SELECT decrypted_secret INTO v_secret FROM vault.decrypted_secrets WHERE name = 'timer_handoff_cleanup_cron_secret' LIMIT 1;

  IF coalesce(v_url, '') = '' OR coalesce(v_secret, '') = '' THEN
    RAISE NOTICE 'vault に project_url / timer_handoff_cleanup_cron_secret が無いため timer_handoffs の定期削除を呼び出しません。';
    RETURN;
  END IF;

  IF to_regnamespace('net') IS NULL THEN
    RAISE NOTICE 'pg_net が無いため timer_handoffs の定期削除を呼び出しません。';
    RETURN;
  END IF;

  -- 最大 200 件の行と R2 の削除をするので timeout は長めに取る
  PERFORM net.http_post(
    url := rtrim(v_url, '/') || '/functions/v1/cleanup-timer-handoffs',
    body := '{}'::jsonb,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || v_secret
    ),
    timeout_milliseconds := 30000
  );
END;
$$;

ALTER FUNCTION "public"."invoke_timer_handoff_cleanup"() OWNER TO "postgres";

COMMENT ON FUNCTION "public"."invoke_timer_handoff_cleanup"() IS
  'pg_cron から timer_handoffs の定期削除の Edge Function (cleanup-timer-handoffs) を pg_net で呼ぶ。vault の project_url と
timer_handoff_cleanup_cron_secret が無い環境では NOTICE を出して何もしない。cron (postgres) 専用で、service_role にも EXECUTE を付けない。';

REVOKE ALL ON FUNCTION "public"."invoke_timer_handoff_cleanup"() FROM PUBLIC;
REVOKE ALL ON FUNCTION "public"."invoke_timer_handoff_cleanup"() FROM "anon";
REVOKE ALL ON FUNCTION "public"."invoke_timer_handoff_cleanup"() FROM "authenticated";
REVOKE ALL ON FUNCTION "public"."invoke_timer_handoff_cleanup"() FROM "service_role";

-- pg_cron があるときだけ登録する。cron.schedule は同一ジョブ名の再呼び出しが更新になるので冪等
DO $migration$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.schedule(
      'cleanup-timer-handoffs',
      '17 * * * *',
      $job$SELECT public.invoke_timer_handoff_cleanup()$job$
    );
  ELSE
    RAISE NOTICE 'pg_cron が無効なため cleanup-timer-handoffs を登録しませんでした。';
  END IF;
END $migration$;
