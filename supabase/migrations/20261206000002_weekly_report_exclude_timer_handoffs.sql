-- =============================================================================
-- 週次利用レポート: timer_handoffs (20261206000000) を除外リストに入れる
-- (pgTAP 20 K-1〜K-3)
--
-- timer_handoffs は SwimHub Timer からの受け渡し用の一時データで、24 時間で期限が切れ、
-- 定期削除 (cleanup-timer-handoffs) が消す。件数として数える意味が無いので、
-- 分類せずに除外リストに入れる (入れないと毎週「未分類テーブル」としてメールに出る)。
--
-- 関数全体を書き直すと他の migration の変更を上書きしうるので、今の定義を
-- pg_get_functiondef で取り出し、除外リストの1か所だけを置き換える
-- (20261202000012 と同じ方式)。権限・SECURITY DEFINER・search_path は CREATE OR REPLACE で保たれる。
-- =============================================================================

DO $$
DECLARE
  v_old text := pg_get_functiondef('public.generate_weekly_usage_report(date)'::regprocedure);
  v_new text;
BEGIN
  v_new := replace(
    v_old,
    $q$'practice_log_time_limit_exemptions', 'record_split_limit_exemptions',$q$,
    $q$'practice_log_time_limit_exemptions', 'record_split_limit_exemptions',
    'timer_handoffs',$q$
  );
  IF v_new = v_old THEN
    RAISE EXCEPTION 'generate_weekly_usage_report の除外リストが想定の形ではありません。migration を見直してください';
  END IF;

  EXECUTE v_new;
END;
$$;
