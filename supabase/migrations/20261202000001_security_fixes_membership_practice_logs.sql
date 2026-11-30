-- =============================================================================
-- 11/28〜29 マージ分の総点検で見つかったセキュリティの穴 S1〜S5 を塞ぐ
--
--   S1 チームの作成者が、任意のユーザーを任意の role (guardian を含む) でチームに入れられた
--      → 他人を「書き込みも退会もできない保護者」にして締め出せた
--   S2 管理者に除名されたメンバーが、承認なしで自分を復帰できた (管理者は管理者のまま)
--   S3 replace_practice_logs で、チーム練習の作成者なら管理者でなくても (退会後でも)、
--      他のメンバーのログを全部消して書き換えられた
--   S4 Free プランの件数上限 (練習ログ1件あたりのタイム18件、記録1件あたりのスプリット3件) が
--      クライアントにしか無く、API を直接呼べば上限なく保存できた。上限は入力した人の Premium で決める
--   S5 自分の個人練習に他人名義のログを、ログに他人名義のタイムを、見えないはずの他人のタグを
--      付けられた
--
-- 番号について: 20261202000000 が本番に適用済みのため、それより後の番号にしている。
-- =============================================================================


-- =============================================================================
-- S1 / S2: team_memberships
-- =============================================================================

-- S2: 除名 (管理者が他のメンバーを非アクティブにした) を、自己退会と区別して記録する列
ALTER TABLE "public"."team_memberships"
  ADD COLUMN IF NOT EXISTS "removed_at" timestamp with time zone;

COMMENT ON COLUMN "public"."team_memberships"."removed_at" IS
  '管理者に除名された日時。自己退会では NULL のまま。除名された行は reactivate_own_membership で復帰できず、招待コードからの再申請 (承認待ち) になる。team_memberships_integrity_guard が自動で付ける';

-- S1: そのチームにメンバーシップが1件でもあるか。INSERT ポリシーから使う。
--   ポリシーの中で team_memberships 自身を引くと RLS (SELECT ポリシー) が掛かり、
--   保護者の行など見えない行を数え損ねるので SECURITY DEFINER にする。
CREATE OR REPLACE FUNCTION "public"."team_has_memberships"("p_team_id" "uuid")
RETURNS boolean
    LANGUAGE "sql"
    STABLE
    SECURITY DEFINER
    SET search_path = public
    AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.team_memberships tm WHERE tm.team_id = p_team_id
  );
$$;

REVOKE ALL ON FUNCTION "public"."team_has_memberships"("uuid") FROM PUBLIC;
REVOKE ALL ON FUNCTION "public"."team_has_memberships"("uuid") FROM "anon";
GRANT EXECUTE ON FUNCTION "public"."team_has_memberships"("uuid") TO "authenticated";
GRANT EXECUTE ON FUNCTION "public"."team_has_memberships"("uuid") TO "service_role";

-- S1: INSERT は「チームを作った本人が、まだ誰もいないチームに、自分を管理者として入れる」だけにする。
--   変更前は teams.created_by = 自分 だけを見ていて、user_id / role / status を自由に書けた。
--   アプリからの INSERT はチーム作成時 (packages/shared/api/teams/core.ts) の1か所だけで、この形を守っている。
--   参加申請は request_join_team (SECURITY DEFINER) が行うので、このポリシーは通らない。
DROP POLICY IF EXISTS "Users can insert team memberships" ON "public"."team_memberships";
CREATE POLICY "Users can insert team memberships" ON "public"."team_memberships"
FOR INSERT WITH CHECK (
  "user_id" = (SELECT "auth"."uid"())
  AND "role" = 'admin'
  AND "status" = 'approved'::"public"."membership_status_type"
  AND "is_active" = true
  AND "left_at" IS NULL
  AND EXISTS (
    SELECT 1
    FROM "public"."teams"
    WHERE "teams"."id" = "team_memberships"."team_id"
      AND "teams"."created_by" = (SELECT "auth"."uid"())
  )
  AND NOT "public"."team_has_memberships"("team_id")
);

-- S1 / S2: UPDATE から「チームの作成者」の枝を外す。
--   作成者が今も管理者なら is_team_admin で通る。外さないと、除名・降格・退会した作成者が
--   自分の行を管理者・現役に戻せる。本人の枝 (自己退会) は変えない。
DROP POLICY IF EXISTS "Users can update team memberships" ON "public"."team_memberships";
CREATE POLICY "Users can update team memberships" ON "public"."team_memberships"
FOR UPDATE
USING (
  "public"."is_team_admin"("team_id", (SELECT "auth"."uid"()))
  OR "user_id" = (SELECT "auth"."uid"())
)
WITH CHECK (
  "public"."is_team_admin"("team_id", (SELECT "auth"."uid"()))
  OR (
    "user_id" = (SELECT "auth"."uid"())
    AND "role" = 'user'
    AND "is_active" = false
    AND "status" = 'approved'::"public"."membership_status_type"
    AND "left_at" IS NOT NULL
    AND "public"."is_team_member"("team_id", (SELECT "auth"."uid"()))
  )
);

-- S2: DELETE からも「チームの作成者」の枝を外す (除名された作成者が他のメンバーの行を消せた)
DROP POLICY IF EXISTS "Users can delete team memberships" ON "public"."team_memberships";
CREATE POLICY "Users can delete team memberships" ON "public"."team_memberships"
FOR DELETE USING (
  "public"."is_team_admin"("team_id", (SELECT "auth"."uid"()))
);

-- S2: SELECT からも「チームの作成者」の枝を外す (除名・退会した作成者が、メンバー一覧を読み続けられた)。
--   アプリはメンバーシップの INSERT に .select() を付けていないので、チーム作成には要らない。
DROP POLICY IF EXISTS "Users can view team memberships" ON "public"."team_memberships";
CREATE POLICY "Users can view team memberships" ON "public"."team_memberships"
FOR SELECT USING (
  "user_id" = (SELECT "auth"."uid"())
  OR (
    "role" <> 'guardian'
    AND (
      "public"."is_team_admin"("team_id", (SELECT "auth"."uid"()))
      OR (
        "status" = 'approved'::"public"."membership_status_type"
        AND "is_active" = true
        AND "public"."is_team_member"("team_id", (SELECT "auth"."uid"()))
      )
    )
  )
);

-- S2: teams の SELECT の「作成者」の枝は、まだ誰もメンバーがいない作成直後だけにする
--   (createTeam の teams.insert().select() が自分の行を読み返すのに要る)。
--   除名・退会した作成者が、チームの情報と招待コードを読み続けられた。
DROP POLICY IF EXISTS "teams_select_members" ON "public"."teams";
CREATE POLICY "teams_select_members" ON "public"."teams"
FOR SELECT USING (
  ("created_by" = (SELECT "auth"."uid"()) AND NOT "public"."team_has_memberships"("id"))
  OR "public"."is_team_member"("id", (SELECT "auth"."uid"()))
  OR "public"."is_pending_team_member"("id", (SELECT "auth"."uid"()))
);

