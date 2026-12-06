import "server-only";

import { format, getDay, isValid, parseISO } from "date-fns";

import { createAdminClient } from "@/lib/supabase-server";

import { verifyWeekStart } from "../../../../supabase/functions/_shared/weekly-report-signature";
import { shiftDate, TREND_WEEKS, type WeeklyReportRow } from "./viewModel";

/** yyyy-MM-dd の実在する土曜なら true (week_start は JST の土曜の日付) */
export function isWeekStart(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = parseISO(value);
  // 2026-02-30 のような存在しない日付は繰り上がるので、往復で一致するかを確かめる
  return (
    isValid(date) && format(date, "yyyy-MM-dd") === value && getDay(date) === 6
  );
}

function toNumberRecord(json: unknown): Record<string, number> {
  if (typeof json !== "object" || json === null || Array.isArray(json))
    return {};
  return Object.fromEntries(
    Object.entries(json).filter(
      (entry): entry is [string, number] => typeof entry[1] === "number",
    ),
  );
}

/**
 * 署名付きリンクの週と、その週までの直近 TREND_WEEKS 週の行を読む。
 * 週の形式が不正・WEEKLY_REPORT_VIEW_SECRET が未設定・署名が合わないときは null (ページは 404 にする)。
 * weekly_usage_reports は anon / authenticated から REVOKE 済みなので service_role で読む。
 */
export async function loadWeeklyReportRows(
  weekStart: string,
  signature: string,
): Promise<WeeklyReportRow[] | null> {
  const secret = process.env.WEEKLY_REPORT_VIEW_SECRET;
  if (!secret || !isWeekStart(weekStart)) return null;
  if (!(await verifyWeekStart(secret, weekStart, signature))) return null;

  const { data, error } = await createAdminClient()
    .from("weekly_usage_reports")
    .select(
      "week_start, period_start, period_end, generated_at, metrics, uncategorized_tables, email_sent_at",
    )
    .gte("week_start", shiftDate(weekStart, (TREND_WEEKS - 1) * 7))
    .lte("week_start", weekStart);
  if (error) {
    throw new Error(
      `weekly_usage_reports の取得に失敗しました: ${error.message}`,
    );
  }
  return data.map((row) => ({ ...row, metrics: toNumberRecord(row.metrics) }));
}
