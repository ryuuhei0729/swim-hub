-- =============================================================================
-- 週次利用レポート: focus_points (20261126) と record_feedbacks (20261128) を分類する
-- (総点検 2026-11-29 / pgTAP 20 K-1〜K-3)
--
-- 2 テーブルは generate_weekly_usage_report の分類済みにも除外リストにも無く、
-- 毎週「未分類テーブル」としてメールに出ていた。どちらも利用者の操作で増える行なので、
-- 除外せずに分類済みに入れ、週内の作成件数を1つずつ数える。
--   - goal.focus_points_created : フォーカスポイント (focus_points) の登録件数 (区分 5. 目標)
--   - team.record_feedbacks     : 記録へのフィードバック (record_feedbacks) の件数 (区分 4. チーム)
-- 活動ユーザー数 (account.active_users) と動線には入れない (指標の定義が変わり、先週比が崩れるため)。
-- あわせて、20261202000001 で足される免除リスト2テーブルを除外リストに入れる (下の 4)。
--
-- 関数全体を書き直すと他の migration の変更を上書きしうるので、今の定義を
-- pg_get_functiondef で取り出し、該当する4か所だけを置き換える (20261201000005 と同じ方式)。
-- 権限・SECURITY DEFINER・search_path は CREATE OR REPLACE で保たれる。
-- =============================================================================

DO $$
DECLARE
  v_old text := pg_get_functiondef('public.generate_weekly_usage_report(date)'::regprocedure);
  v_new text := v_old;
  v_step text;
BEGIN
  -- 1. 分類済みの配列
  v_step := replace(
    v_new,
    $q$'token_consumption_log', 'app_daily_usage', 'guest_scan_daily_usage', 'contact_messages',$q$,
    $q$'token_consumption_log', 'app_daily_usage', 'guest_scan_daily_usage', 'contact_messages',
    'focus_points', 'record_feedbacks',$q$
  );
  IF v_step = v_new THEN
    RAISE EXCEPTION 'generate_weekly_usage_report の分類済みの配列が想定の形ではありません。migration を見直してください';
  END IF;
  v_new := v_step;

  -- 2. チームの区分にフィードバックの件数
  v_step := replace(
    v_new,
    $q$    'team.groups', (SELECT count(*) FROM public.team_groups WHERE created_at >= v_s AND created_at < v_e)
  );$q$,
    $q$    'team.groups', (SELECT count(*) FROM public.team_groups WHERE created_at >= v_s AND created_at < v_e),
    'team.record_feedbacks', (SELECT count(*) FROM public.record_feedbacks
      WHERE created_at >= v_s AND created_at < v_e)
  );$q$
  );
  IF v_step = v_new THEN
    RAISE EXCEPTION 'generate_weekly_usage_report のチームの区分が想定の形ではありません。migration を見直してください';
  END IF;
  v_new := v_step;

  -- 3. 目標の区分にフォーカスポイントの件数
  v_step := replace(
    v_new,
    $q$    'goal.milestones_achieved', (SELECT count(*) FROM public.milestones
      WHERE achieved_at >= v_s AND achieved_at < v_e)
  ) ||$q$,
    $q$    'goal.milestones_achieved', (SELECT count(*) FROM public.milestones
      WHERE achieved_at >= v_s AND achieved_at < v_e),
    'goal.focus_points_created', (SELECT count(*) FROM public.focus_points
      WHERE created_at >= v_s AND created_at < v_e)
  ) ||$q$
  );
  IF v_step = v_new THEN
    RAISE EXCEPTION 'generate_weekly_usage_report の目標の区分が想定の形ではありません。migration を見直してください';
  END IF;
  v_new := v_step;

  -- 4. 除外リストに、20261202000001 (S1〜S5 の修正。このブランチより先にマージする前提) で
  --    足される service_role 専用の免除リスト2つを入れる。両方を当てた検証 DB で、入れないと
  --    pgTAP 20 K-1〜K-3 が「未分類」で落ちることを確認した。テーブルが無い環境でも、
  --    配列に名前があるだけなので集計には影響しない
  v_step := replace(
    v_new,
    $q$'weekly_usage_reports', 'user_subscription_snapshots',$q$,
    $q$'weekly_usage_reports', 'user_subscription_snapshots',
    'practice_log_time_limit_exemptions', 'record_split_limit_exemptions',$q$
  );
  IF v_step = v_new THEN
    RAISE EXCEPTION 'generate_weekly_usage_report の除外リストが想定の形ではありません。migration を見直してください';
  END IF;
  v_new := v_step;

  EXECUTE v_new;
END;
$$;
