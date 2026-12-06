-- =============================================================================
-- 週次利用レポート: scanner_handoffs を除外リストに入れる (docs/specs/scanner-handoff.md §1.10)
--
-- 受け渡しの行は期限後に削除されるので、週次の件数が実態を表さない
-- (processed_webhook_events と同じ扱い)。入れないと毎週「未分類テーブル」としてメールに出る。
--
-- 関数全体を書き直さず、今の定義を pg_get_functiondef で取り出して 1 か所だけ置き換える
-- (20261202000012 と同じ方式)。置換の目印の文字列は残したまま後ろに足すので、
-- 同じ目印に足す他の migration (timer_handoffs など) とどちらが先でも壊れない。
-- =============================================================================
DO $$
DECLARE
  v_old text := pg_get_functiondef('public.generate_weekly_usage_report(date)'::regprocedure);
  v_new text;
BEGIN
  IF v_old LIKE '%''scanner_handoffs''%' THEN
    RETURN;
  END IF;

  v_new := replace(
    v_old,
    $q$'weekly_usage_reports', 'user_subscription_snapshots',$q$,
    $q$'weekly_usage_reports', 'user_subscription_snapshots',
    'scanner_handoffs',$q$
  );
  IF v_new = v_old THEN
    RAISE EXCEPTION 'generate_weekly_usage_report の除外リストが想定の形ではありません。migration を見直してください';
  END IF;

  EXECUTE v_new;
END;
$$;
