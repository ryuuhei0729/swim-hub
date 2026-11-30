-- =============================================================================
-- 保護者 (guardian) アカウントの auth.users 保護に電話番号の変更を足す
-- (総点検 2026-11-29 #335 所見7)
--
-- 20261129000000 の guardian_protect_credentials は email・encrypted_password・email_change と
-- 削除だけを止めていて、user_metadata (raw_user_meta_data) と phone の変更は通っていた。
--
-- 判断:
--   - phone / phone_change: 止める。共有アカウントに1人の保護者の個人の電話番号が紐付くと、
--     将来電話番号でのログインや SMS の MFA を有効にしたときに、その人だけが入れる・他の保護者が
--     締め出される状態を作れる。アプリ (web・mobile) に電話番号を書く処理は無い
--     (updateUser の呼び出しは email・password・Apple ログイン後の data.name だけ)。
--     email_change と同じく「空でない phone_change を書く更新」も止める
--   - raw_user_meta_data: 止めない。mobile の Apple ログイン (useAppleAuth.ts) はログイン直後に
--     updateUser({ data: { name } }) を呼んでおり、OAuth ログインで GoTrue がここを書き換えるかは
--     確かめていないので、止めるとログインの経路を壊すおそれがある。アプリはサインアップ後に
--     user_metadata を読んでいない (handle_new_user が users を作るときだけ) ので、ある保護者が
--     書き換えても他の保護者の画面には影響しない
--   - last_sign_in_at・raw_app_meta_data・トークン系の列など、メール・パスワード・電話番号以外の
--     列の更新は従来どおり通す (supabase/tests/35_guardian_credentials_and_storage.test.sql で
--     last_sign_in_at・raw_app_meta_data・raw_user_meta_data の更新が通ることを確認)
--
-- 関数の他の部分 (運用者向けの swimhub.allow_guardian_credential_change、削除の拒否) は変えない。
-- =============================================================================

CREATE OR REPLACE FUNCTION "public"."guardian_protect_credentials"()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
BEGIN
  IF current_setting('swimhub.allow_guardian_credential_change', true) = 'on' THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF NOT public.is_guardian_user(OLD.id) THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'guardian accounts cannot be deleted'
      USING ERRCODE = '42501',
            HINT = 'guardian_read_only';
  END IF;

  IF NEW.email IS DISTINCT FROM OLD.email
     OR NEW.encrypted_password IS DISTINCT FROM OLD.encrypted_password
     OR (NEW.email_change IS DISTINCT FROM OLD.email_change AND COALESCE(NEW.email_change, '') <> '')
     OR NEW.phone IS DISTINCT FROM OLD.phone
     OR (NEW.phone_change IS DISTINCT FROM OLD.phone_change AND COALESCE(NEW.phone_change, '') <> '')
  THEN
    RAISE EXCEPTION 'guardian account credentials cannot be changed'
      USING ERRCODE = '42501',
            HINT = 'guardian_read_only';
  END IF;

  RETURN NEW;
END;
$function$;
