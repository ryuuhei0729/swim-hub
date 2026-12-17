/**
 * timesInGrid (web) — 表示中 (セット数 × 本数の範囲内) のタイムだけを返す (PRA-32)
 *
 * 対象: apps/web/components/forms/practice-log/utils/timesInGrid.ts
 * 練習記録の保存 (usePracticeTabSave)・件数と平均 (PracticeMenuItem)・Free の上限判定 (PracticeTabModal)・
 * タイム入力に渡す初期値が、すべてこの関数を通す。
 */
import { describe, expect, it } from "vitest";
import { timesInGrid } from "@/components/forms/practice-log/utils/timesInGrid";

const t = (setNumber: number, repNumber: number) => ({ setNumber, repNumber, time: 30 });

describe("timesInGrid (PRA-32)", () => {
  const all = [t(1, 1), t(1, 2), t(1, 3), t(2, 1), t(2, 2), t(2, 3)];

  it("範囲内 (セット ≤ sets かつ 本 ≤ reps) のタイムだけを返す", () => {
    expect(timesInGrid({ sets: 1, reps: 2, times: all })).toEqual([t(1, 1), t(1, 2)]);
  });

  it("境界: セット数・本数ちょうどのマスは範囲内", () => {
    expect(timesInGrid({ sets: 2, reps: 3, times: all })).toEqual(all);
  });

  it("本数だけ・セットだけ減らした場合も、それぞれ範囲外を除く", () => {
    expect(timesInGrid({ sets: 2, reps: 1, times: all })).toEqual([t(1, 1), t(2, 1)]);
    expect(timesInGrid({ sets: 1, reps: 3, times: all })).toEqual([t(1, 1), t(1, 2), t(1, 3)]);
  });

  it("本数・セットが空欄 ('') のときは 1 として扱う (フォームの表示と同じ)", () => {
    expect(timesInGrid({ sets: "", reps: "", times: all })).toEqual([t(1, 1)]);
  });

  it("times が無ければ空の配列", () => {
    expect(timesInGrid({ sets: 2, reps: 2 })).toEqual([]);
  });

  it("元の配列は変えない", () => {
    const copy = [...all];
    timesInGrid({ sets: 1, reps: 1, times: all });
    expect(all).toEqual(copy);
  });
});
