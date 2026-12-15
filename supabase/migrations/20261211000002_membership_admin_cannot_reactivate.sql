-- =============================================================================
-- F5: 管理者が退会者・除名者・拒否された人を復帰させられないようにする
--
-- 変更前は、管理者が他人の行を is_active = false → true に更新でき、退会者・除名者を本人の
-- 同意なしにチームへ戻せた。team_memberships_integrity_guard に、他人の行を更新する呼び出し元
-- (auth.uid() が行の user_id と違う) への次の拒否を足す。
--   - is_active を false → true にするのは pending → approved の承認だけ
--   - pending でない行を pending にしない
-- 本人の復帰・再申請 (reactivate_own_membership・request_join_team) は本人として更新するので
-- 通る。auth.uid() が NULL (service_role・postgres) は従来どおり通る。
--
-- 比較元は 20261202000001_security_fixes_membership_practice_logs.sql の同名の関数
-- (これより後に同名の定義は無い)。既存の分岐は変えず、上の検査を足しただけ。
-- 関数の COMMENT・REVOKE・トリガは 20261202000001 から変えていないので、再掲しない。
-- =============================================================================

CREATE OR REPLACE FUNCTION "public"."team_memberships_integrity_guard"()
RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET search_path = public
    AS $$
DECLARE
  v_caller uuid := auth.uid();
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.team_id IS DISTINCT FROM OLD.team_id OR NEW.user_id IS DISTINCT FROM OLD.user_id THEN
      RAISE EXCEPTION 'team_memberships.team_id and user_id cannot be changed'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF v_caller IS NOT NULL
     AND NEW.role = 'guardian'
     AND (TG_OP = 'INSERT' OR OLD.role IS DISTINCT FROM 'guardian') THEN
    RAISE EXCEPTION 'guardian memberships can only be created by operators'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- F5: 他人の行を更新する呼び出し元 (管理者) は、承認待ちの行の承認・拒否しかできない。
  --   退会者・除名者・拒否された人を is_active = true に戻すことと、承認待ち以外の行を
  --   承認待ちにすることは拒否する (本人の復帰・再申請は reactivate_own_membership・
  --   request_join_team が本人として更新するので、ここには掛からない)。
  IF TG_OP = 'UPDATE' AND v_caller IS NOT NULL AND NEW.user_id <> v_caller THEN
    IF NEW.is_active AND NOT OLD.is_active
       AND NOT (OLD.status = 'pending'::public.membership_status_type
                AND NEW.status = 'approved'::public.membership_status_type) THEN
      RAISE EXCEPTION 'only a pending membership can be approved by another user'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF NEW.status = 'pending'::public.membership_status_type
       AND OLD.status IS DISTINCT FROM 'pending'::public.membership_status_type THEN
      RAISE EXCEPTION 'another user cannot set a membership to pending'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.is_active THEN
    NEW.removed_at := NULL;
  ELSIF TG_OP = 'UPDATE' AND v_caller IS NOT NULL THEN
    IF OLD.is_active AND NOT NEW.is_active AND NEW.user_id <> v_caller THEN
      NEW.removed_at := now();
    ELSIF OLD.removed_at IS NOT NULL
          AND NEW.removed_at IS NULL
          AND NOT (NEW.status = 'pending'::public.membership_status_type AND NEW.is_active = false) THEN
      NEW.removed_at := OLD.removed_at;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;
