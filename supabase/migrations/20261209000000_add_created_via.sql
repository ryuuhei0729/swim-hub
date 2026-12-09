-- =============================================================================
-- MCP サーバ (docs/specs/mcp-server.md 5章): records / competitions / practices / practice_logs に created_via
-- =============================================================================
-- 'app' = SwimHub のアプリ (web・mobile)、'mcp' = MCP サーバ経由。集計用の目印。
-- 本人が任意の値を書けるので、監査には使わない。
--
-- 既定値 'app' があるので、列を知らない既存のアプリ (ストアの旧版を含む) の INSERT はそのまま通る。
-- ADD COLUMN ... DEFAULT (定数) は行の書き換えが無い。
-- =============================================================================

ALTER TABLE "public"."records"
  ADD COLUMN IF NOT EXISTS "created_via" text NOT NULL DEFAULT 'app'
  CONSTRAINT "records_created_via_check" CHECK ("created_via" IN ('app', 'mcp'));

ALTER TABLE "public"."competitions"
  ADD COLUMN IF NOT EXISTS "created_via" text NOT NULL DEFAULT 'app'
  CONSTRAINT "competitions_created_via_check" CHECK ("created_via" IN ('app', 'mcp'));

ALTER TABLE "public"."practices"
  ADD COLUMN IF NOT EXISTS "created_via" text NOT NULL DEFAULT 'app'
  CONSTRAINT "practices_created_via_check" CHECK ("created_via" IN ('app', 'mcp'));

ALTER TABLE "public"."practice_logs"
  ADD COLUMN IF NOT EXISTS "created_via" text NOT NULL DEFAULT 'app'
  CONSTRAINT "practice_logs_created_via_check" CHECK ("created_via" IN ('app', 'mcp'));

COMMENT ON COLUMN "public"."records"."created_via" IS '作成元。app = アプリ、mcp = MCP サーバ (集計用。本人が書き換えられるので監査には使わない)';
COMMENT ON COLUMN "public"."competitions"."created_via" IS '作成元。app = アプリ、mcp = MCP サーバ (集計用。本人が書き換えられるので監査には使わない)';
COMMENT ON COLUMN "public"."practices"."created_via" IS '作成元。app = アプリ、mcp = MCP サーバ (集計用。本人が書き換えられるので監査には使わない)';
COMMENT ON COLUMN "public"."practice_logs"."created_via" IS '作成元。app = アプリ、mcp = MCP サーバ (集計用。本人が書き換えられるので監査には使わない)';
