import type { ReactNode } from "react";

import type {
  Comparable,
  Previous,
  WeeklyReportView,
} from "@/lib/weekly-report/viewModel";

import { SERIES_COLORS, Sparkline, TrendChart } from "./charts";

function Delta({
  value,
  previous,
}: {
  value: number | null;
  previous: Previous;
}) {
  if (previous === "no-data")
    return <span className="text-xs text-gray-500">先週データなし</span>;
  if (previous === "new-metric")
    return <span className="text-xs text-gray-500">新規指標</span>;
  if (value === null)
    return <span className="text-xs text-gray-500">先週 {previous}</span>;
  const diff = value - previous;
  const tone =
    diff > 0 ? "text-green-700" : diff < 0 ? "text-red-600" : "text-gray-500";
  const text = diff > 0 ? `▲ +${diff}` : diff < 0 ? `▼ ${diff}` : "± 0";
  return (
    <span className="text-xs tabular-nums">
      <span className={tone}>{text}</span>{" "}
      <span className="text-gray-500">先週 {previous}</span>
    </span>
  );
}

function Card({
  title,
  children,
  className = "",
}: {
  title: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={`rounded-lg border border-gray-200 bg-white p-4 shadow-sm ${className}`}
    >
      <h2 className="mb-3 text-sm font-semibold text-gray-900">{title}</h2>
      {children}
    </section>
  );
}

function ComparisonRows({ rows }: { rows: Comparable[] }) {
  if (rows.length === 0)
    return <p className="text-sm text-gray-500">この週の指標はありません</p>;
  const max = Math.max(
    1,
    ...rows.flatMap((row) => [
      row.value ?? 0,
      typeof row.previous === "number" ? row.previous : 0,
    ]),
  );
  return (
    <ul className="divide-y divide-gray-100">
      {rows.map((row) => (
        <li
          key={row.label}
          className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 py-2 sm:grid-cols-[minmax(0,10rem)_minmax(0,1fr)_auto]"
        >
          <span className="text-sm text-gray-700 wrap-anywhere">{row.label}</span>
          <div
            className="order-last col-span-2 sm:order-none sm:col-span-1"
            aria-hidden="true"
          >
            <div
              className="h-2 rounded-r bg-blue-600"
              style={{ width: `${((row.value ?? 0) / max) * 100}%` }}
            />
            {typeof row.previous === "number" ? (
              <div
                className="mt-0.5 h-2 rounded-r bg-gray-200"
                style={{ width: `${(row.previous / max) * 100}%` }}
              />
            ) : null}
          </div>
          <span className="text-right">
            <span className="mr-2 text-base font-semibold tabular-nums text-gray-900">
              {row.value ?? "—"}
            </span>
            <Delta value={row.value} previous={row.previous} />
          </span>
        </li>
      ))}
    </ul>
  );
}

function BarLegend() {
  return (
    <div className="mb-1 flex gap-4 text-xs text-gray-500">
      <span className="flex items-center gap-1">
        <i className="inline-block h-2.5 w-2.5 rounded-sm bg-blue-600" />
        今週
      </span>
      <span className="flex items-center gap-1">
        <i className="inline-block h-2.5 w-2.5 rounded-sm bg-gray-200" />
        先週
      </span>
    </div>
  );
}

