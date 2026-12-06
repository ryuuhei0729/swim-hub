// =============================================================================
// Free プランのスプリット上限 (純関数) — Sprint Contract timer-handoff §2 A4 / 成功条件 17
//
// 既存の CompetitionTabForm の上限ロジック (課金対象 FREE_PLAN_LIMITS.SPLIT_TIMES_PER_RECORD 件・
// ゴール (distance === raceDistance) は数えない) を純関数に切り出したもの。
// SwimHub Timer からの受け渡し分は「上書き」として既存件数 0 から数える。
//
// raceDistance は、種目を選ぶ前は受け渡しデータの race_distance、選んだ後は種目の距離が入る。
// 「ラップ 3 + ゴール」の計測が、種目選択の前後どちらでも 3 件とも残ることを境界で確かめる。
// =============================================================================

import { describe, expect, it } from "vitest";
import { FREE_PLAN_LIMITS } from "@apps/shared/constants/premium";
import { countBillableSplitTimes, limitSplitTimesForFreePlan } from "@/utils/splitTimeLimit";

const laps = (...distances: Array<number | string>) =>
  distances.map((distance, i) => ({ distance, splitTime: 10 * (i + 1) }));

describe("前提", () => {
  it("Free の上限は 3 件 (この上限を前提に境界を書いている)", () => {
    expect(FREE_PLAN_LIMITS.SPLIT_TIMES_PER_RECORD).toBe(3);
  });
});

describe("countBillableSplitTimes", () => {
  it("ゴール (raceDistance と同じ距離) は数えない", () => {
    expect(countBillableSplitTimes(laps(25, 50, 75, 100), 100)).toBe(3);
  });

  it("raceDistance が分からない (種目選択前で距離も無い) ときは全件を数える", () => {
    expect(countBillableSplitTimes(laps(25, 50, 75), null)).toBe(3);
    expect(countBillableSplitTimes(laps(25, 50, 75), undefined)).toBe(3);
  });

  it("小数の距離 (12.5) もゴールとして扱える", () => {
    expect(countBillableSplitTimes(laps(5, 10, 12.5), 12.5)).toBe(2);
  });
});

describe("limitSplitTimesForFreePlan", () => {
  it("Premium は切らない", () => {
    const input = laps(25, 50, 75, 100, 125, 150, 175);
    const result = limitSplitTimesForFreePlan(input, { isPremium: true, raceDistance: 200 });
    expect(result.splitTimes).toEqual(input);
    expect(result.droppedCount).toBe(0);
  });

  it("Free: ちょうど 3 件 (ラップ 3・ゴール無し) は切らない", () => {
    const input = laps(25, 50, 75);
    const result = limitSplitTimesForFreePlan(input, { isPremium: false, raceDistance: 100 });
    expect(result.splitTimes).toEqual(input);
    expect(result.droppedCount).toBe(0);
  });

  it("Free: 4 件は先頭から 3 件に切り、落とした件数を返す", () => {
    const input = laps(25, 50, 75, 100);
    const result = limitSplitTimesForFreePlan(input, { isPremium: false, raceDistance: 200 });
    expect(result.splitTimes).toEqual(input.slice(0, 3));
    expect(result.droppedCount).toBe(1);
  });

  it("Free: 7 件 (200m の 25m ごと) は 25 / 50 / 75 を残して 4 件落とす", () => {
    const input = laps(25, 50, 75, 100, 125, 150, 175);
    const result = limitSplitTimesForFreePlan(input, { isPremium: false, raceDistance: 200 });
    expect(result.splitTimes.map((s) => s.distance)).toEqual([25, 50, 75]);
    expect(result.droppedCount).toBe(4);
  });

  it("Free: ラップ 3 + ゴール (種目選択後) は 4 件とも残る (ゴールは数えない)", () => {
    const input = laps(25, 50, 75, 100);
    const result = limitSplitTimesForFreePlan(input, { isPremium: false, raceDistance: 100 });
    expect(result.splitTimes).toEqual(input);
    expect(result.droppedCount).toBe(0);
  });

  it("Free: ラップ 4 + ゴールは、ゴールを残してラップを 3 件に切る", () => {
    const input = laps(20, 40, 60, 80, 100);
    const result = limitSplitTimesForFreePlan(input, { isPremium: false, raceDistance: 100 });
    expect(result.splitTimes.map((s) => s.distance)).toEqual([20, 40, 60, 100]);
    expect(result.droppedCount).toBe(1);
  });

  it("Free: 受け渡し分は既存件数 0 から数える (既定)。既存件数を渡したときだけ残り枠で切る", () => {
    const input = laps(25, 50, 75);
    expect(limitSplitTimesForFreePlan(input, { isPremium: false, raceDistance: 100 }).droppedCount).toBe(0);
    const appended = limitSplitTimesForFreePlan(input, {
      isPremium: false,
      raceDistance: 100,
      existingBillableCount: 2,
    });
    expect(appended.splitTimes.map((s) => s.distance)).toEqual([25]);
    expect(appended.droppedCount).toBe(2);
  });

  it("Free: 0 件は 0 件のまま", () => {
    const result = limitSplitTimesForFreePlan([], { isPremium: false, raceDistance: 100 });
    expect(result.splitTimes).toEqual([]);
    expect(result.droppedCount).toBe(0);
  });
});