-- S2: teams の UPDATE からも「作成者」の枝を外す (除名された作成者がチーム名などを書き換えられた)
DROP POLICY IF EXISTS "teams_update_creator" ON "public"."teams";
CREATE POLICY "teams_update_creator" ON "public"."teams"
FOR UPDATE
USING ("public"."is_team_admin"("id", (SELECT "auth"."uid"())))
WITH CHECK ("public"."is_team_admin"("id", (SELECT "auth"."uid"())));

-- S1 / S2: 行ごとの整合性ガード
--   - team_id / user_id は書き換えさせない (管理者が既存行の user_id を書き換えると、
--     相手の同意なしにメンバーにできた)
--   - role = 'guardian' は、ログイン中の利用者 (auth.uid() がある) からは作らせない。
--     保護者アカウントは運用者が SQL (service_role / postgres) で作る。
--   - 他人が現役メンバーを非アクティブにしたら除名として removed_at を付ける。
--     クライアントは今までどおり is_active / left_at を書くだけでよい (ストアに出ている
--     古いアプリからの除名もここで拾える)。
--   - 本人の操作で removed_at を消せるのは、招待コードからの再申請 (承認待ちに戻す) のときだけ
--   - 現役に戻ったら (管理者が除名した人を直接戻した、再申請が承認された) removed_at を消す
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

COMMENT ON FUNCTION "public"."team_memberships_integrity_guard"() IS
  'team_memberships の team_id / user_id の書き換えと、利用者による guardian 行の作成を拒否し、除名 (他人による非アクティブ化) を removed_at に記録する';

REVOKE ALL ON FUNCTION "public"."team_memberships_integrity_guard"() FROM PUBLIC;
REVOKE ALL ON FUNCTION "public"."team_memberships_integrity_guard"() FROM "anon";
REVOKE ALL ON FUNCTION "public"."team_memberships_integrity_guard"() FROM "authenticated";

DROP TRIGGER IF EXISTS "team_memberships_integrity_guard" ON "public"."team_memberships";
CREATE TRIGGER "team_memberships_integrity_guard"
  BEFORE INSERT OR UPDATE ON "public"."team_memberships"
  FOR EACH ROW EXECUTE FUNCTION "public"."team_memberships_integrity_guard"();

-- S2: 除名された行は自分で復帰できない (招待コードから申請し、管理者の承認を待つ)
CREATE OR REPLACE FUNCTION public.reactivate_own_membership(p_team_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_caller uuid;
  v_existing public.team_memberships%ROWTYPE;
  v_membership public.team_memberships%ROWTYPE;
  v_today date := current_date;
BEGIN
  v_caller := auth.uid();

  IF v_caller IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', '認証が必要です');
  END IF;

  SELECT * INTO v_existing
  FROM public.team_memberships tm
  WHERE tm.team_id = p_team_id
    AND tm.user_id = v_caller;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'メンバーシップが見つかりません');
  END IF;

  -- 「過去に承認され (approved)、現在は非アクティブ (is_active=false) で、自分で退会した
  -- (left_at が記録済みで removed_at が無い)」行のみ再アクティブ化を許可する。
  -- pending 行は left_at が常に NULL のため弾かれる (= 承認スキップ不可)。
  -- 管理者に除名された行 (removed_at あり) も弾く。復帰は招待コードからの再申請で、管理者の承認が要る。
  IF v_existing.removed_at IS NOT NULL THEN
    RETURN jsonb_build_object('success', false, 'error', '管理者によってチームから外されたため、招待コードから参加を申請してください');
  END IF;

  IF NOT (
    v_existing.status = 'approved'
    AND v_existing.is_active = false
    AND v_existing.left_at IS NOT NULL
  ) THEN
    RETURN jsonb_build_object('success', false, 'error', '再アクティブ化できるメンバーシップではありません');
  END IF;

  UPDATE public.team_memberships
  SET status = 'approved',
      is_active = true,
      joined_at = v_today,
      left_at = NULL
  WHERE id = v_existing.id
  RETURNING * INTO v_membership;

  RETURN jsonb_build_object('success', true, 'membership', to_jsonb(v_membership));

EXCEPTION
  WHEN OTHERS THEN
    -- SQLERRM をそのままクライアントに返すと内部実装の詳細が漏えいするため、
    -- 汎用メッセージのみ返し、詳細はサーバーログ (RAISE WARNING) に残す
    RAISE WARNING 'reactivate_own_membership failed: %', SQLERRM;
    RETURN jsonb_build_object('success', false, 'error', '処理中にエラーが発生しました');
END;
$function$;

-- S2: 招待コードからの参加。除名された行は即時復帰させず、一般メンバーとして承認待ちに戻す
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
          OR (v_existing.status = 'approved' AND v_existing.is_active = false AND v_existing.removed_at IS NOT NULL) THEN
      -- 拒否された / 管理者に除名された場合は、一般メンバーとして再申請（pending に戻す）。
      -- 除名前の role (admin など) は引き継がない。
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

    ELSIF v_existing.status = 'approved' AND v_existing.is_active = false THEN
      -- 自分で退会したメンバーが招待コードを使って再加入 = 再アクティブ化。
      -- 招待コードの提示により参加意思を再確認済みのため即時反映する
      -- （reactivate_own_membership と異なり left_at の状態は問わない。
      --   join() は常に招待コードの正当性検証を経ているため安全）。
      UPDATE public.team_memberships
      SET status = 'approved',
          is_active = true,
          joined_at = v_today,
          left_at = NULL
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


