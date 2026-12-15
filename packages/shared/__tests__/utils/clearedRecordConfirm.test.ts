/**
 * 大会記録の代理入力で、タイムを空にした既存記録 (= 保存すると削除される) を数える
 * (Sprint Contract v2 D4、2026-12-14)
 *
 * 置き場所 (QA が Phase A で決めた名前): packages/shared/utils/recordSaveDiff.ts
 *   findClearedExistingRecordNames(rows, existingRecordIds): string[]
 *     行は残っているのにタイムが空 (time <= 0) で、既存記録 (existingRecordIds に id がある) の行の
 *     選手名を、行の並び順で返す。同じ選手が複数行でも 1 回だけ。新規の行 (既存記録でない) は数えない
 *   summarizeNamesForConfirm(names, max = 5): { shown: string[]; restCount: number }
 *     確認ダイアログに出す名前 (先頭 max 名) と「ほか N 名」の N
 * mobile・web の saveStyleRecords はこの関数で数え、確認が要るときは書き込む前に止める
 * (mobile は teamRecordBulk.deleteAllRecords.test.ts で確かめる)。
 */
import { describe, expect, it } from "vitest";
import {
  findClearedExistingRecordNames,
  summarizeNamesForConfirm,
} from "../../utils/recordSaveDiff";

const row = (id: string, memberName: string, time: number, memberKey = `user-${memberName}`) => ({
  id,
  memberKey,
  memberName,
  time,
});

describe("findClearedExistingRecordNames (v2 D4)", () => {
  it("既存記録の行でタイムが空 (0) のものだけを、行の順に返す", () => {
    const rows = [row("rec-1", "佐藤", 0), row("rec-2", "田中", 30.12), row("rec-3", "鈴木", 0)];
    expect(findClearedExistingRecordNames(rows, new Set(["rec-1", "rec-2", "rec-3"]))).toEqual(["佐藤", "鈴木"]);
  });

  it("新規の行 (既存記録でない) はタイムが空でも数えない", () => {
    const rows = [row("entry-1", "佐藤", 0), row("draft-2", "田中", 0)];
    expect(findClearedExistingRecordNames(rows, new Set(["rec-9"]))).toEqual([]);
  });

  it("タイムが入っている既存記録は数えない (更新になるだけ)", () => {
    expect(findClearedExistingRecordNames([row("rec-1", "佐藤", 59.99)], new Set(["rec-1"]))).toEqual([]);
  });

  it("負の値・NaN も空として数える (time <= 0 または数でない)", () => {
    const rows = [row("rec-1", "佐藤", -1), row("rec-2", "田中", Number.NaN)];
    expect(findClearedExistingRecordNames(rows, new Set(["rec-1", "rec-2"]))).toEqual(["佐藤", "田中"]);
  });

  it("同じ選手が複数行 (組) あっても名前は 1 回だけ", () => {
    const rows = [row("rec-1", "佐藤", 0), row("rec-2", "佐藤", 0)];
    expect(findClearedExistingRecordNames(rows, new Set(["rec-1", "rec-2"]))).toEqual(["佐藤"]);
  });

  it("同姓同名の別の選手は、それぞれ数える (名前ではなく選手で重複を除く)", () => {
    const rows = [row("rec-1", "佐藤", 0, "user-a"), row("rec-2", "佐藤", 0, "user-b")];
    expect(findClearedExistingRecordNames(rows, new Set(["rec-1", "rec-2"]))).toEqual(["佐藤", "佐藤"]);
  });

  it("選手が決まっていない行 (memberKey が空) は行ごとに数える", () => {
    const rows = [row("rec-1", "未選択", 0, ""), row("rec-2", "未選択", 0, "")];
    expect(findClearedExistingRecordNames(rows, new Set(["rec-1", "rec-2"]))).toEqual(["未選択", "未選択"]);
  });

  it("行が空なら空配列", () => {
    expect(findClearedExistingRecordNames([], new Set(["rec-1"]))).toEqual([]);
  });
});

describe("summarizeNamesForConfirm (v2 D4)", () => {
  const names = (n: number) => Array.from({ length: n }, (_, i) => `選手${i + 1}`);

  it("5 名以下は全員を出し、ほか 0 名", () => {
    expect(summarizeNamesForConfirm(names(5))).toEqual({ shown: names(5), restCount: 0 });
  });

  it("6 名は先頭 5 名と「ほか 1 名」(境界)", () => {
    expect(summarizeNamesForConfirm(names(6))).toEqual({ shown: names(5), restCount: 1 });
  });

  it("12 名は先頭 5 名と「ほか 7 名」", () => {
    expect(summarizeNamesForConfirm(names(12))).toEqual({ shown: names(5), restCount: 7 });
  });

  it("max を渡すとその人数まで出す", () => {
    expect(summarizeNamesForConfirm(names(4), 3)).toEqual({ shown: names(3), restCount: 1 });
  });

  it("0 名は空", () => {
    expect(summarizeNamesForConfirm([])).toEqual({ shown: [], restCount: 0 });
  });
});
