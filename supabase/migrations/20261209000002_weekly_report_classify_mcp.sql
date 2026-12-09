-- =============================================================================
-- 週次利用レポート: mcp_tool_calls・mcp_rate_limits を分類する (MCP サーバ PR1 / pgTAP 20 K-1・40 D)
--
--   - mcp_tool_calls: 分類済みに入れ、週内の呼び出し件数を mcp.tool_calls に数える
--   - mcp_rate_limits: 窓ごとに数え直すカウンタなので除外リストに入れる
--
-- 関数全体を書き直さず、今の定義を pg_get_functiondef で取り出して3か所だけ置き換える
-- (20261202000012 と同じ方式)。置換の目印は残したまま後ろに足すので、他の migration とどちらが先でも壊れない。
-- =============================================================================
DO $$
DECLARE
  v_old text := pg_get_functiondef('public.generate_weekly_usage_report(date)'::regprocedure);
  v_new text := v_old;
  v_step text;
BEGIN
  IF v_old LIKE '%''mcp_tool_calls''%' THEN
    RETURN;
  END IF;

  v_step := replace(
    v_new,
    $q$'focus_points', 'record_feedbacks',$q$,
    $q$'focus_points', 'record_feedbacks', 'mcp_tool_calls',$q$
  );
  IF v_step = v_new THEN
    RAISE EXCEPTION 'generate_weekly_usage_report の分類済みの配列が想定の形ではありません。migration を見直してください';
  END IF;
  v_new := v_step;

  v_step := replace(
    v_new,
    $q$'weekly_usage_reports', 'user_subscription_snapshots',$q$,
    $q$'weekly_usage_reports', 'user_subscription_snapshots',
    'mcp_rate_limits',$q$
  );
  IF v_step = v_new THEN
    RAISE EXCEPTION 'generate_weekly_usage_report の除外リストが想定の形ではありません。migration を見直してください';
  END IF;
  v_new := v_step;

  v_step := replace(
    v_new,
    $q$  v_m := v_m || jsonb_build_object(
    'guest.scans',$q$,
    $q$  v_m := v_m || jsonb_build_object(
    'mcp.tool_calls', (SELECT count(*) FROM public.mcp_tool_calls
      WHERE created_at >= v_s AND created_at < v_e)
  );

  v_m := v_m || jsonb_build_object(
    'guest.scans',$q$
  );
  IF v_step = v_new THEN
    RAISE EXCEPTION 'generate_weekly_usage_report の Scanner の区分が想定の形ではありません。migration を見直してください';
  END IF;
  v_new := v_step;

  EXECUTE v_new;
END;
$$;
