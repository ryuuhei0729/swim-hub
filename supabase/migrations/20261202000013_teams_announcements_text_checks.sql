-- =============================================================================
-- teams の名前・説明の文字数と、お知らせのタイトル・本文の空をサーバー側でも拒否する
-- (総点検 2026-11-29 #338 web #111 #116)
--
-- アプリの上限 (DB はこれより厳しくしない):
--   - チーム名 50 字・説明 200 字: web TeamSettings.tsx (TEAM_NAME_MAX_LENGTH / TEAM_DESCRIPTION_MAX_LENGTH)
--     と TeamCreateForm.tsx の maxLength、mobile TeamCreateModal.tsx / TeamSettingsModal.tsx の
--     NAME_MAX_LENGTH / DESCRIPTION_MAX_LENGTH。入力欄の maxLength は UTF-16 の単位で数えるので、
--     コードポイントで数える char_length はアプリが通す値を拒否しない (絵文字はアプリで 2、DB で 1)
--   - お知らせ: web AnnouncementForm.tsx・mobile TeamAnnouncementForm.tsx とも、title・content を
--     trim() して空なら保存しない。DB で取り除く文字 (半角空白・タブ・改行・全角空白) は
--     JavaScript の trim() が取り除く文字の一部なので、アプリが通す値を DB が拒否することは無い
--
-- 既存データ: 制約は NOT VALID で付けてから、はみ出す行が無ければ VALIDATE する。
-- はみ出す行があれば NOT VALID のまま残し、NOTICE で件数を出す。NOT VALID が飛ばすのは既存行の検証だけで、
-- INSERT と UPDATE の新しい行は常に検査される。そのため、はみ出した既存行は、別の列だけを変える UPDATE でも
-- 値を上限内・空でない値に直さない限り失敗する。本番に当てる前に件数を確かめ、あれば先に直すこと。
-- ローカルの開発 DB (54322) では、はみ出す行は teams・announcements とも 0 件だった。
-- =============================================================================

ALTER TABLE "public"."teams"
  DROP CONSTRAINT IF EXISTS "teams_name_length_check",
  ADD CONSTRAINT "teams_name_length_check"
    CHECK (char_length("name") <= 50) NOT VALID;

ALTER TABLE "public"."teams"
  DROP CONSTRAINT IF EXISTS "teams_description_length_check",
  ADD CONSTRAINT "teams_description_length_check"
    CHECK ("description" IS NULL OR char_length("description") <= 200) NOT VALID;

ALTER TABLE "public"."announcements"
  DROP CONSTRAINT IF EXISTS "announcements_title_not_blank",
  ADD CONSTRAINT "announcements_title_not_blank"
    CHECK (btrim("title", E' \t\n\r　') <> '') NOT VALID;

ALTER TABLE "public"."announcements"
  DROP CONSTRAINT IF EXISTS "announcements_content_not_blank",
  ADD CONSTRAINT "announcements_content_not_blank"
    CHECK (btrim("content", E' \t\n\r　') <> '') NOT VALID;

DO $$
DECLARE
  v_n bigint;
BEGIN
  SELECT count(*) INTO v_n FROM "public"."teams" WHERE char_length("name") > 50;
  IF v_n = 0 THEN
    ALTER TABLE "public"."teams" VALIDATE CONSTRAINT "teams_name_length_check";
  ELSE
    RAISE NOTICE 'teams.name が 50 字を超える行が % 件あるため teams_name_length_check は NOT VALID のまま (その行は値を直さない限り UPDATE できない)', v_n;
  END IF;

  SELECT count(*) INTO v_n FROM "public"."teams" WHERE char_length("description") > 200;
  IF v_n = 0 THEN
    ALTER TABLE "public"."teams" VALIDATE CONSTRAINT "teams_description_length_check";
  ELSE
    RAISE NOTICE 'teams.description が 200 字を超える行が % 件あるため teams_description_length_check は NOT VALID のまま (その行は値を直さない限り UPDATE できない)', v_n;
  END IF;

  SELECT count(*) INTO v_n FROM "public"."announcements" WHERE btrim("title", E' \t\n\r　') = '';
  IF v_n = 0 THEN
    ALTER TABLE "public"."announcements" VALIDATE CONSTRAINT "announcements_title_not_blank";
  ELSE
    RAISE NOTICE 'announcements.title が空の行が % 件あるため announcements_title_not_blank は NOT VALID のまま (その行は値を直さない限り UPDATE できない)', v_n;
  END IF;

  SELECT count(*) INTO v_n FROM "public"."announcements" WHERE btrim("content", E' \t\n\r　') = '';
  IF v_n = 0 THEN
    ALTER TABLE "public"."announcements" VALIDATE CONSTRAINT "announcements_content_not_blank";
  ELSE
    RAISE NOTICE 'announcements.content が空の行が % 件あるため announcements_content_not_blank は NOT VALID のまま (その行は値を直さない限り UPDATE できない)', v_n;
  END IF;
END;
$$;
