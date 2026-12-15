-- 自分で脱退した人の再参加を承認制にする。
--   request_join_team: 自己脱退 (approved / is_active=false / removed_at 無し) も、除名・却下と同じく
--     一般メンバーの承認待ち (pending) に戻す。
--   reactivate_own_membership: 承認を飛ばす抜け道になるため、常にエラーを返す (アプリからの呼び出しは無い)。
-- 既存データの移行は行わない。GRANT は CREATE OR REPLACE で保たれる。

-- 招待コードからの参加
CREATE OR REPLACE FUNCTION public.request_join_team(p_invite_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_caller uuid;
  v_team_id uuid;
  v_existing public.team_memberships%ROWTYPE;
  v_membership public.team_memberships%ROWTYPE;
  v_today date := current_date;
BEGIN
  v_caller := auth.uid();

  -- 未認証 (anon) は拒否。anon への GRANT は剥奪済みだが二重防御。
  IF v_caller IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', '認証が必要です');
  END IF;

  IF p_invite_code IS NULL OR btrim(p_invite_code) = '' THEN
    RETURN jsonb_build_object('success', false, 'error', '招待コードが正しくありません');
  END IF;

  -- 招待コードでチームを検索（一致するチームが無い場合は情報を絞ったエラーにする）
  -- 空白判定 (btrim = '') と揃えるため、照合も btrim 済みの値で行う
  SELECT t.id INTO v_team_id
  FROM public.teams t
  WHERE t.invite_code = btrim(p_invite_code)
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', '招待コードが正しくありません');
  END IF;

  -- 既存メンバーシップの有無で分岐
  SELECT * INTO v_existing
  FROM public.team_memberships tm
  WHERE tm.team_id = v_team_id
    AND tm.user_id = v_caller;

  IF FOUND THEN
    IF v_existing.status = 'approved' AND v_existing.is_active = true THEN
      RETURN jsonb_build_object('success', false, 'error', '既にこのチームに参加しています');

    ELSIF v_existing.status = 'pending' THEN
      RETURN jsonb_build_object('success', false, 'error', '既に参加申請中です。承認をお待ちください');

    ELSIF v_existing.status = 'rejected'
          OR (v_existing.status = 'approved' AND v_existing.is_active = false) THEN
      -- 拒否された / 管理者に除名された / 自分で脱退した場合は、一般メンバーとして再申請（pending に戻す）。
      -- 以前の role (admin など) は引き継がない。承認は管理者が行う。
      -- 泳者区分・グループ所属・過去の練習ログ等は触らない。
      UPDATE public.team_memberships
      SET status = 'pending',
          role = 'user',
          is_active = false,
          joined_at = v_today,
          left_at = NULL,
          removed_at = NULL
      WHERE id = v_existing.id
      RETURNING * INTO v_membership;

      RETURN jsonb_build_object('success', true, 'membership', to_jsonb(v_membership));

    ELSE
      RETURN jsonb_build_object('success', false, 'error', '参加申請に失敗しました');
    END IF;
  END IF;

  -- 新しいメンバーシップを作成（承認待ち）
  INSERT INTO public.team_memberships (team_id, user_id, role, status, is_active, joined_at, left_at)
  VALUES (v_team_id, v_caller, 'user', 'pending', false, v_today, NULL)
  RETURNING * INTO v_membership;

  RETURN jsonb_build_object('success', true, 'membership', to_jsonb(v_membership));

EXCEPTION
  WHEN OTHERS THEN
    -- SQLERRM をそのままクライアントに返すと内部実装の詳細が漏えいするため、
    -- 汎用メッセージのみ返し、詳細はサーバーログ (RAISE WARNING) に残す
    RAISE WARNING 'request_join_team failed: %', SQLERRM;
    RETURN jsonb_build_object('success', false, 'error', '処理中にエラーが発生しました');
END;
$function$;

CREATE OR REPLACE FUNCTION public.reactivate_own_membership(p_team_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', '認証が必要です');
  END IF;

  RETURN jsonb_build_object('success', false, 'error', '再参加は招待コードから申請し、管理者の承認を受けてください');
END;
$function$;

COMMENT ON FUNCTION public.reactivate_own_membership(uuid) IS '常にエラーを返す。自分で脱退した人も、除名された人と同じく招待コード (request_join_team) から申請し、管理者の承認を受ける。承認を飛ばす抜け道を塞ぐため、再アクティブ化はできない';

COMMENT ON FUNCTION public.request_join_team(text) IS '招待コードを検証したうえで参加申請(pending)を作成する。除名・却下・自己脱退した人の再申請も一般メンバー(user)の pending に戻す。SECURITY DEFINER のため RLS をすり抜けるが、呼び出し元は auth.uid() で本人に固定する';
