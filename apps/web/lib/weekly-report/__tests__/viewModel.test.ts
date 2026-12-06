// 週次レポートのページの表示データ (buildWeeklyReportView) のテスト。
// 先週比はメールと同じく「ちょうど7日前の行」とだけ比べ、推移は欠けた週を null (線が途切れる) にする。

import { describe, expect, it } from "vitest";

import {
  buildWeeklyReportView,
  shiftDate,
  TREND_WEEKS,
  type WeeklyReportRow,
} from "../viewModel";

function row(
  weekStart: string,
  metrics: Record<string, number>,
  overrides: Partial<WeeklyReportRow> = {},
): WeeklyReportRow {
  return {
    week_start: weekStart,
    // 2026-11-14 の週: JST の 11/14 00:00 〜 11/21 00:00
    period_start: `${shiftDate(weekStart, 1)}T15:00:00+00:00`,
    period_end: `${shiftDate(weekStart, -6)}T15:00:00+00:00`,
    // 土曜 07:00 JST = 金曜 22:00 UTC
    generated_at: `${shiftDate(weekStart, -6)}T22:00:05+00:00`,
    metrics,
    uncategorized_tables: [],
    email_sent_at: "2026-11-21T22:00:07+00:00",
    ...overrides,
  };
}

const CURRENT = {
  "account.users_new": 16,
  "account.active_users": 66,
  "billing.premium_total.stripe": 20,
  "billing.premium_total.revenuecat": 7,
  "billing.trialing": 2,
  "token.scanner.scan": 50,
  "token.swim-hub.scan": 21,
  "practice.personal_practices": 42,
  "funnel.cohort_size": 9,
  "funnel.practice": 6,
  "funnel.competition": 3,
  "mystery.key": 5,
};

const PREVIOUS = {
  "account.users_new": 9,
  "account.active_users": 60,
  "billing.premium_total.stripe": 25,
  "practice.personal_practices": 37,
};