-- S2: 招待コードを返す RPC は、現役のメンバーか承認待ちの人だけにする。
--   変更前は「自分のメンバーシップの行があるか」しか見ておらず、除名・退会・拒否された人
--   (除名された作成者を含む) も招待コードを取れた。teams の SELECT を絞った意味が無くなるため
CREATE OR REPLACE FUNCTION public.get_invite_code_by_team_id(p_team_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_invite_code text;
BEGIN
  -- 認証チェック
  IF (SELECT "auth"."uid"()) IS NULL THEN
    RAISE EXCEPTION '認証が必要です';
  END IF;

  -- 現役のメンバーか、承認待ちであること (除名・退会・拒否された人には返さない)
  IF NOT EXISTS (
    SELECT 1
    FROM public.team_memberships tm
    WHERE tm.team_id = p_team_id
      AND tm.user_id = (SELECT "auth"."uid"())
      AND (tm.is_active OR tm.status = 'pending'::public.membership_status_type)
  ) THEN
    RAISE EXCEPTION 'チームへのアクセス権限がありません';
  END IF;

  -- 招待コードを取得
  SELECT t.invite_code INTO v_invite_code
  FROM public.teams t
  WHERE t.id = p_team_id
  LIMIT 1;

  RETURN v_invite_code;
END;
$function$;


-- =============================================================================
-- S5: 練習ログ・タイム・タグの持ち主
-- =============================================================================

-- (a) 個人練習: 練習の持ち主が、自分名義のログだけを書ける (他人名義のログを入れられた)
-- (c) 管理者の代理: 保護者アカウント名義のログは作らせない (保護者は自分で消せない)
CREATE OR REPLACE FUNCTION "public"."can_write_practice_log"("p_practice_id" "uuid", "p_log_user_id" "uuid")
RETURNS boolean
    LANGUAGE "sql"
    STABLE
    SECURITY DEFINER
    SET search_path = public
    AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.practices p
    WHERE p.id = p_practice_id
      AND (
        -- (a) 個人練習: 練習の持ち主の、自分名義のログ
        (
          p.team_id IS NULL
          AND p.user_id = (SELECT auth.uid())
          AND p_log_user_id = (SELECT auth.uid())
        )
        OR
        -- (b) チーム練習: 自分のログ
        (
          p.team_id IS NOT NULL
          AND p_log_user_id = (SELECT auth.uid())
          AND public.is_team_member(p.team_id, (SELECT auth.uid()))
        )
        OR
        -- (c) チーム練習: 管理者による代理 (保護者アカウント名義は除く)
        (
          p.team_id IS NOT NULL
          AND public.is_team_admin(p.team_id, (SELECT auth.uid()))
          AND public.is_team_member(p.team_id, p_log_user_id)
          AND NOT public.is_guardian_user(p_log_user_id)
        )
      )
  );
$$;

-- タイム: 書ける練習ログであることに加え、タイムの持ち主 = ログの持ち主
DROP POLICY IF EXISTS "Practice times insert policy" ON public.practice_times;
CREATE POLICY "Practice times insert policy" ON public.practice_times
FOR INSERT WITH CHECK (
  EXISTS (
    SELECT 1 FROM public.practice_logs pl
    WHERE pl.id = practice_times.practice_log_id
      AND pl.user_id = practice_times.user_id
      AND public.can_write_practice_log(pl.practice_id, pl.user_id)
  )
);

DROP POLICY IF EXISTS "Practice times update policy" ON public.practice_times;
CREATE POLICY "Practice times update policy" ON public.practice_times
FOR UPDATE
USING (
  EXISTS (
    SELECT 1 FROM public.practice_logs pl
    WHERE pl.id = practice_times.practice_log_id
      AND public.can_write_practice_log(pl.practice_id, pl.user_id)
  )
)
WITH CHECK (
  EXISTS (
    SELECT 1 FROM public.practice_logs pl
    WHERE pl.id = practice_times.practice_log_id
      AND pl.user_id = practice_times.user_id
      AND public.can_write_practice_log(pl.practice_id, pl.user_id)
  )
);

-- タグ: 書ける練習ログであることに加え、そのログに付けてよいタグであること。
--   付けてよい = 次のどれか
--     - 呼び出し元のタグ
--     - ログの持ち主のタグ
--     - チーム練習のログなら、そのチームのメンバー (元メンバーを含む) のタグ
--     - 呼び出し元から既に見えるタグ (practice_tags の SELECT ポリシーと同じ: 所属チームの練習で使われているタグ)
--   どのチームとも関係ない他人のタグ (見えないはずのタグ) を付けて、チームのメンバーに見せることを防ぐ。
--   「チームのメンバーのタグ」を通すのは、管理者が一括入力で付けた管理者のタグの付いた自分のログを、
--   メンバーが保存し直す (タグを消してから入れ直す) 操作を壊さないため。消した時点でそのタグが
--   チームで使われていなくなっても、持ち主がチームのメンバーなら付け直せる。
--   ポリシーの中で practice_tags を直接引くと、practice_tags の SELECT ポリシーが practice_log_tags を
--   引き返すため「infinite recursion detected in policy」になる。SECURITY DEFINER の関数で判定する。
CREATE OR REPLACE FUNCTION "public"."can_attach_practice_tag"("p_tag_id" "uuid", "p_practice_log_id" "uuid")
RETURNS boolean
    LANGUAGE "sql"
    STABLE
    SECURITY DEFINER
    SET search_path = public
    AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.practice_tags t
      CROSS JOIN public.practice_logs pl
      JOIN public.practices p ON p.id = pl.practice_id
     WHERE t.id = p_tag_id
       AND pl.id = p_practice_log_id
       AND (
         t.user_id = (SELECT auth.uid())
         OR t.user_id = pl.user_id
         OR (
           p.team_id IS NOT NULL
           AND EXISTS (
             SELECT 1 FROM public.team_memberships tm
              WHERE tm.team_id = p.team_id AND tm.user_id = t.user_id
           )
         )
         OR EXISTS (
           SELECT 1
             FROM public.practice_log_tags plt
             JOIN public.practice_logs pl2 ON pl2.id = plt.practice_log_id
             JOIN public.practices p2 ON p2.id = pl2.practice_id
            WHERE plt.practice_tag_id = t.id
              AND p2.team_id IS NOT NULL
              AND public.is_team_member(p2.team_id, (SELECT auth.uid()))
         )
       )
  );
$$;

COMMENT ON FUNCTION "public"."can_attach_practice_tag"("uuid", "uuid") IS
  'そのタグをその練習ログに付けてよいか (呼び出し元・ログの持ち主・練習のチームのメンバーのタグ、または呼び出し元から既に見えるタグ)。practice_log_tags の書き込みポリシーから使う';

REVOKE ALL ON FUNCTION "public"."can_attach_practice_tag"("uuid", "uuid") FROM PUBLIC;
REVOKE ALL ON FUNCTION "public"."can_attach_practice_tag"("uuid", "uuid") FROM "anon";
GRANT EXECUTE ON FUNCTION "public"."can_attach_practice_tag"("uuid", "uuid") TO "authenticated";
GRANT EXECUTE ON FUNCTION "public"."can_attach_practice_tag"("uuid", "uuid") TO "service_role";

DROP POLICY IF EXISTS "Practice log tags insert policy" ON public.practice_log_tags;
CREATE POLICY "Practice log tags insert policy" ON public.practice_log_tags
FOR INSERT WITH CHECK (
  EXISTS (
    SELECT 1 FROM public.practice_logs pl
    WHERE pl.id = practice_log_tags.practice_log_id
      AND public.can_write_practice_log(pl.practice_id, pl.user_id)
  )
  AND public.can_attach_practice_tag(practice_log_tags.practice_tag_id, practice_log_tags.practice_log_id)
);

