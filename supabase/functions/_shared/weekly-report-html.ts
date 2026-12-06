// 週次利用レポートの HTML メール (純関数)。text (weekly-report-format.ts) と同じ内容を、表と棒で見せる。
// 仕様: docs/specs/weekly-usage-report.md の「HTML メール」。
// Gmail は <style> や SVG を当てにできないので、table とインライン style だけで組む。
// 棒は幅 % の div。スマホ幅でも崩れないよう、行は「表示名と値」の下に棒を置く2段にする。

import {
  formatGeneratedLabel,
  formatPeriodLabel,
  groupMetrics,
  hasBillingFlow,
  KEY_METRICS,
  type MetricPicker,
  percentOfCohort,
  type WeeklyMetrics,
  type WeeklyReportPayload,
} from "./weekly-report-format.ts";

const COLOR = {
  page: "#f3f4f6",
  card: "#ffffff",
  border: "#e5e7eb",
  text: "#111827",
  sub: "#374151",
  muted: "#6b7280",
  accent: "#2563eb",
  previousBar: "#d1d5db",
  track: "#f3f4f6",
  up: "#15803d",
  down: "#dc2626",
  warn: "#b45309",
} as const;

const FONT = "-apple-system,BlinkMacSystemFont,'Hiragino Sans','Hiragino Kaku Gothic ProN','Noto Sans JP',Meiryo,sans-serif";

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** 先週の値。メールの text と同じく、前週の行が無ければ no-data、前週の行にキーが無ければ new-metric */
type Previous = number | "no-data" | "new-metric";

function previousOf(previous: WeeklyMetrics | null, pick: MetricPicker): Previous {
  if (previous === null) return "no-data";
  return pick(previous) ?? "new-metric";
}

function delta(value: number, previous: Previous): string {
  const note = (text: string) => `<span style="color:${COLOR.muted};font-size:12px;">${text}</span>`;
  if (previous === "no-data") return note("先週データなし");
  if (previous === "new-metric") return note("新規指標");
  const diff = value - previous;
  const [color, sign] = diff > 0 ? [COLOR.up, `▲ +${diff}`] : diff < 0 ? [COLOR.down, `▼ ${diff}`] : [COLOR.muted, "± 0"];
  return `<span style="color:${color};font-size:12px;font-weight:600;">${sign}</span> ${note(`先週 ${previous}`)}`;
}

function bar(percent: number, color: string, height: number): string {
  const width = Math.max(0, Math.min(100, percent));
  if (width === 0) return "";
  return `<div style="width:${width}%;height:${height}px;background-color:${color};border-radius:0 3px 3px 0;font-size:0;line-height:0;">&nbsp;</div>`;
}

function card(title: string, body: string): string {
  return `<tr><td style="padding:0 0 12px 0;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:${COLOR.card};border:1px solid ${COLOR.border};border-radius:8px;">
<tr><td style="padding:16px;">
<div style="font-size:14px;font-weight:700;color:${COLOR.text};margin:0 0 8px 0;">${escapeHtml(title)}</div>
${body}
</td></tr></table>
</td></tr>`;
}

function kpiTile(label: string, value: number | null, previous: Previous): string {
  return `<td width="50%" valign="top" style="padding:6px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:${COLOR.card};border:1px solid ${COLOR.border};border-radius:8px;">
<tr><td style="padding:12px 14px;">
<div style="font-size:12px;color:${COLOR.muted};">${escapeHtml(label)}</div>
<div style="font-size:26px;font-weight:700;color:${COLOR.text};line-height:1.3;">${value ?? "—"}</div>
<div>${value === null ? "" : delta(value, previous)}</div>
</td></tr></table>
</td>`;
}

interface Row {
  label: string;
  value: number;
  previous: Previous;
}