export function WeeklyReportDashboard({ view }: { view: WeeklyReportView }) {
  const hasTrend = view.trend.some((line) =>
    line.series.some((v) => v !== null),
  );
  return (
    <main lang="ja" className="min-h-screen bg-gray-50">
      <div className="mx-auto max-w-5xl px-4 py-6 sm:py-10">
        <header className="mb-6">
          <p className="text-xs font-medium tracking-wide text-blue-600">
            SwimHub 週次利用レポート
          </p>
          <h1 className="mt-1 text-xl font-bold text-gray-900 sm:text-2xl">
            {view.periodLabel}
          </h1>
          <p className="mt-1 text-xs text-gray-500">
            集計期間は JST の土曜〜金曜 ・ 生成 {view.generatedLabel} (JST)
          </p>
          {view.previousUnsent ? (
            <p className="mt-2 text-xs text-amber-700">
              ※ 前週のレポートは未送信でした
            </p>
          ) : null}
        </header>

        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {view.kpis.map((kpi) => (
            <section
              key={kpi.label}
              className="rounded-lg border border-gray-200 bg-white p-4 shadow-sm"
            >
              <h2 className="text-xs text-gray-500">{kpi.label}</h2>
              <p className="my-1 text-2xl font-bold tabular-nums text-gray-900">
                {kpi.value ?? "—"}
              </p>
              <Delta value={kpi.value} previous={kpi.previous} />
              <Sparkline series={kpi.series} label={kpi.label} />
            </section>
          ))}
        </div>

        <Card
          title={`新規登録とアクティブユーザーの推移 (${view.weeks.length}週)`}
          className="mt-3"
        >
          {hasTrend ? (
            <>
              <div className="mb-1 flex gap-4 text-xs text-gray-500">
                {view.trend.map((line, i) => (
                  <span key={line.label} className="flex items-center gap-1">
                    <i
                      className="inline-block h-2.5 w-2.5 rounded-sm"
                      style={{ backgroundColor: SERIES_COLORS[i] }}
                    />
                    {line.label}
                  </span>
                ))}
              </div>
              <TrendChart weeks={view.weeks} lines={view.trend} />
              <p className="mt-1 text-xs text-gray-400">
                集計していない週は線が途切れます
              </p>
            </>
          ) : (
            <p className="text-sm text-gray-500">
              推移を出せるデータがありません
            </p>
          )}
        </Card>

        <div className="mt-3 grid items-start gap-3 md:grid-cols-2">
          <Card title="動線 (登録から7日以内)">
            {view.funnel.cohort === null ? (
              <p className="text-sm text-gray-500">
                この週の動線のデータはありません
              </p>
            ) : (
              <>
                <p className="mb-3 text-xs text-gray-500">
                  前週の新規登録者{" "}
                  <span className="font-semibold text-gray-900">
                    {view.funnel.cohort}人
                  </span>{" "}
                  が、登録から7日以内にしたこと
                </p>
                {view.funnel.cohort === 0 ? (
                  <p className="text-sm text-gray-500">
                    前週の新規登録者はいませんでした
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {view.funnel.steps.map((step) => (
                      <li
                        key={step.label}
                        className="grid grid-cols-[8.5rem_minmax(0,1fr)_4.5rem] items-center gap-2 text-sm"
                      >
                        <span className="text-gray-700">{step.label}</span>
                        <div
                          className="h-3.5 rounded bg-gray-100"
                          aria-hidden="true"
                        >
                          <div
                            className="h-3.5 rounded-r bg-blue-600"
                            style={{ width: `${step.percent ?? 0}%` }}
                          />
                        </div>
                        <span className="text-right tabular-nums text-gray-900">
                          {step.value}人{" "}
                          <span className="text-xs text-gray-500">
                            {step.percent}%
                          </span>
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </Card>

          {view.sections.map((section) => (
            <Card
              key={section.heading}
              title={section.heading.replace(/^\d+\.\s*/, "")}
            >
              <BarLegend />
              <ComparisonRows rows={section.rows} />
              {section.note ? (
                <p className="mt-2 text-xs text-gray-500">{section.note}</p>
              ) : null}
            </Card>
          ))}
        </div>

        <div className="mt-3 grid items-start gap-3 md:grid-cols-2">
          <Card title="その他の指標 (表示名の無いもの)">
            {view.others.length === 0 ? (
              <p className="text-sm text-gray-500">なし</p>
            ) : (
              <ComparisonRows rows={view.others} />
            )}
          </Card>
          <Card title="未分類テーブル (集計の分類に無いテーブル)">
            {view.uncategorizedTables.length === 0 ? (
              <p className="text-sm text-gray-500">なし</p>
            ) : (
              <ul className="list-disc pl-5 text-sm text-gray-700 wrap-anywhere">
                {view.uncategorizedTables.map((table) => (
                  <li key={table}>{table}</li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </main>
  );
}