DROP POLICY IF EXISTS "Practice log tags update policy" ON public.practice_log_tags;
CREATE POLICY "Practice log tags update policy" ON public.practice_log_tags
FOR UPDATE
USING (
  EXISTS (
    SELECT 1 FROM public.practice_logs pl
    WHERE pl.id = practice_log_tags.practice_log_id
      AND public.can_write_practice_log(pl.practice_id, pl.user_id)
  )
)
WITH CHECK (
  EXISTS (
    SELECT 1 FROM public.practice_logs pl
    WHERE pl.id = practice_log_tags.practice_log_id
      AND public.can_write_practice_log(pl.practice_id, pl.user_id)
  )
  AND public.can_attach_practice_tag(practice_log_tags.practice_tag_id, practice_log_tags.practice_log_id)
);


-- =============================================================================
-- S3: replace_practice_logs
--   - チーム練習を書き換えられるのは、そのチームの現役の管理者だけ (作成者というだけでは不可)
--   - 個人練習で消すのは自分のログだけ (チーム削除で個人練習になった元チーム練習には
--     他のメンバーのログが残っている)
--   - 保護者アカウント名義のログは作らない
--   - タグは「自分のタグ・ログの持ち主のタグ・チームのメンバーのタグ・同じチームの練習で使われているタグ」だけ
--   - 入れ直しで、Free の件数上限の免除 (Premium の人が入れた19件以上のタイム) を失わない
-- 本体は 20261202000000 の定義から、上の5点だけを変えている。
-- =============================================================================
CREATE OR REPLACE FUNCTION public.replace_practice_logs(p_practice_id uuid, p_logs_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_log_data jsonb;
  v_practice_log_id uuid;
  v_time_data jsonb;
  v_tag_id uuid;
  v_result jsonb;
  v_error_message text;
  v_index integer := 0;
  v_swim_category "public"."swim_category_enum";
  -- 認可用
  v_caller uuid;
  v_practice_owner uuid;
  v_practice_team_id uuid;
  v_target_user_id uuid;
  v_authorized boolean;
  -- W-1: 挿入したログIDを insert ループ順に蓄積し、成功レスポンスで返す
  v_log_ids uuid[] := ARRAY[]::uuid[];
  -- S4: 入れ直しで免除 (Free の件数上限を超えて正当に持てた件数) を失わないための控え。
  --   ユーザーごとに、消す前のログの「免除の件数」と「今のタイムの件数」の大きい方
  v_time_allowance jsonb := '{}'::jsonb;
  v_allowed integer;
BEGIN
  -- トランザクション開始（関数全体が自動的にトランザクション内で実行される）

  -- ===========================================================================
  -- 認可ガード (DELETE より前に必ず実施。SECURITY DEFINER のため RLS は効かない)
  -- ===========================================================================
  v_caller := auth.uid();

  -- 未認証 (anon) は拒否。anon への GRANT は剥奪済みだが二重防御。
  IF v_caller IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'authentication required'
    );
  END IF;

  -- 対象 practice を引く
  SELECT p.user_id, p.team_id
    INTO v_practice_owner, v_practice_team_id
    FROM public.practices p
   WHERE p.id = p_practice_id;

  -- 存在しない practice は拒否 (情報漏洩を避けるため一般的なメッセージ)
  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'practice not found or not authorized'
    );
  END IF;

  -- (a) 個人練習 (team_id IS NULL): 呼び出し元が所有者であること
  -- (b) チーム練習 (team_id IS NOT NULL): 呼び出し元がその team の active admin であること。
  --     チーム練習の作成者というだけでは書き換えられない (他人のログを全件消してしまうため)。
  --     20261130000000 の RLS (他人のログは管理者しか書けない) と揃える。
  IF v_practice_team_id IS NULL THEN
    v_authorized := (v_practice_owner = v_caller);
  ELSE
    v_authorized := public.is_team_admin(v_practice_team_id, v_caller) IS TRUE;
  END IF;

  IF NOT v_authorized THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'not authorized to modify this practice'
    );
  END IF;

  -- 入力データのバリデーション
  -- 1. p_logs_dataが配列であることを確認
  IF jsonb_typeof(p_logs_data) != 'array' THEN
    v_result := jsonb_build_object(
      'success', false,
      'error', 'p_logs_data must be a JSON array',
      'field', 'p_logs_data',
      'index', -1
    );
    RETURN v_result;
  END IF;

  -- 2. 配列が空でないことを確認
  IF jsonb_array_length(p_logs_data) = 0 THEN
    v_result := jsonb_build_object(
      'success', false,
      'error', 'p_logs_data must be a non-empty array',
      'field', 'p_logs_data',
      'index', -1
    );
    RETURN v_result;
  END IF;

  -- ===========================================================================
  -- p_logs_data の各 user_id が「許可された対象」であることを事前検証。
  -- DELETE より前に全件チェックし、1件でも不正なら DELETE に到達させない。
  --   個人練習: 本人 (= 所有者) のみ。
  --   チーム練習: その team の active メンバーのみ (保護者アカウントは除く)。
  -- タグも同じく DELETE より前に検証する (DELETE の CASCADE で既存の付与が消えた後では、
  -- 「同じチームの練習で使われているタグ」を判定できないため)。
  -- ===========================================================================
  v_index := 0;
  FOR v_log_data IN SELECT * FROM jsonb_array_elements(p_logs_data)
  LOOP
    -- user_id の存在・型・UUID 検証 (後段ループと同じ規約)
    IF v_log_data->'user_id' IS NULL THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'user_id is required',
        'field', 'user_id',
        'index', v_index
      );
    END IF;

    IF jsonb_typeof(v_log_data->'user_id') != 'string' THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'user_id must be a string',
        'field', 'user_id',
        'index', v_index
      );
    END IF;

    BEGIN
      v_target_user_id := (v_log_data->>'user_id')::uuid;
    EXCEPTION
      WHEN OTHERS THEN
        RETURN jsonb_build_object(
          'success', false,
          'error', 'user_id must be a valid UUID',
          'field', 'user_id',
          'index', v_index
        );
    END;

    IF v_practice_team_id IS NULL THEN
      -- 個人練習: 本人のみ許可
      IF v_target_user_id <> v_practice_owner THEN
        RETURN jsonb_build_object(
          'success', false,
          'error', 'not authorized: user_id is not allowed for this practice',
          'field', 'user_id',
          'index', v_index
        );
      END IF;
    ELSE
      -- チーム練習: その team の active メンバーのみ許可 (保護者アカウントは除く)
      IF NOT EXISTS (
        SELECT 1
          FROM public.team_memberships tm
         WHERE tm.team_id = v_practice_team_id
           AND tm.user_id = v_target_user_id
           AND tm.is_active = true
           AND tm.role <> 'guardian'
      ) OR public.is_guardian_user(v_target_user_id) THEN
        RETURN jsonb_build_object(
          'success', false,
          'error', 'not authorized: user_id is not an active member of the team',
          'field', 'user_id',
          'index', v_index
        );
      END IF;
    END IF;

    -- タグ: 呼び出し元のタグ / ログの持ち主のタグ / チームのメンバー (元メンバーを含む) のタグ /
    -- 同じチームの練習で既に使われているタグ のみ (practice_log_tags の RLS の can_attach_practice_tag と同じ考え方)
    IF v_log_data->'tag_ids' IS NOT NULL AND jsonb_typeof(v_log_data->'tag_ids') = 'array' THEN
      FOR v_tag_id IN SELECT value::uuid FROM jsonb_array_elements_text(v_log_data->'tag_ids')
      LOOP
        IF NOT EXISTS (
          SELECT 1
            FROM public.practice_tags t
           WHERE t.id = v_tag_id
             AND (
               t.user_id = v_caller
               OR t.user_id = v_target_user_id
               OR (
                 v_practice_team_id IS NOT NULL
                 AND EXISTS (
                   SELECT 1 FROM public.team_memberships tm
                    WHERE tm.team_id = v_practice_team_id AND tm.user_id = t.user_id
                 )
               )
               OR (
                 v_practice_team_id IS NOT NULL
                 AND EXISTS (
                   SELECT 1
                     FROM public.practice_log_tags plt
                     JOIN public.practice_logs pl ON pl.id = plt.practice_log_id
                     JOIN public.practices p2 ON p2.id = pl.practice_id
                    WHERE plt.practice_tag_id = t.id
                      AND p2.team_id = v_practice_team_id
                 )
               )
             )
        ) THEN
          RETURN jsonb_build_object(
            'success', false,
            'error', 'not authorized: tag is not allowed for this log',
            'field', 'tag_ids',
            'index', v_index
          );
        END IF;
      END LOOP;
    END IF;

    v_index := v_index + 1;
  END LOOP;

  -- S4: 消す前に、ユーザーごとに正当に持てていたタイムの件数を控える (Free の上限 18 を超えるものだけ)。
  --   ログを消して新しい ID で入れ直すと、ログの ID に付いた免除も CASCADE で消える。控えないと、
  --   Premium の人が入れた19件以上のログがある練習を、Free の管理者が一括入力で保存し直せなくなる
  SELECT COALESCE(jsonb_object_agg(a.user_id, a.allowed), '{}'::jsonb)
    INTO v_time_allowance
    FROM (
      SELECT pl.user_id,
             max(GREATEST(
               COALESCE(e.allowed_count, 0),
               (SELECT count(*) FROM public.practice_times pt WHERE pt.practice_log_id = pl.id)
             ))::integer AS allowed
        FROM public.practice_logs pl
        LEFT JOIN public.practice_log_time_limit_exemptions e ON e.practice_log_id = pl.id
       WHERE pl.practice_id = p_practice_id
         AND (v_practice_team_id IS NOT NULL OR pl.user_id = v_caller)
       GROUP BY pl.user_id
    ) a
   WHERE a.allowed > 18;

  -- 既存のpractice_logsと関連データを削除
  -- CASCADEにより、practice_timesとpractice_log_tagsも自動削除される。
  -- 個人練習では自分のログだけを消す (元チーム練習に残っている他のメンバーのログは触らない)。
  DELETE FROM practice_logs
  WHERE practice_id = p_practice_id
    AND (v_practice_team_id IS NOT NULL OR user_id = v_caller);

  -- 新しいログデータを挿入
  v_index := 0;
  FOR v_log_data IN SELECT * FROM jsonb_array_elements(p_logs_data)
  LOOP
    -- 各エントリのバリデーション
    -- user_idの存在と型チェック
    IF v_log_data->'user_id' IS NULL THEN
      v_result := jsonb_build_object(
        'success', false,
        'error', 'user_id is required',
        'field', 'user_id',
        'index', v_index
      );
      RETURN v_result;
    END IF;

    IF jsonb_typeof(v_log_data->'user_id') != 'string' THEN
      v_result := jsonb_build_object(
        'success', false,
        'error', 'user_id must be a string',
        'field', 'user_id',
        'index', v_index
      );
      RETURN v_result;
    END IF;

    -- user_idがUUIDに変換可能か確認
    BEGIN
      PERFORM (v_log_data->>'user_id')::uuid;
    EXCEPTION
      WHEN OTHERS THEN
        v_result := jsonb_build_object(
          'success', false,
          'error', 'user_id must be a valid UUID',
          'field', 'user_id',
          'index', v_index
        );
        RETURN v_result;
    END;

    -- styleの存在と型チェック
    IF v_log_data->'style' IS NULL THEN
      v_result := jsonb_build_object(
        'success', false,
        'error', 'style is required',
        'field', 'style',
        'index', v_index
      );
      RETURN v_result;
    END IF;

    IF jsonb_typeof(v_log_data->'style') != 'string' THEN
      v_result := jsonb_build_object(
        'success', false,
        'error', 'style must be a string',
        'field', 'style',
        'index', v_index
      );
      RETURN v_result;
    END IF;

    -- swim_categoryのバリデーション（オプショナル、デフォルト'Swim'）
    IF v_log_data->'swim_category' IS NULL THEN
      v_swim_category := 'Swim';
    ELSIF jsonb_typeof(v_log_data->'swim_category') != 'string' THEN
      v_result := jsonb_build_object(
        'success', false,
        'error', 'swim_category must be a string',
        'field', 'swim_category',
        'index', v_index
      );
      RETURN v_result;
    ELSE
      -- enum値の検証
      IF v_log_data->>'swim_category' NOT IN ('Swim', 'Pull', 'Kick') THEN
        v_result := jsonb_build_object(
          'success', false,
          'error', 'swim_category must be one of: Swim, Pull, Kick',
          'field', 'swim_category',
          'index', v_index
        );
        RETURN v_result;
      END IF;
      v_swim_category := (v_log_data->>'swim_category')::"public"."swim_category_enum";
    END IF;

    -- rep_countの存在と型チェック
    IF v_log_data->'rep_count' IS NULL THEN
      v_result := jsonb_build_object(
        'success', false,
        'error', 'rep_count is required',
        'field', 'rep_count',
        'index', v_index
      );
      RETURN v_result;
    END IF;

    IF jsonb_typeof(v_log_data->'rep_count') NOT IN ('number', 'string') THEN
      v_result := jsonb_build_object(
        'success', false,
        'error', 'rep_count must be a number or numeric string',
        'field', 'rep_count',
        'index', v_index
      );
      RETURN v_result;
    END IF;

    -- rep_countが整数に変換可能か確認
    BEGIN
      PERFORM (v_log_data->>'rep_count')::integer;
    EXCEPTION
      WHEN OTHERS THEN
        v_result := jsonb_build_object(
          'success', false,
          'error', 'rep_count must be a valid integer',
          'field', 'rep_count',
          'index', v_index
        );
        RETURN v_result;
    END;

    -- set_countの存在と型チェック
    IF v_log_data->'set_count' IS NULL THEN
      v_result := jsonb_build_object(
        'success', false,
        'error', 'set_count is required',
        'field', 'set_count',
        'index', v_index
      );
      RETURN v_result;
    END IF;

    IF jsonb_typeof(v_log_data->'set_count') NOT IN ('number', 'string') THEN
      v_result := jsonb_build_object(
        'success', false,
        'error', 'set_count must be a number or numeric string',
        'field', 'set_count',
        'index', v_index
      );
      RETURN v_result;
    END IF;

    -- set_countが整数に変換可能か確認
    BEGIN
      PERFORM (v_log_data->>'set_count')::integer;
    EXCEPTION
      WHEN OTHERS THEN
        v_result := jsonb_build_object(
          'success', false,
          'error', 'set_count must be a valid integer',
          'field', 'set_count',
          'index', v_index
        );
        RETURN v_result;
    END;

    -- distanceの存在と型チェック
    IF v_log_data->'distance' IS NULL THEN
      v_result := jsonb_build_object(
        'success', false,
        'error', 'distance is required',
        'field', 'distance',
        'index', v_index
      );
      RETURN v_result;
    END IF;

    IF jsonb_typeof(v_log_data->'distance') NOT IN ('number', 'string') THEN
      v_result := jsonb_build_object(
        'success', false,
        'error', 'distance must be a number or numeric string',
        'field', 'distance',
        'index', v_index
      );
      RETURN v_result;
    END IF;

    -- distanceが整数に変換可能か確認
    BEGIN
      PERFORM (v_log_data->>'distance')::integer;
    EXCEPTION
      WHEN OTHERS THEN
        v_result := jsonb_build_object(
          'success', false,
          'error', 'distance must be a valid integer',
          'field', 'distance',
          'index', v_index
        );
        RETURN v_result;
    END;

    -- practice_logsを挿入
    -- 修正10: circle (サークルタイム / 総秒数) を追加。任意フィールドのため NULL 安全に変換。
    INSERT INTO practice_logs (
      practice_id,
      user_id,
      style,
      swim_category,
      rep_count,
      set_count,
      distance,
      circle,
      note
    ) VALUES (
      p_practice_id,
      (v_log_data->>'user_id')::uuid,
      v_log_data->>'style',
      v_swim_category,
      (v_log_data->>'rep_count')::integer,
      (v_log_data->>'set_count')::integer,
      (v_log_data->>'distance')::integer,
      CASE
        WHEN v_log_data->'circle' IS NULL OR jsonb_typeof(v_log_data->'circle') = 'null'
          THEN NULL
        ELSE (v_log_data->>'circle')::numeric
      END,
      NULLIF(v_log_data->>'note', '')
    )
    RETURNING id INTO v_practice_log_id;

    -- S4: 消す前にこのユーザーが正当に持てていた件数を、新しいログの免除として引き継ぐ
    v_allowed := (v_time_allowance ->> (v_log_data->>'user_id'))::integer;
    IF v_allowed IS NOT NULL THEN
      INSERT INTO public.practice_log_time_limit_exemptions (practice_log_id, allowed_count)
      VALUES (v_practice_log_id, v_allowed)
      ON CONFLICT (practice_log_id) DO UPDATE
        SET allowed_count = GREATEST(practice_log_time_limit_exemptions.allowed_count, EXCLUDED.allowed_count),
            updated_at = now();
    END IF;

    -- W-1: 挿入したログIDを insert ループ順に蓄積 (= p_logs_data の順)。
    -- Web の index 突合はこの順序に依存する。
    v_log_ids := array_append(v_log_ids, v_practice_log_id);

    -- practice_timesを挿入（存在する場合）
    IF v_log_data->'practice_times' IS NOT NULL AND jsonb_array_length(v_log_data->'practice_times') > 0 THEN
      FOR v_time_data IN SELECT * FROM jsonb_array_elements(v_log_data->'practice_times')
      LOOP
        INSERT INTO practice_times (
          practice_log_id,
          user_id,
          set_number,
          rep_number,
          time
        ) VALUES (
          v_practice_log_id,
          (v_log_data->>'user_id')::uuid,
          (v_time_data->>'set_number')::integer,
          (v_time_data->>'rep_number')::integer,
          (v_time_data->>'time')::numeric
        );
      END LOOP;
    END IF;

    -- practice_log_tagsを挿入（存在する場合。タグは事前検証済み）
    IF v_log_data->'tag_ids' IS NOT NULL AND jsonb_array_length(v_log_data->'tag_ids') > 0 THEN
      FOR v_tag_id IN SELECT value::uuid FROM jsonb_array_elements_text(v_log_data->'tag_ids')
      LOOP
        INSERT INTO practice_log_tags (
          practice_log_id,
          practice_tag_id
        ) VALUES (
          v_practice_log_id,
          v_tag_id
        );
      END LOOP;
    END IF;

    -- インデックスをインクリメント
    v_index := v_index + 1;
  END LOOP;

  -- 成功レスポンスを返す
  -- W-1: log_ids を追加 (既存 success / message は維持: success だけ見る経路は不変)。
  v_result := jsonb_build_object(
    'success', true,
    'message', '練習ログを正常に保存しました',
    'log_ids', to_jsonb(v_log_ids)
  );

  RETURN v_result;

