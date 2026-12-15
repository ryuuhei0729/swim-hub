-- =============================================================================
-- F1: records / practice_logs の動画キーを、その行の id に縛る
--
-- 変更前は video_path / video_thumbnail_path に任意の文字列を書けた。本人が自分の行の
-- video_path を他人の動画のキー (videos/<被害者>/records/<被害者の行id>.mp4) に書き換え、
-- 動画削除 API を呼ぶと、そのキーが R2 から消えた。
--
-- 許す値は NULL・空文字 ''・次の形だけ (<uuid> は任意。持ち主でも、代理で上げた管理者でもよい)。
--   records       videos/<uuid>/records/<その行の id>.mp4
--                 thumbnails/<uuid>/records/<その行の id>.jpg
--   practice_logs videos/<uuid>/practice-logs/<その行の id>.mp4
--                 thumbnails/<uuid>/practice-logs/<その行の id>.jpg
-- 正規表現は先頭と末尾に固定し、<uuid> と行 id は小文字の16進だけなので、`..` `//` `\` は入らない。
-- 空文字を許すのは、週次レポートと pgTAP 20 が '' を「動画なし」として扱っているため。
--
-- web の削除 API (apps/web/lib/video-key.ts) も同じ規則で、規約外のキーは R2 から消さない。
-- 本番の動画付き記録のキーは、この形に収まっていることを本番のデータで確認済み
-- (そのキーの <uuid> は持ち主ではなくチーム管理者のもの)。そのため VALIDATE まで行う。
-- =============================================================================

ALTER TABLE "public"."records"
  ADD CONSTRAINT "records_video_path_row_bound_check" CHECK (
    "video_path" IS NULL OR "video_path" = ''
    OR "video_path" ~ ('^videos/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/records/' || "id"::text || '\.mp4$')
  ) NOT VALID,
  ADD CONSTRAINT "records_video_thumbnail_path_row_bound_check" CHECK (
    "video_thumbnail_path" IS NULL OR "video_thumbnail_path" = ''
    OR "video_thumbnail_path" ~ ('^thumbnails/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/records/' || "id"::text || '\.jpg$')
  ) NOT VALID;

ALTER TABLE "public"."practice_logs"
  ADD CONSTRAINT "practice_logs_video_path_row_bound_check" CHECK (
    "video_path" IS NULL OR "video_path" = ''
    OR "video_path" ~ ('^videos/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/practice-logs/' || "id"::text || '\.mp4$')
  ) NOT VALID,
  ADD CONSTRAINT "practice_logs_video_thumbnail_path_row_bound_check" CHECK (
    "video_thumbnail_path" IS NULL OR "video_thumbnail_path" = ''
    OR "video_thumbnail_path" ~ ('^thumbnails/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/practice-logs/' || "id"::text || '\.jpg$')
  ) NOT VALID;

ALTER TABLE "public"."records" VALIDATE CONSTRAINT "records_video_path_row_bound_check";
ALTER TABLE "public"."records" VALIDATE CONSTRAINT "records_video_thumbnail_path_row_bound_check";
ALTER TABLE "public"."practice_logs" VALIDATE CONSTRAINT "practice_logs_video_path_row_bound_check";
ALTER TABLE "public"."practice_logs" VALIDATE CONSTRAINT "practice_logs_video_thumbnail_path_row_bound_check";
