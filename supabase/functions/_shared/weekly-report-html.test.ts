// 週次利用レポートの HTML メール (weekly-report-html.ts) のテスト。
// 仕様: docs/specs/weekly-usage-report.md の「HTML メール」。
// 依存を増やさないよう DOM は組まず、タグを外した表示文字列と、生の HTML の文字列で確かめる。
//
// 実行方法:
//   cd swim-hub && DENO_NO_PACKAGE_JSON=1 deno test --cached-only --frozen \
//     supabase/functions/_shared/weekly-report-html.test.ts

import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { groupMetrics, type WeeklyReportPayload } from "./weekly-report-format.ts";
import { escapeHtml, formatWeeklyReportHtml } from "./weekly-report-html.ts";

function makeReport(overrides: Partial<WeeklyReportPayload> = {}): WeeklyReportPayload {
  return {
    week_start: "2026-10-31",
    period_start: "2026-10-30T15:00:00+00:00",
    period_end: "2026-11-06T15:00:00+00:00",
    generated_at: "2026-11-06T22:00:05.123+00:00",
    metrics: {
      "account.users_new": 12,
      "account.active_users": 40,
      "practice.personal_practices": 30,
      "billing.premium_total.stripe": 5,
      "billing.premium_total.revenuecat": 3,
      "billing.new_cancel_pending": 1,
      "token.swimhub_scanner.scanner_scan": 20,
      "token.swimhub.practice_image": 7,
      "funnel.cohort_size": 10,
      "funnel.practice": 4,
      "funnel.competition": 0,
      "funnel.team": 1,
      "funnel.goal": 2,
    },
    uncategorized_tables: [],
    email_sent_at: null,
    previous_metrics: null,
    previous_email_sent_at: null,
    ...overrides,
  };
}