EXCEPTION
  WHEN OTHERS THEN
    -- エラーが発生した場合、ロールバックされ、エラーレスポンスを返す
    v_error_message := SQLERRM;
    v_result := jsonb_build_object(
      'success', false,
      'error', v_error_message
    );
    RETURN v_result;
END;
$function$;


-- =============================================================================
-- S4: Free プランの件数上限をサーバー側でも守る
--   - 練習ログ1件あたりのタイム: 18件 (packages/shared/constants/premium.ts の PRACTICE_TIMES_PER_LOG)
--   - 記録1件あたりのスプリット: 3件 (SPLIT_TIMES_PER_RECORD)。クライアント (countBillableSplitTimes) と同じく、
--     種目距離と同じ距離のスプリット (ゴール) は数えない
--   上限は「入力した人 (auth.uid()) が Premium か」で決める。持ち主が誰か (本人か、管理者の代理入力か) は問わない。
--   - Free の管理者は、メンバーの代理入力でも上限まで。Premium の管理者は代理入力も無制限
--   - service_role / postgres (auth.uid() が無い) は止めない
--   - Premium の人が上限を超えて入れたログ・記録 (と、この migration の時点で既に超えていたもの) は、
--     免除の表に「許した件数」を記録し、以後は Free の人 (持ち主本人や Free の管理者) でもその件数までなら
--     保存し直せる。クライアントのタイム・スプリットの保存は「消してから入れる」を別々のリクエストで送るため、
--     入れ直しを止めると既存のデータが消えてしまう (ストアに出ている古いアプリも同じ)
--   - 免除の表は RLS 有効・ポリシー無しで、利用者からは読み書きできない (トリガだけが書く)
--   - 記録の種目を変えると、ゴールの距離が変わって元のゴールが数えに入る。その結果 Free の入力者で
--     上限を超える書き換えも止める (止めないと、次の入れ直しでスプリットが消える)
--   Premium の判定は shared の checkIsPremium と reserve_user_daily_usage と同じ条件。
-- =============================================================================
CREATE OR REPLACE FUNCTION "public"."is_premium_user"("p_user_id" "uuid")
RETURNS boolean
    LANGUAGE "sql"
    STABLE
    SECURITY DEFINER
    SET search_path = public
    AS $$
  SELECT COALESCE((
    SELECT us.plan = 'premium'
       AND us.status IN ('active', 'trialing')
       AND (us.premium_expires_at IS NULL OR us.premium_expires_at > now())
      FROM public.user_subscriptions us
     WHERE us.id = p_user_id
  ), false);
