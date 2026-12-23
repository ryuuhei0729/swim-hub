/**
 * 練習タイムの入力欄 1マス分の状態遷移 (web / mobile・個人 / 代理入力の4画面が共通で使う)。
 * web は入力欄の新しい値 (change)、mobile は打ったキー (press) から呼ぶので、両方で同じ結果になることも確かめる。
 */
import { describe, expect, it } from "vitest";
import {
  changeQuickTimeCell,
  confirmQuickTimeCell,
  focusQuickTimeCell,
  isQuickTimeCellFilled,
  pressQuickTimeCell,
  quickTimeInputSource,
  savedTimeCell,
  stripQuickTimeCell,
  type QuickTimeCell,
} from "../../utils/quickTimeCell";

const EMPTY: QuickTimeCell = { time: 0, displayValue: "" };
type Type = (cell: QuickTimeCell, key: string) => QuickTimeCell;

const byKey: Type = (cell, key) => pressQuickTimeCell(cell, key);
const byText: Type = (cell, key) => {
  const now = cell.displayValue ?? "";
  return changeQuickTimeCell(cell, key === "Backspace" ? now.slice(0, -1) : now + key);
};

describe.each([
  ["mobile (キー)", byKey],
  ["web (入力欄の値)", byText],
])("2本目以降のマス — %s", (_label, type) => {
  const enter = (previous: number, keys: string[]) =>
    keys.reduce(type, focusQuickTimeCell(EMPTY, previous));
  const typed = (previous: number, keys: string) => confirmQuickTimeCell(enter(previous, [...keys])).cell;

  it("前の本 45.6: 「4」→ 7 で「47.」→「.」でも「47.」→ 8 で「47.8」", () => {
    expect(enter(45.6, []).displayValue).toBe("4");
    expect(enter(45.6, ["7"]).displayValue).toBe("47.");
    expect(enter(45.6, ["7", "."]).displayValue).toBe("47.");
    expect(enter(45.6, ["7", ".", "."]).displayValue).toBe("47.");
    expect(enter(45.6, ["7", ".", "8"])).toMatchObject({ displayValue: "47.8", time: 47.8 });
  });

  it.each([
    [45.6, "78", 47.8],
    [45.6, "7.8", 47.8],
    [45.6, "7,8", 47.8],
    [45.6, "47.8", 47.8],
    [45.6, "51.2", 51.2],
    [65.3, "62", 66.2],
    [65.3, "1.12.4", 72.4],
    [58.5, "605", 60.5],
    [33.2, "2.54", 32.54],
    [33.2, "105.3", 105.3],
    [0, "456", 45.6],
  ])("前の本 %s で「%s」と打つと %s", (previous, keys, expected) => {
    expect(typed(previous, keys).time).toBeCloseTo(expected, 5);
  });

  it("Backspace で、打った数字 → 先に入れた数字の順に消える", () => {
    expect(enter(45.6, ["7", "8", "Backspace"]).displayValue).toBe("47.");
    expect(enter(45.6, ["7", "Backspace"]).displayValue).toBe("4");
    expect(enter(45.6, ["Backspace", "5", "1", "2"])).toMatchObject({ displayValue: "51.2", time: 51.2 });
  });

  it("一の位まで打たずに離れると、空に戻る", () => {
    expect(typed(45.6, "")).toMatchObject({ time: 0, displayValue: "" });
    expect(isQuickTimeCellFilled(enter(45.6, []))).toBe(false);
    expect(isQuickTimeCellFilled(enter(45.6, ["7"]))).toBe(true);
  });
});

describe("mobile のキー入力", () => {
  it("文字にならないキーは無視する", () => {
    const cell = focusQuickTimeCell(EMPTY, 45.6);
    expect(pressQuickTimeCell(cell, "Enter")).toBe(cell);
    expect(pressQuickTimeCell(cell, "")).toBe(cell);
  });

  it("全選択して打ち直すと、先に入れた十の位は使わない", () => {
    const start = pressQuickTimeCell(focusQuickTimeCell(EMPTY, 45.6), "3", { replacedFromStart: true });
    expect(["1", "2"].reduce(byKey, start)).toMatchObject({ displayValue: "31.2", time: 31.2 });
    const cleared = pressQuickTimeCell(focusQuickTimeCell(EMPTY, 65.3), "Backspace", { replacedFromStart: true });
    expect(cleared.displayValue).toBe("");
  });

  it("空のマス・マスク入力のマスはキーで、1本目と既に値があるマスは文字列で受け取る", () => {
    expect(quickTimeInputSource(EMPTY, true)).toBe("text");
    expect(quickTimeInputSource(EMPTY, false)).toBe("keys");
    expect(quickTimeInputSource(focusQuickTimeCell(EMPTY, 45.6), false)).toBe("keys");
    expect(quickTimeInputSource(savedTimeCell(33.21, "33.21"), false)).toBe("text");
  });
});

describe("自由入力 (1本目・既に値があるマス)", () => {
  it("確定で解釈し、もう一度離れても百分の一秒は落ちない", () => {
    const once = confirmQuickTimeCell(changeQuickTimeCell(EMPTY, "33.21")).cell;
    expect(once).toMatchObject({ time: 33.21, displayValue: "33.2" });
    expect(confirmQuickTimeCell(once).cell.time).toBe(33.21);
  });

  it("読み込んだタイムは、フォーカスして離れても値も表示も変わらない", () => {
    const saved = savedTimeCell(33.21, "33.21");
    expect(confirmQuickTimeCell(focusQuickTimeCell(saved, 45.6)).cell).toEqual(saved);
  });

  it("「3-2」は引き継ぎ元の十の位を使い、空にすると引き継ぎをやめる", () => {
    const context = confirmQuickTimeCell(changeQuickTimeCell(EMPTY, "33-2")).context;
    expect(confirmQuickTimeCell(changeQuickTimeCell(EMPTY, "4-5"), context).cell.time).toBe(34.5);
    // 1:12.2 を消して「33-3」と打ち直すと、分を引き継がず 33.3
    const cleared = changeQuickTimeCell(savedTimeCell(72.2, "1:12.20"), "");
    const retyped = changeQuickTimeCell(cleared, "33-3");
    expect(confirmQuickTimeCell(retyped, { minutes: 1, tensDigit: 1 }).cell.time).toBe(33.3);
  });

  it("「33.5」「8.7」には、画面が渡す別の本の分や十の位を付けない。直前の本の分は「12-2」で引き継ぐ", () => {
    const other = { minutes: 1, tensDigit: 0 };
    expect(confirmQuickTimeCell(changeQuickTimeCell(EMPTY, "33.5"), other).cell.time).toBe(33.5);
    const tens = { minutes: 0, tensDigit: 1 };
    expect(confirmQuickTimeCell(changeQuickTimeCell(savedTimeCell(8.5, "8.50"), "8.7"), tens).cell.time).toBe(8.7);
    expect(confirmQuickTimeCell(changeQuickTimeCell(EMPTY, "3-2"), other).cell.time).toBe(63.2);
    const typed = [..."12-2"].reduce(byText, focusQuickTimeCell(EMPTY, 65.3));
    expect(confirmQuickTimeCell(typed).cell.time).toBe(72.2);
  });

  it("保存に渡すときは、途中経過を落とす", () => {
    const cell = byKey(byKey(focusQuickTimeCell({ ...EMPTY, repNumber: 2 } as QuickTimeCell, 45.6), "7"), "8");
    expect(stripQuickTimeCell(cell)).toEqual({ repNumber: 2, time: 47.8, displayValue: "47.8" });
  });
});