/** タグを外し、実体参照を戻し、空白を詰めた表示文字列 */
function visibleText(html: string): string {
  return html
    .replace(/<head>[\s\S]*?<\/head>/, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");
}

/** 表示名の直後に、値と先週比がこの並びで出ているか */
function hasRow(html: string, label: string, rest: string): boolean {
  return visibleText(html).includes(`${label} ${rest}`);
}

Deno.test("Gmail で消える・動かない要素 (style・script・svg・外部画像) を使わない", () => {
  const html = formatWeeklyReportHtml(makeReport(), "https://swim-hub.app/ja/weekly-report/2026-10-31?sig=abc");
  for (const tag of ["<style", "<script", "<svg", "<img", "<link"]) {
    assert(!html.includes(tag), tag);
  }
});

Deno.test("見出しに集計期間と生成時刻 (JST) を出す", () => {
  const text = visibleText(formatWeeklyReportHtml(makeReport()));
  assert(text.includes("2026/10/31 〜 2026/11/06"), text);
  assert(text.includes("生成 2026/11/07 07:00 (JST)"), text);
});

Deno.test("リンクを渡すとボタンの href に載せ、渡さなければリンクを1つも持たない", () => {
  const url = "https://swim-hub.app/ja/weekly-report/2026-10-31?sig=a-b_c";
  const withLink = formatWeeklyReportHtml(makeReport(), url);
  assert(withLink.includes(`href="${url}"`), "href が無い");
  assert(visibleText(withLink).includes("12週の推移をグラフで見る"));
  const withoutLink = formatWeeklyReportHtml(makeReport(), null);
  assert(!withoutLink.includes("<a "), "リンクが残っている");
  assert(!visibleText(withoutLink).includes("グラフで見る"));
});

Deno.test("主要指標: 有料会員と AI 読み取りは provider・app の合計を出す", () => {
  const text = visibleText(formatWeeklyReportHtml(makeReport()));
  assert(text.includes("新規登録 12 先週データなし"), text);
  assert(text.includes("アクティブユーザー 40 先週データなし"), text);
  assert(text.includes("有料会員 (3アプリ) 8 先週データなし"), text);
  assert(text.includes("AI 読み取り回数 27 先週データなし"), text);
});

Deno.test("先週比: 増は ▲ +差、減は ▼ -差、同じは ± 0、前週の行にキーが無ければ新規指標", () => {
  const report = makeReport({
    previous_metrics: {
      "account.users_new": 10,
      "account.active_users": 45,
      "practice.personal_practices": 30,
    },
    previous_email_sent_at: "2026-10-31T22:00:00+00:00",
  });
  const html = formatWeeklyReportHtml(report);
  assert(hasRow(html, "新規アカウント登録", "12 ▲ +2 先週 10"), visibleText(html));
  assert(hasRow(html, "アクティブユーザー (週内に何か登録した人)", "40 ▼ -5 先週 45"), visibleText(html));
  assert(hasRow(html, "練習登録", "30 ± 0 先週 30"), visibleText(html));
  assert(hasRow(html, "新規解約予約", "1 新規指標"), visibleText(html));
  // 主要指標の合計は、前週の行があれば provider・app の行が無くても 0 と比べる
  assert(visibleText(html).includes("有料会員 (3アプリ) 8 ▲ +8 先週 0"), visibleText(html));
});

Deno.test("metrics にある指標は、区分の表示名・動的キーの接尾辞・その他の指標まで全部出す (text と同じく落とさない)", () => {
  const report = makeReport({ metrics: { ...makeReport().metrics, "mystery.key": 9 } });
  const text = visibleText(formatWeeklyReportHtml(report));
  const { sections, others } = groupMetrics(report.metrics);
  for (const row of sections.flatMap((section) => section.rows)) {
    assert(text.includes(row.label), row.label);
  }
  assertEquals(others, ["mystery.key"]);
  assert(text.includes("mystery.key 9"), text);
});

Deno.test("動線: コホート人数と、各段階の人数・割合を出す (0人の段階も出す)", () => {
  const text = visibleText(formatWeeklyReportHtml(makeReport()));
  assert(text.includes("前週の新規登録者 10人 先週データなし が、登録から7日以内にしたこと"), text);
  assert(text.includes("7日以内に練習 4人 40% 先週データなし"), text);
  assert(text.includes("7日以内に大会・記録 0人 0% 先週データなし"), text);
  assert(text.includes("7日以内に目標 2人 20% 先週データなし"), text);
});

Deno.test("動線: 前週の行があれば、コホート人数と各段階にも text と同じ先週比を添える", () => {
  const report = makeReport({
    previous_metrics: { "funnel.cohort_size": 8, "funnel.practice": 4, "funnel.team": 3 },
    previous_email_sent_at: "2026-10-31T22:00:00+00:00",
  });
  const text = visibleText(formatWeeklyReportHtml(report));
  assert(text.includes("前週の新規登録者 10人 ▲ +2 先週 8 が"), text);
  assert(text.includes("7日以内に練習 4人 40% ± 0 先週 4"), text);
  assert(text.includes("7日以内にチーム参加 1人 10% ▼ -2 先週 3"), text);
  assert(text.includes("7日以内に目標 2人 20% 新規指標"), text);
});

Deno.test("動線: コホートが 0 人・キーが無い週はその旨を出す", () => {
  const zero = makeReport({ metrics: { "funnel.cohort_size": 0 } });
  assert(visibleText(formatWeeklyReportHtml(zero)).includes("前週の新規登録者はいませんでした"));
  const none = makeReport({ metrics: { "account.users_new": 1 } });
  assert(visibleText(formatWeeklyReportHtml(none)).includes("この週の動線のデータはありません"));
});

Deno.test("棒の幅は区分内の最大値に対する割合で、今週の値が最大の行は 100%", () => {
  const html = formatWeeklyReportHtml(makeReport({
    metrics: { "practice.personal_practices": 30, "practice.personal_logs": 15 },
  }));
  assert(html.includes("width:100%;height:7px"), "最大の行の棒が 100% でない");
  assert(html.includes("width:50%;height:7px"), "半分の行の棒が 50% でない");
});

Deno.test("課金のフローが無い週・前週が未送信の週は、text と同じ注記を出す", () => {
  const html = formatWeeklyReportHtml(makeReport({
    metrics: { "billing.premium_total.stripe": 1 },
    previous_metrics: { "billing.premium_total.stripe": 1 },
    previous_email_sent_at: null,
  }));
  const text = visibleText(html);
  assert(text.includes("新規有料・新規解約予約・有料終了: 比較なし (前週のスナップショットなし)"), text);
  assert(text.includes("※ 前週のレポートは未送信でした"), text);
});

Deno.test("DB 由来の文字列 (指標キー・未分類テーブル名) は HTML として解釈させない", () => {
  const html = formatWeeklyReportHtml(makeReport({
    metrics: { '<img src=x onerror="alert(1)">': 1 },
    uncategorized_tables: ["<script>alert(1)</script>"],
  }));
  assert(!html.includes("<img"), "指標キーがタグとして出ている");
  assert(!html.includes("<script>"), "テーブル名がタグとして出ている");
  assert(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
  assert(visibleText(html).includes('<img src=x onerror="alert(1)"> 1'));
});

Deno.test("escapeHtml: & < > \" ' を実体参照にする", () => {
  assertEquals(escapeHtml(`a&b<c>d"e'f`), "a&amp;b&lt;c&gt;d&quot;e&#39;f");
});