$$;

COMMENT ON FUNCTION "public"."is_premium_user"("uuid") IS
  'Premium か (plan = premium かつ status が active / trialing かつ期限内)。shared の checkIsPremium と同じ条件。他人のプランが分からないよう、利用者には実行権限を与えない';

REVOKE ALL ON FUNCTION "public"."is_premium_user"("uuid") FROM PUBLIC;
REVOKE ALL ON FUNCTION "public"."is_premium_user"("uuid") FROM "anon";
REVOKE ALL ON FUNCTION "public"."is_premium_user"("uuid") FROM "authenticated";
GRANT EXECUTE ON FUNCTION "public"."is_premium_user"("uuid") TO "service_role";

-- 免除の表
CREATE TABLE IF NOT EXISTS "public"."practice_log_time_limit_exemptions" (
  "practice_log_id" uuid PRIMARY KEY REFERENCES "public"."practice_logs"("id") ON DELETE CASCADE,
  "allowed_count" integer NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);
COMMENT ON TABLE "public"."practice_log_time_limit_exemptions" IS
  'Free のタイム件数上限 (18件/ログ) を超える件数を Premium の人が入れた練習ログ。allowed_count まで Free の人も入れ直せる。enforce_free_practice_times_limit だけが書く';

CREATE TABLE IF NOT EXISTS "public"."record_split_limit_exemptions" (
  "record_id" uuid PRIMARY KEY REFERENCES "public"."records"("id") ON DELETE CASCADE,
  "allowed_count" integer NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);
