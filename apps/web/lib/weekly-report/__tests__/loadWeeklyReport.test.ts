// 週次レポートのページのデータ読み込み (loadWeeklyReportRows) のテスト。
// 署名・週の形式・secret のどれかが合わなければ、DB を読まずに null (ページは 404) を返す。

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { signWeekStart } from "../../../../../supabase/functions/_shared/weekly-report-signature";

vi.mock("server-only", () => ({}));

const query = vi.hoisted(() => ({
  calls: [] as [string, ...unknown[]][],
  result: { data: [] as unknown[], error: null as { message: string } | null },
}));

vi.mock("@/lib/supabase-server", () => ({
  createAdminClient: vi.fn(() => {
    const builder = {
      from: (...args: unknown[]) => (
        query.calls.push(["from", ...args]),
        builder
      ),
      select: (...args: unknown[]) => (
        query.calls.push(["select", ...args]),
        builder
      ),
      gte: (...args: unknown[]) => (
        query.calls.push(["gte", ...args]),
        builder
      ),
      lte: (...args: unknown[]) => (
        query.calls.push(["lte", ...args]),
        Promise.resolve(query.result)
      ),
    };
    return builder;
  }),
}));

const { loadWeeklyReportRows } = await import("../loadWeeklyReport");

const SECRET = "test-view-secret";
const WEEK = "2026-11-14";

beforeEach(() => {
  query.calls = [];
  query.result = { data: [], error: null };
  vi.stubEnv("WEEKLY_REPORT_VIEW_SECRET", SECRET);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("loadWeeklyReportRows", () => {
  it("正しい署名なら、対象週までの12週を week_start の範囲で読み、metrics の数値以外を捨てる", async () => {
    query.result = {
      data: [
        {
          week_start: WEEK,
          period_start: "2026-11-13T15:00:00+00:00",
          period_end: "2026-11-20T15:00:00+00:00",
          generated_at: "2026-11-20T22:00:05+00:00",
          metrics: { "account.users_new": 3, broken: "x", nested: { a: 1 } },
          uncategorized_tables: [],
          email_sent_at: null,
        },
      ],
      error: null,
    };
    const rows = await loadWeeklyReportRows(
      WEEK,
      await signWeekStart(SECRET, WEEK),
    );
    expect(rows?.[0]?.metrics).toEqual({ "account.users_new": 3 });
    expect(query.calls).toEqual([
      ["from", "weekly_usage_reports"],
      [
        "select",
        "week_start, period_start, period_end, generated_at, metrics, uncategorized_tables, email_sent_at",
      ],
      ["gte", "week_start", "2026-08-29"],
      ["lte", "week_start", WEEK],
    ]);
  });

  it("別の週の署名・別の鍵の署名・署名なしは null で、DB を読まない", async () => {
    for (const sig of [
      await signWeekStart(SECRET, "2026-11-07"),
      await signWeekStart("other", WEEK),
      "",
    ]) {
      expect(await loadWeeklyReportRows(WEEK, sig)).toBeNull();
    }
    expect(query.calls).toEqual([]);
  });

  it.each([
    ["secret が未設定", undefined],
    ["secret が空文字", ""],
  ])(
    "%sなら、署名が合っていても null で、DB を読まない",
    async (_label, secret) => {
      const sig = await signWeekStart(SECRET, WEEK);
      vi.stubEnv("WEEKLY_REPORT_VIEW_SECRET", secret);
      expect(await loadWeeklyReportRows(WEEK, sig)).toBeNull();
      expect(query.calls).toEqual([]);
    },
  );

  it.each([
    "2026-11-13",
    "2026-02-30",
    "2026-11-14x",
    "20261114",
    "../2026-11-14",
  ])(
    "土曜の yyyy-MM-dd でない週 (%s) は、その週の署名があっても null",
    async (week) => {
      expect(
        await loadWeeklyReportRows(week, await signWeekStart(SECRET, week)),
      ).toBeNull();
      expect(query.calls).toEqual([]);
    },
  );

  it("DB の読み取りに失敗したら例外にする (ページのエラー表示に任せる)", async () => {
    query.result = { data: [], error: { message: "boom" } };
    await expect(
      loadWeeklyReportRows(WEEK, await signWeekStart(SECRET, WEEK)),
    ).rejects.toThrow("boom");
  });
});
