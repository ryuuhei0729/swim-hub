-- Sprint Contract v2 D9 (2026-12-14): 参加 RPC のエラーに code を足す。
--   アプリは code (authRequired / invalidInviteCode / alreadyMember / alreadyPending / joinFailed / internalError) で
--   各言語の文言に引き当てる。配布済みの古いアプリは error (日本語) をそのまま出すので、error は残す。
--   成功したときは code を付けない。v1 (20261214000000) の版から、エラーの返し方だけを変える。
--   GRANT は CREATE OR REPLACE で保たれる。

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
    RETURN jsonb_build_object('success', false, 'code', 'authRequired', 'error', '認証が必要です');
  END IF;

  IF p_invite_code IS NULL OR btrim(p_invite_code) = '' THEN
    RETURN jsonb_build_object('success', false, 'code', 'invalidInviteCode', 'error', '招待コードが正しくありません');
  END IF;

  -- 招待コードでチームを検索（一致するチームが無い場合は情報を絞ったエラーにする）
  -- 空白判定 (btrim = '') と揃えるため、照合も btrim 済みの値で行う
  SELECT t.id INTO v_team_id
  FROM public.teams t
  WHERE t.invite_code = btrim(p_invite_code)
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'code', 'invalidInviteCode', 'error', '招待コードが正しくありません');
  END IF;

  -- 既存メンバーシップの有無で分岐
  SELECT * INTO v_existing
  FROM public.team_memberships tm
  WHERE tm.team_id = v_team_id
    AND tm.user_id = v_caller;

  IF FOUND THEN
    IF v_existing.status = 'approved' AND v_existing.is_active = true THEN
      RETURN jsonb_build_object('success', false, 'code', 'alreadyMember', 'error', '既にこのチームに参加しています');

    ELSIF v_existing.status = 'pending' THEN
      RETURN jsonb_build_object('success', false, 'code', 'alreadyPending', 'error', '既に参加申請中です。承認をお待ちください');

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
      RETURN jsonb_build_object('success', false, 'code', 'joinFailed', 'error', '参加申請に失敗しました');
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
    RETURN jsonb_build_object('success', false, 'code', 'internalError', 'error', '処理中にエラーが発生しました');
END;
$function$;