COMMENT ON TABLE "public"."record_split_limit_exemptions" IS
  'Free のスプリット件数上限 (3件/記録、ゴールを除く) を超える件数を Premium の人が入れた記録。allowed_count (ゴールを除く) まで Free の人も入れ直せる。enforce_free_split_times_limit だけが書く';

ALTER TABLE "public"."practice_log_time_limit_exemptions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."record_split_limit_exemptions" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE "public"."practice_log_time_limit_exemptions" FROM "anon", "authenticated";
REVOKE ALL ON TABLE "public"."record_split_limit_exemptions" FROM "anon", "authenticated";
GRANT ALL ON TABLE "public"."practice_log_time_limit_exemptions" TO "service_role";
GRANT ALL ON TABLE "public"."record_split_limit_exemptions" TO "service_role";

-- public の全テーブルに保護者アカウントの書き込み拒否を付ける約束 (20261129000000、pgTAP 25 が検査)
CREATE OR REPLACE TRIGGER "guardian_read_only_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "public"."practice_log_time_limit_exemptions"
  FOR EACH STATEMENT EXECUTE FUNCTION "public"."guardian_read_only_guard"();
CREATE OR REPLACE TRIGGER "guardian_read_only_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "public"."record_split_limit_exemptions"
  FOR EACH STATEMENT EXECUTE FUNCTION "public"."guardian_read_only_guard"();

-- 既に上限を超えているログ・記録は、今の件数まで免除する (Premium だった期間の入力や代理入力を、入れ直しで失わないため)
INSERT INTO "public"."practice_log_time_limit_exemptions" ("practice_log_id", "allowed_count")
SELECT pl.id, c.n
  FROM public.practice_logs pl
  CROSS JOIN LATERAL (SELECT count(*)::integer AS n FROM public.practice_times pt WHERE pt.practice_log_id = pl.id) c
 WHERE c.n > 18
ON CONFLICT ("practice_log_id") DO NOTHING;

INSERT INTO "public"."record_split_limit_exemptions" ("record_id", "allowed_count")
SELECT r.id, c.n
  FROM public.records r
  JOIN public.styles s ON s.id = r.style_id
  CROSS JOIN LATERAL (
    SELECT count(*)::integer AS n FROM public.split_times st
     WHERE st.record_id = r.id AND st.distance <> s.distance
  ) c
 WHERE c.n > 3
ON CONFLICT ("record_id") DO NOTHING;

CREATE OR REPLACE FUNCTION "public"."enforce_free_practice_times_limit"()
RETURNS "trigger"
    LANGUAGE "plpgsql"
    SECURITY DEFINER
    SET search_path = public
    AS $$
DECLARE
  c_limit CONSTANT integer := 18;
  v_caller uuid := auth.uid();
  v_total integer;