/** 区分の行。1段目に表示名と値・先週比、2段目に今週 (青) と先週 (灰) の棒 */
function comparisonRows(rows: Row[]): string {
  const max = Math.max(1, ...rows.flatMap((row) => [row.value, typeof row.previous === "number" ? row.previous : 0]));
  return rows
    .map((row, i) => {
      const border = i === 0 ? "" : `border-top:1px solid ${COLOR.track};`;
      const previousBar = typeof row.previous === "number"
        ? `<div style="height:2px;font-size:0;line-height:0;">&nbsp;</div>${bar((row.previous / max) * 100, COLOR.previousBar, 5)}`
        : "";
      return `<tr><td style="padding:8px 0;${border}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td style="font-size:13px;color:${COLOR.sub};overflow-wrap:anywhere;word-break:break-word;">${escapeHtml(row.label)}</td>
<td align="right" style="white-space:nowrap;padding-left:8px;"><span style="font-size:15px;font-weight:700;color:${COLOR.text};">${row.value}</span> ${delta(row.value, row.previous)}</td>
</tr></table>
<div style="padding-top:4px;">${bar((row.value / max) * 100, COLOR.accent, 7)}${previousBar}</div>
</td></tr>`;
    })
    .join("\n");
}

function rowsTable(inner: string): string {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${inner}</table>`;
}

function legend(): string {
  const swatch = (color: string) =>
    `<span style="display:inline-block;width:10px;height:10px;background-color:${color};border-radius:2px;vertical-align:middle;"></span>`;
  return `<div style="font-size:12px;color:${COLOR.muted};margin:0 0 4px 0;">${swatch(COLOR.accent)} 今週　${swatch(COLOR.previousBar)} 先週</div>`;
}

function muted(text: string): string {
  return `<div style="font-size:13px;color:${COLOR.muted};">${escapeHtml(text)}</div>`;
}

function funnelCard(
  metrics: WeeklyMetrics,
  previous: WeeklyMetrics | null,
  rows: { key: string; label: string; percentOfCohort: boolean }[],
): string {
  const previousOfKey = (key: string) => previousOf(previous, (m) => m[key] ?? null);
  const cohort = metrics["funnel.cohort_size"];
  const title = "動線 (登録から7日以内)";
  if (cohort === undefined) return card(title, muted("この週の動線のデータはありません"));
  const lead = `<div style="font-size:13px;color:${COLOR.muted};margin:0 0 8px 0;">前週の新規登録者 <b style="color:${COLOR.text};">${cohort}人</b> ${
    delta(cohort, previousOfKey("funnel.cohort_size"))
  } が、登録から7日以内にしたこと</div>`;
  if (cohort === 0) return card(title, lead + muted("前週の新規登録者はいませんでした"));
  const steps = rows
    .filter((row) => row.percentOfCohort)
    .map((row) => {
      const value = metrics[row.key]!;
      const percent = percentOfCohort(metrics, value) ?? 0;
      return `<tr><td style="padding:6px 0;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td style="font-size:13px;color:${COLOR.sub};">${escapeHtml(row.label)}</td>
<td align="right" style="white-space:nowrap;font-size:13px;color:${COLOR.text};"><b>${value}人</b> <span style="color:${COLOR.muted};font-size:12px;">${percent}%</span> ${
        delta(value, previousOfKey(row.key))
      }</td>
</tr></table>
<div style="background-color:${COLOR.track};border-radius:3px;margin-top:4px;">${bar(percent, COLOR.accent, 10)}${percent === 0 ? `<div style="height:10px;font-size:0;line-height:0;">&nbsp;</div>` : ""}</div>
</td></tr>`;
    })
    .join("\n");
  return card(title, lead + rowsTable(steps));
}

export function formatWeeklyReportHtml(report: WeeklyReportPayload, viewUrl: string | null = null): string {
  const metrics = report.metrics;
  const previous = report.previous_metrics;
  const { sections, others } = groupMetrics(metrics);
  const keyPick = (key: string): MetricPicker => (m) => m[key] ?? null;
  const rowOf = (key: string, label: string): Row => ({
    label,
    value: metrics[key]!,
    previous: previousOf(previous, keyPick(key)),
  });

  const parts: string[] = [];

  // 見出し
  const unsent = previous !== null && report.previous_email_sent_at === null
    ? `<div style="font-size:12px;color:${COLOR.warn};margin-top:6px;">※ 前週のレポートは未送信でした</div>`
    : "";
  parts.push(`<tr><td style="padding:4px 4px 16px 4px;">
<div style="font-size:12px;font-weight:600;color:${COLOR.accent};letter-spacing:0.04em;">SwimHub 週次利用レポート</div>
<div style="font-size:22px;font-weight:700;color:${COLOR.text};margin-top:4px;">${escapeHtml(formatPeriodLabel(report))}</div>
<div style="font-size:12px;color:${COLOR.muted};margin-top:4px;">集計期間は JST の土曜〜金曜 ・ 生成 ${formatGeneratedLabel(report)} (JST)</div>
${unsent}
</td></tr>`);

  // グラフのページへのボタン
  if (viewUrl !== null) {
    parts.push(`<tr><td style="padding:0 0 16px 0;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td style="background-color:${COLOR.accent};border-radius:6px;">
<a href="${escapeHtml(viewUrl)}" style="display:inline-block;padding:10px 18px;font-size:14px;font-weight:600;color:#ffffff;text-decoration:none;">12週の推移をグラフで見る →</a>
</td></tr></table>
</td></tr>`);
  }

  // 主要指標 (2 × 2)
  const tiles = KEY_METRICS.map(({ label, pick }) => kpiTile(label, pick(metrics), previousOf(previous, pick)));
  parts.push(`<tr><td style="padding:0 0 6px 0;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:-6px 0 0 0;">
<tr>${tiles[0]}${tiles[1]}</tr>
<tr>${tiles[2]}${tiles[3]}</tr>
</table>
</td></tr>`);

  // 動線は区分 9 の行から、上の方に置く
  const funnel = sections.find((section) => section.heading.startsWith("9."));
  parts.push(funnelCard(metrics, previous, funnel?.rows ?? []));

  for (const section of sections) {
    if (section.heading.startsWith("9.")) continue;
    const title = section.heading.replace(/^\d+\.\s*/, "");
    const note = section.heading.startsWith("6.") && !hasBillingFlow(metrics)
      ? `<div style="font-size:12px;color:${COLOR.muted};margin-top:6px;">新規有料・新規解約予約・有料終了: 比較なし (前週のスナップショットなし)</div>`
      : "";
    const body = section.rows.length === 0
      ? muted("この週の指標はありません")
      : legend() + rowsTable(comparisonRows(section.rows.map((row) => rowOf(row.key, row.label))));
    parts.push(card(title, body + note));
  }

  parts.push(card(
    "その他の指標 (表示名の無いもの)",
    others.length === 0 ? muted("なし") : rowsTable(comparisonRows(others.map((key) => rowOf(key, key)))),
  ));
  parts.push(card(
    "未分類テーブル (集計の分類に無いテーブル)",
    report.uncategorized_tables.length === 0
      ? muted("なし")
      : `<ul style="margin:0;padding-left:20px;font-size:13px;color:${COLOR.sub};overflow-wrap:anywhere;word-break:break-word;">${
        report.uncategorized_tables.map((table) => `<li>${escapeHtml(table)}</li>`).join("")
      }</ul>`,
  ));

  return `<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<title>SwimHub 週次利用レポート</title>
</head>
<body style="margin:0;padding:0;background-color:${COLOR.page};">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:${COLOR.page};">
<tr><td align="center" style="padding:20px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:640px;font-family:${FONT};">
${parts.join("\n")}
</table>
</td></tr>
</table>
</body>
</html>`;
}
