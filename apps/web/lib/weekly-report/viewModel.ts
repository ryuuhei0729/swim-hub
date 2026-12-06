// 週次レポートのページ (/{locale}/weekly-report/{week_start}) の表示データを、weekly_usage_reports の行から組み立てる (純関数)。
// 区分の行の表示名・並び・動線の割合は、メールと同じ Edge Function の整形モジュールから取る (唯一の定義元)。
// 主要指標のタイルと推移のグラフの短い名前だけは、このファイルで持つ。

import { format, parseISO, subDays } from "date-fns";
import { toZonedTime } from "date-fns-tz";

import {
  formatPeriodLabel,
  groupMetrics,
  hasBillingFlow,
  percentOfCohort,
  type WeeklyMetrics,
} from "../../../../supabase/functions/_shared/weekly-report-format";

/** 推移のグラフに並べる週の数 (対象週を含む) */
export const TREND_WEEKS = 12;

export interface WeeklyReportRow {
  week_start: string;
  period_start: string;
  period_end: string;
  generated_at: string;
  metrics: WeeklyMetrics;
  uncategorized_tables: string[];
  email_sent_at: string | null;
}

/**
 * 先週の値。メールの先週比と同じく、ちょうど7日前の行とだけ比べる。
 * no-data: 7日前の行が無い / new-metric: 7日前の行にキーが無い
 */
export type Previous = number | "no-data" | "new-metric";

export interface Comparable {
  label: string;
  /** 今週の metrics にキーが無ければ null */
  value: number | null;
  previous: Previous;
}

export interface Kpi extends Comparable {
  /** 推移のグラフ用。weeks と同じ並びで、行やキーが無い週は null */
  series: (number | null)[];
}

export interface SectionView {
  heading: string;
  rows: (Comparable & { key: string })[];
  /** 区分の下に添える注記 */
  note: string | null;
}

export interface FunnelView {
  cohort: number | null;
  steps: { label: string; value: number; percent: number | null }[];
}

export interface WeeklyReportView {
  weekStart: string;
  periodLabel: string;
  generatedLabel: string;
  /** 推移の横軸。古い週から対象週まで TREND_WEEKS 個 */
  weeks: { weekStart: string; label: string }[];
  kpis: Kpi[];
  /** 推移の折れ線 (アクティブユーザー・新規登録) */
  trend: { label: string; series: (number | null)[] }[];
  /** 区分 1〜8 (動線は funnel に分ける) */
  sections: SectionView[];
  funnel: FunnelView;
  others: (Comparable & { key: string })[];
  uncategorizedTables: string[];
  previousUnsent: boolean;
}

/** week_start (yyyy-MM-dd) から days 日前の日付 (yyyy-MM-dd)。暦の日付だけを扱うので実行環境のタイムゾーンに依らない */
export function shiftDate(weekStart: string, days: number): string {
  return format(subDays(parseISO(weekStart), days), "yyyy-MM-dd");
}

// 集計の SQL は、provider・app 別の件数が 0 の週はキー自体を作らない。行がある週なら、キーが無くても合計は 0
function sumByPrefix(metrics: WeeklyMetrics, prefix: string): number {
  return Object.entries(metrics).reduce(
    (total, [key, value]) => (key.startsWith(prefix) ? total + value : total),
    0,
  );
}

type Picker = (metrics: WeeklyMetrics) => number | null;

const byKey =
  (key: string): Picker =>
  (metrics) =>
    metrics[key] ?? null;

const KPI_DEFS: { label: string; pick: Picker }[] = [
  { label: "新規登録", pick: byKey("account.users_new") },
  { label: "アクティブユーザー", pick: byKey("account.active_users") },
  {
    label: "有料会員 (3アプリ)",
    pick: (m) => sumByPrefix(m, "billing.premium_total."),
  },
  { label: "AI 読み取り回数", pick: (m) => sumByPrefix(m, "token.") },
];

const TREND_DEFS: { label: string; pick: Picker }[] = [
  { label: "アクティブユーザー", pick: byKey("account.active_users") },
  { label: "新規登録", pick: byKey("account.users_new") },
];

function previousOf(
  previousMetrics: WeeklyMetrics | null,
  pick: Picker,
): Previous {
  if (previousMetrics === null) return "no-data";
  return pick(previousMetrics) ?? "new-metric";
}

function formatJstDateTime(iso: string): string {
  return format(toZonedTime(iso, "Asia/Tokyo"), "yyyy/MM/dd HH:mm");
}

/**
 * rows は対象週を含む直近 TREND_WEEKS 週の行 (順不同・欠けた週があってよい)。
 * 対象週の行が無ければ null。
 */
export function buildWeeklyReportView(
  weekStart: string,
  rows: WeeklyReportRow[],
): WeeklyReportView | null {
  const byWeek = new Map(rows.map((row) => [row.week_start, row]));
  const current = byWeek.get(weekStart);
  if (current === undefined) return null;
  const previousRow = byWeek.get(shiftDate(weekStart, 7)) ?? null;
  const metrics = current.metrics;
  const previousMetrics = previousRow?.metrics ?? null;

  const weeks = Array.from({ length: TREND_WEEKS }, (_, i) => {
    const week = shiftDate(weekStart, (TREND_WEEKS - 1 - i) * 7);
    return { weekStart: week, label: format(parseISO(week), "MM/dd") };
  });
  const seriesOf = (pick: Picker) =>
    weeks.map(({ weekStart: week }) => {
      const row = byWeek.get(week);
      return row === undefined ? null : pick(row.metrics);
    });

  const { sections, others } = groupMetrics(metrics);
  const compare = (key: string, label: string) => ({
    key,
    label,
    value: metrics[key] ?? null,
    previous: previousOf(previousMetrics, byKey(key)),
  });

  const isFunnel = (heading: string) => heading.startsWith("9.");
  const funnelSteps = sections
    .filter((section) => isFunnel(section.heading))
    .flatMap((section) => section.rows)
    .filter((row) => row.percentOfCohort)
    .flatMap((row) => {
      const value = metrics[row.key];
      if (value === undefined) return [];
      return {
        label: row.label,
        value,
        percent: percentOfCohort(metrics, value),
      };
    });

  return {
    weekStart,
    periodLabel: formatPeriodLabel(current),
    generatedLabel: formatJstDateTime(current.generated_at),
    weeks,
    kpis: KPI_DEFS.map(({ label, pick }) => ({
      label,
      value: pick(metrics),
      previous: previousOf(previousMetrics, pick),
      series: seriesOf(pick),
    })),
    trend: TREND_DEFS.map(({ label, pick }) => ({
      label,
      series: seriesOf(pick),
    })),
    sections: sections
      .filter((section) => !isFunnel(section.heading))
      .map((section) => ({
        heading: section.heading,
        rows: section.rows.map((row) => compare(row.key, row.label)),
        note:
          section.heading.startsWith("6.") && !hasBillingFlow(metrics)
            ? "新規有料・新規解約予約・有料終了: 比較なし (前週のスナップショットなし)"
            : null,
      })),
    funnel: {
      cohort: metrics["funnel.cohort_size"] ?? null,
      steps: funnelSteps,
    },
    others: others.map((key) => compare(key, key)),
    uncategorizedTables: current.uncategorized_tables,
    previousUnsent: previousRow !== null && previousRow.email_sent_at === null,
  };
}