BEGIN
  IF v_caller IS NULL THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.practice_log_id IS NOT DISTINCT FROM OLD.practice_log_id THEN
    RETURN NEW;
  END IF;

  -- 同じログへの同時の書き込みで上限をすり抜けないよう、親のログ行をロックしてから数える
  PERFORM 1 FROM public.practice_logs pl WHERE pl.id = NEW.practice_log_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;

  -- この行を入れた後の件数。同じ文で先に入った行も数えに入る
  -- (行単位の BEFORE トリガの中の SQL は、同じ文の処理済みの行を見る)
  SELECT count(*) + 1 INTO v_total
    FROM public.practice_times pt
   WHERE pt.practice_log_id = NEW.practice_log_id
     AND pt.id <> NEW.id;

  IF v_total <= c_limit THEN
    RETURN NEW;
  END IF;

  -- 上限を超える: 入力者が Premium なら通し、免除を記録する (件数は大きい方を残す)
  IF public.is_premium_user(v_caller) THEN
    INSERT INTO public.practice_log_time_limit_exemptions (practice_log_id, allowed_count)
    VALUES (NEW.practice_log_id, v_total)
    ON CONFLICT (practice_log_id) DO UPDATE
      SET allowed_count = GREATEST(practice_log_time_limit_exemptions.allowed_count, EXCLUDED.allowed_count),
          updated_at = now();
    RETURN NEW;
  END IF;

  -- Free の入力者: 以前 Premium の人が入れた件数までの入れ直しだけ通す
  IF EXISTS (
    SELECT 1 FROM public.practice_log_time_limit_exemptions e
     WHERE e.practice_log_id = NEW.practice_log_id
       AND v_total <= e.allowed_count
  ) THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'PREMIUM_REQUIRED: practice_time_limit (free plan allows % times per practice log)', c_limit
    USING ERRCODE = 'check_violation', HINT = 'practice_time_limit';
END;
$$;

CREATE OR REPLACE FUNCTION "public"."enforce_free_split_times_limit"()
RETURNS "trigger"
    LANGUAGE "plpgsql"
    SECURITY DEFINER
    SET search_path = public
    AS $$
DECLARE
  c_limit CONSTANT integer := 3;
  v_caller uuid := auth.uid();
  v_race_distance integer;
  v_total integer;
BEGIN
  IF v_caller IS NULL THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE'
     AND NEW.record_id IS NOT DISTINCT FROM OLD.record_id
     AND NEW.distance IS NOT DISTINCT FROM OLD.distance THEN
    RETURN NEW;
  END IF;

  SELECT s.distance INTO v_race_distance
    FROM public.records r
    JOIN public.styles s ON s.id = r.style_id
   WHERE r.id = NEW.record_id
   FOR NO KEY UPDATE OF r;
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;

  -- ゴール (種目距離と同じ距離) のスプリットは数えない (クライアントの countBillableSplitTimes と同じ)
  IF NEW.distance = v_race_distance THEN
    RETURN NEW;
  END IF;

  SELECT count(*) + 1 INTO v_total
    FROM public.split_times st
   WHERE st.record_id = NEW.record_id
     AND st.id <> NEW.id
     AND st.distance <> v_race_distance;

  IF v_total <= c_limit THEN
    RETURN NEW;
  END IF;

  IF public.is_premium_user(v_caller) THEN
    INSERT INTO public.record_split_limit_exemptions (record_id, allowed_count)
    VALUES (NEW.record_id, v_total)
    ON CONFLICT (record_id) DO UPDATE
      SET allowed_count = GREATEST(record_split_limit_exemptions.allowed_count, EXCLUDED.allowed_count),
          updated_at = now();
    RETURN NEW;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.record_split_limit_exemptions e
     WHERE e.record_id = NEW.record_id
       AND v_total <= e.allowed_count
  ) THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'PREMIUM_REQUIRED: split_time_limit (free plan allows % split times per record)', c_limit
    USING ERRCODE = 'check_violation', HINT = 'split_time_limit';
END;
$$;

-- 記録の種目を変えて、元のゴールが数えに入り上限を超えるのを止める (Free の入力者のとき)
CREATE OR REPLACE FUNCTION "public"."enforce_free_split_limit_on_style_change"()
RETURNS "trigger"
    LANGUAGE "plpgsql"
    SECURITY DEFINER
    SET search_path = public
    AS $$
DECLARE
  v_caller uuid := auth.uid();
  v_count integer;
BEGIN
  IF v_caller IS NULL
     OR NEW.style_id IS NOT DISTINCT FROM OLD.style_id
     OR public.is_premium_user(v_caller) THEN
    RETURN NEW;
  END IF;

  SELECT count(*) INTO v_count
    FROM public.split_times st
    JOIN public.styles s ON s.id = NEW.style_id
   WHERE st.record_id = NEW.id AND st.distance <> s.distance;

  IF v_count > 3 AND NOT EXISTS (
    SELECT 1 FROM public.record_split_limit_exemptions e
     WHERE e.record_id = NEW.id AND v_count <= e.allowed_count
  ) THEN
    RAISE EXCEPTION 'PREMIUM_REQUIRED: split_time_limit (free plan allows 3 split times per record)'
      USING ERRCODE = 'check_violation', HINT = 'split_time_limit';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION "public"."enforce_free_practice_times_limit"() FROM PUBLIC;
REVOKE ALL ON FUNCTION "public"."enforce_free_practice_times_limit"() FROM "anon";
REVOKE ALL ON FUNCTION "public"."enforce_free_practice_times_limit"() FROM "authenticated";
REVOKE ALL ON FUNCTION "public"."enforce_free_split_times_limit"() FROM PUBLIC;
REVOKE ALL ON FUNCTION "public"."enforce_free_split_times_limit"() FROM "anon";
REVOKE ALL ON FUNCTION "public"."enforce_free_split_times_limit"() FROM "authenticated";
REVOKE ALL ON FUNCTION "public"."enforce_free_split_limit_on_style_change"() FROM PUBLIC;
REVOKE ALL ON FUNCTION "public"."enforce_free_split_limit_on_style_change"() FROM "anon";
REVOKE ALL ON FUNCTION "public"."enforce_free_split_limit_on_style_change"() FROM "authenticated";

DROP TRIGGER IF EXISTS "enforce_free_practice_times_limit" ON "public"."practice_times";
CREATE TRIGGER "enforce_free_practice_times_limit"
  BEFORE INSERT OR UPDATE OF "practice_log_id" ON "public"."practice_times"
  FOR EACH ROW EXECUTE FUNCTION "public"."enforce_free_practice_times_limit"();

DROP TRIGGER IF EXISTS "enforce_free_split_times_limit" ON "public"."split_times";
CREATE TRIGGER "enforce_free_split_times_limit"
  BEFORE INSERT OR UPDATE OF "record_id", "distance" ON "public"."split_times"
  FOR EACH ROW EXECUTE FUNCTION "public"."enforce_free_split_times_limit"();

DROP TRIGGER IF EXISTS "enforce_free_split_limit_on_style_change" ON "public"."records";
CREATE TRIGGER "enforce_free_split_limit_on_style_change"
  BEFORE UPDATE OF "style_id" ON "public"."records"
  FOR EACH ROW EXECUTE FUNCTION "public"."enforce_free_split_limit_on_style_change"();