describe("buildWeeklyReportView", () => {
  it("対象週の行が無ければ null", () => {
    expect(
      buildWeeklyReportView("2026-11-14", [row("2026-11-07", PREVIOUS)]),
    ).toBeNull();
  });

  it("期間と生成時刻を JST で出す", () => {
    const view = buildWeeklyReportView("2026-11-14", [
      row("2026-11-14", CURRENT),
    ]);
    expect(view?.periodLabel).toBe("2026/11/14 〜 2026/11/20");
    expect(view?.generatedLabel).toBe("2026/11/21 07:00");
  });

  it("主要指標: 有料会員は provider 別、AI 読み取りは app・種類別の合計。先週はちょうど7日前の行と比べる", () => {
    const view = buildWeeklyReportView("2026-11-14", [
      row("2026-11-14", CURRENT),
      row("2026-11-07", PREVIOUS),
    ]);
    expect(
      view?.kpis.map(({ label, value, previous }) => ({
        label,
        value,
        previous,
      })),
    ).toEqual([
      { label: "新規登録", value: 16, previous: 9 },
      { label: "アクティブユーザー", value: 66, previous: 60 },
      { label: "有料会員 (3アプリ)", value: 27, previous: 25 },
      // 集計の SQL は件数 0 の app・provider のキーを作らないので、行がある週の「キー無し」は 0
      { label: "AI 読み取り回数", value: 71, previous: 0 },
    ]);
  });

  it("有料会員・AI 読み取りのキーが1つも無い週は、行があれば 0 (「—」や「新規指標」にしない)", () => {
    const view = buildWeeklyReportView("2026-11-14", [
      row("2026-11-14", { "account.users_new": 1 }),
      row("2026-11-07", {
        "token.scanner.scan": 50,
        "billing.premium_total.stripe": 3,
      }),
    ]);
    expect(
      view?.kpis.slice(2).map(({ value, previous }) => ({ value, previous })),
    ).toEqual([
      { value: 0, previous: 3 },
      { value: 0, previous: 50 },
    ]);
    // 行の無い週は推移でも null のまま
    expect(view?.kpis[3]?.series.slice(-3)).toEqual([null, 50, 0]);
  });

  it("7日前の行が無ければ先週は no-data (14日前の行では比べない)", () => {
    const view = buildWeeklyReportView("2026-11-14", [
      row("2026-11-14", CURRENT),
      row("2026-10-31", PREVIOUS),
    ]);
    expect(view?.kpis.every((kpi) => kpi.previous === "no-data")).toBe(true);
    expect(
      view?.sections
        .flatMap((s) => s.rows)
        .every((r) => r.previous === "no-data"),
    ).toBe(true);
  });

  it(`推移は対象週までの ${TREND_WEEKS} 週を古い順に並べ、行の無い週・範囲外の行は使わない`, () => {
    const view = buildWeeklyReportView("2026-11-14", [
      row("2026-11-14", CURRENT),
      row("2026-10-31", { "account.users_new": 5 }),
      row("2026-08-29", { "account.users_new": 1 }),
      // 12週の範囲 (08-29 〜 11-14) より前
      row("2026-08-22", { "account.users_new": 99 }),
    ]);
    expect(view?.weeks).toHaveLength(TREND_WEEKS);
    expect(view?.weeks[0]).toEqual({ weekStart: "2026-08-29", label: "08/29" });
    expect(view?.weeks.at(-1)).toEqual({
      weekStart: "2026-11-14",
      label: "11/14",
    });
    const newUsers = view?.trend.find(
      (line) => line.label === "新規登録",
    )?.series;
    expect(newUsers).toEqual([
      1,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      5,
      null,
      16,
    ]);
    // 行はあってもキーが無い週も null
    const active = view?.trend.find(
      (line) => line.label === "アクティブユーザー",
    )?.series;
    expect(active?.[9]).toBeNull();
    expect(active?.[11]).toBe(66);
  });

  it("年をまたいでも7日刻みで週を並べる", () => {
    const view = buildWeeklyReportView("2027-01-09", [
      row("2027-01-09", CURRENT),
    ]);
    expect(view?.weeks.slice(-3).map((w) => w.weekStart)).toEqual([
      "2026-12-26",
      "2027-01-02",
      "2027-01-09",
    ]);
  });

  it("区分はメールと同じ表示名で 1〜8 を並べ、動線は割合付きで別に出し、表示名の無いキーは others に落とさず出す", () => {
    const view = buildWeeklyReportView("2026-11-14", [
      row("2026-11-14", CURRENT),
      row("2026-11-07", PREVIOUS),
    ]);
    expect(view?.sections.map((s) => s.heading)).toEqual([
      "1. アカウント・利用",
      "2. 個人の練習",
      "3. 個人の大会",
      "4. チーム",
      "5. 目標",
      "6. 課金",
      "7. Scanner (AI 読み取り)",
      "8. サポート",
    ]);
    expect(view?.sections[1]?.rows).toEqual([
      {
        key: "practice.personal_practices",
        label: "練習登録",
        value: 42,
        previous: 37,
      },
    ]);
    expect(view?.sections[5]?.rows.map((r) => r.label)).toContain(
      "有料会員数 (集計時点) / revenuecat",
    );
    expect(view?.funnel).toEqual({
      cohort: 9,
      steps: [
        { label: "7日以内に練習", value: 6, percent: 67 },
        { label: "7日以内に大会・記録", value: 3, percent: 33 },
      ],
    });
    expect(view?.others).toEqual([
      {
        key: "mystery.key",
        label: "mystery.key",
        value: 5,
        previous: "new-metric",
      },
    ]);
  });

  it("課金のフローの指標が無い週は、課金の区分に「比較なし」の注記を付ける", () => {
    const without = buildWeeklyReportView("2026-11-14", [
      row("2026-11-14", CURRENT),
    ]);
    expect(without?.sections[5]?.note).toContain("比較なし");
    const withFlow = buildWeeklyReportView("2026-11-14", [
      row("2026-11-14", { ...CURRENT, "billing.churned": 1 }),
    ]);
    expect(withFlow?.sections[5]?.note).toBeNull();
  });

  it("コホートが 0 人なら割合は null", () => {
    const view = buildWeeklyReportView("2026-11-14", [
      row("2026-11-14", { "funnel.cohort_size": 0, "funnel.practice": 0 }),
    ]);
    expect(view?.funnel).toEqual({
      cohort: 0,
      steps: [{ label: "7日以内に練習", value: 0, percent: null }],
    });
  });

  it("前週の行があって未送信なら previousUnsent", () => {
    const unsent = buildWeeklyReportView("2026-11-14", [
      row("2026-11-14", CURRENT),
      row("2026-11-07", PREVIOUS, { email_sent_at: null }),
    ]);
    expect(unsent?.previousUnsent).toBe(true);
    expect(
      buildWeeklyReportView("2026-11-14", [row("2026-11-14", CURRENT)])
        ?.previousUnsent,
    ).toBe(false);
  });
});
