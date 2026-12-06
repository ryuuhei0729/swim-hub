// =============================================================================
// teamSchedule.test.ts - チームタブ「予定」の絞り込みと並び順
// =============================================================================
//   種類 (全て / 練習 / 大会) は択一、「過去」は独立したオン/オフ。組み合わせて使う。
//   [SC-1] 過去オフ × 全て: 今日以降の練習と大会を日付の近い順。同じ日は練習が先
//   [SC-2] 過去オフ × 練習 / 大会: 今日以降のその種類だけ
//   [SC-3] 過去オン × 全て / 練習 / 大会: 昨日以前のその種類を新しい順
//   [SC-4] 今日の予定は過去オフ側に入る (大会カードの過去判定と同じ基準)
//   [SC-5] 月ごとの区切り: 並び順のまま月で区切る。日付が読めない予定は捨てずに最後にまとめる

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Competition, Practice } from "@swim-hub/shared/types";

import { buildScheduleItems, groupScheduleByMonth, type ScheduleItem } from "../teamSchedule";

const practice = (id: string, date: string) => ({ id, date }) as Practice;
const competition = (id: string, date: string) => ({ id, date }) as Competition;

const practices = [
  practice("p-past", "2026-11-10"),
  practice("p-today", "2026-11-13"),
  practice("p-future", "2026-11-20"),
];
const competitions = [
  competition("c-past", "2026-11-08"),
  competition("c-future", "2026-11-13"),
  competition("c-far", "2026-12-01"),
];

const keys = (kind: Parameters<typeof buildScheduleItems>[2], showPast: boolean) =>
  buildScheduleItems(practices, competitions, kind, showPast).map((item) => item.key);

describe("buildScheduleItems", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 10, 13, 9, 0, 0)); // 2026-11-13 (ローカル)
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("[SC-1][SC-4] 過去オフ × 全て: 今日以降を日付の近い順、同じ日は練習が先", () => {
    expect(keys("all", false)).toEqual(["p-p-today", "c-c-future", "p-p-future", "c-c-far"]);
  });

  it("[SC-2] 過去オフ × 練習: 今日以降の練習だけ", () => {
    expect(keys("practices", false)).toEqual(["p-p-today", "p-p-future"]);
  });

  it("[SC-2] 過去オフ × 大会: 今日以降の大会だけ", () => {
    expect(keys("competitions", false)).toEqual(["c-c-future", "c-c-far"]);
  });

  it("[SC-3] 過去オン × 全て: 昨日以前の練習と大会を新しい順", () => {
    expect(keys("all", true)).toEqual(["p-p-past", "c-c-past"]);
  });

  it("[SC-3] 過去オン × 練習: 昨日以前の練習だけ", () => {
    expect(keys("practices", true)).toEqual(["p-p-past"]);
  });

  it("[SC-3] 過去オン × 大会: 昨日以前の大会だけ", () => {
    expect(keys("competitions", true)).toEqual(["c-c-past"]);
  });

  it("元の配列を並べ替えない (react-query のキャッシュを壊さない)", () => {
    const before = practices.map((p) => p.id);
    buildScheduleItems(practices, competitions, "all", true);
    expect(practices.map((p) => p.id)).toEqual(before);
  });
});

describe("groupScheduleByMonth [SC-5]", () => {
  const item = (key: string, date: string): ScheduleItem => ({
    kind: "practice",
    key,
    date,
    practice: practice(key, date),
  });

  it("今後の並び (古い順) は古い月から区切る", () => {
    const groups = groupScheduleByMonth([
      item("a", "2026-11-28"),
      item("b", "2026-11-30"),
      item("c", "2026-12-01"),
      item("d", "2027-01-05"),
    ]);
    expect(groups.map((g) => g.key)).toEqual(["2026-11", "2026-12", "2027-01"]);
    expect(groups[0]?.items.map((i) => i.key)).toEqual(["a", "b"]);
    expect(groups[0]?.monthStart).toEqual(new Date(2026, 10, 1));
  });

  it("過去の並び (新しい順) は新しい月から区切る", () => {
    const groups = groupScheduleByMonth([
      item("a", "2026-11-02"),
      item("b", "2026-10-31"),
      item("c", "2026-10-01"),
    ]);
    expect(groups.map((g) => g.key)).toEqual(["2026-11", "2026-10"]);
    expect(groups[1]?.items.map((i) => i.key)).toEqual(["b", "c"]);
  });

  it("日付が読めない予定は捨てずに最後の invalid にまとめる", () => {
    const groups = groupScheduleByMonth([item("bad", "not-a-date"), item("a", "2026-11-28")]);
    expect(groups.map((g) => g.key)).toEqual(["2026-11", "invalid"]);
    expect(groups[1]?.monthStart).toBeNull();
    expect(groups[1]?.items.map((i) => i.key)).toEqual(["bad"]);
  });

  it("空なら空", () => {
    expect(groupScheduleByMonth([])).toEqual([]);
  });
});
