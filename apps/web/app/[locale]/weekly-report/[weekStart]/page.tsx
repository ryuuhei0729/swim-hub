import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { loadWeeklyReportRows } from "@/lib/weekly-report/loadWeeklyReport";
import { buildWeeklyReportView } from "@/lib/weekly-report/viewModel";

import { WeeklyReportDashboard } from "./_components/WeeklyReportDashboard";

// 運営者向けの週次利用レポート。週次レポートのメールに載る署名付きリンク (?sig=) でだけ開ける。
// 署名の不一致・週の不正・データ無しは、どれが原因かを区別させないよう、どれも同じ 404 にする。
// (metadata は notFound() の応答にも載るので、このページがあること自体は title から分かる。データは返さない)
export const metadata: Metadata = {
  title: "週次利用レポート | SwimHub",
  robots: { index: false, follow: false },
  // 署名入りの URL をリンク先に Referer で渡さない
  referrer: "no-referrer",
};

export default async function WeeklyReportPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; weekStart: string }>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const { weekStart } = await params;
  const { sig } = await searchParams;
  const rows = await loadWeeklyReportRows(
    weekStart,
    typeof sig === "string" ? sig : "",
  );
  const view = rows === null ? null : buildWeeklyReportView(weekStart, rows);
  if (view === null) notFound();
  return <WeeklyReportDashboard view={view} />;
}
