/**
 * utils/scannerHandoffImport.ts — 個人の取り込みで Free の上限までタイムを切る純関数 (A7、成功条件 23)
 *
 * 仕様: docs/specs/scanner-handoff.md §2 A7
 *   取り込むメニューは getPracticeTimeAllowance(0, isPremium) (Free は 18 件) までに切る。
 *   切ったかどうかを返し、画面は forms.premium.practiceTimeLimit を見出し common.notice で出す。
 *   チームの limitTimes (TeamPracticeLogBulkFormScreen.tsx:542-549) と同じく、入力のある (time > 0) タイムを
 *   先頭から数える。
 *
 * ★ ファイル名・関数名は QA が決めた (Contract は「純関数にして単体テストする」とだけ書いている):
 *   limitHandoffTimes<T extends { time: number }>(times: T[], isPremium: boolean): { times: T[]; truncated: boolean }
 */

import { describe, expect, it } from "vitest";
import { FREE_PLAN_LIMITS } from "@apps/shared/constants/premium";
import { limitHandoffTimes } from "../scannerHandoffImport";

const entries = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ setNumber: Math.floor(i / 6) + 1, repNumber: (i % 6) + 1, time: 30 + i }));

describe("limitHandoffTimes", () => {
  it("Free の上限は本体の FREE_PLAN_LIMITS.PRACTICE_TIMES_PER_LOG (18) と同じ", () => {
    expect(FREE_PLAN_LIMITS.PRACTICE_TIMES_PER_LOG).toBe(18);
  });

  it("Free: 18 件はそのまま (切らない)", () => {
    const input = entries(18);
    const result = limitHandoffTimes(input, false);
    expect(result.truncated).toBe(false);
    expect(result.times).toEqual(input);
  });

  it("Free: 19 件は先頭の 18 件に切り、truncated を返す", () => {
    const input = entries(19);
    const result = limitHandoffTimes(input, false);
    expect(result.truncated).toBe(true);
    expect(result.times).toEqual(input.slice(0, 18));
  });

  it("Free: 1000 件 (50本×20セット) でも 18 件", () => {
    expect(limitHandoffTimes(entries(1000), false).times).toHaveLength(18);
  });

  it("Premium: 19 件でも切らない", () => {
    const input = entries(19);
    expect(limitHandoffTimes(input, true)).toEqual({ times: input, truncated: false });
  });

  it("Premium: 1000 件でも切らない", () => {
    expect(limitHandoffTimes(entries(1000), true).times).toHaveLength(1000);
  });

  it("time が 0 以下 (空欄) は数えない", () => {
    const input = [...entries(18), { setNumber: 4, repNumber: 1, time: 0 }];
    const result = limitHandoffTimes(input, false);
    expect(result.truncated).toBe(false);
    expect(result.times.filter((t) => t.time > 0)).toHaveLength(18);
  });

  it("0 件は空のまま", () => {
    expect(limitHandoffTimes([], false)).toEqual({ times: [], truncated: false });
  });

  it("入力の配列を書き換えない", () => {
    const input = entries(19);
    limitHandoffTimes(input, false);
    expect(input).toHaveLength(19);
  });
});
