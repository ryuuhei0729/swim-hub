/**
 * applyQuickMaskInput (web の TimeInputModal のマスク入力) の境界値表
 *
 * 2本目以降のセルは、前の本の十の位 (60秒以上なら「分.十の位」) が先に入っている。
 * 以前は「打てる桁を超えた数字と『.』を捨てる」ため、いつもどおり全部の桁を打つと
 * 別の値になっていた (33.2 のセルで「33.2」→ 33.3、1:05.3 のセルで「1.05.3」→ 1:01.0、
 * 58.5 のセルで「605」→ 56.0、全選択して「33.21」を貼り付け → 33.2、Backspace で分の区切りを
 * 消すと「1」が十の位になる)。ユーザーが打ったとおりの値になることを確かめる。
 *
 * 確定 (blur / Enter) は TimeInputModal と同じく、マスク入力ならその時点の値、自由入力に
 * 切り替わっていれば、桁のあふれ (貼り付けを含む) で切り替わったセルは parseQuickOverflowText
 * (前の本の十の位・分を引き継がない)、区切り文字で切り替わったセルは parseQuickTime
 * (前の本の十の位・分を引き継ぐ) → parseTime の順で解釈する。
 */
import { describe, expect, it } from "vitest";

import {
  EMPTY_QUICK_MASK_STATE,
  applyQuickMaskInput,
  parseQuickOverflowText,
  quickMaskResult,
  quickTimeContextFromSeconds,
  seedFromSeconds,
  type QuickMaskInputResult,
} from "../../utils/quickTimeMask";
import { parseQuickTime } from "../../utils/quickTimeParser";
import { parseTime } from "../../utils/time";

/** キー操作。"BS" は Backspace、{ paste } は全選択して貼り付け */
type Key = string | { paste: string };

/** 前の本のタイムでシードを入れ、keys を順に打ったときの表示と確定値 */
function typeIntoCell(prevTime: number | null, keys: readonly Key[]) {
  let result: QuickMaskInputResult = quickMaskResult(
    prevTime
      ? { seed: seedFromSeconds(prevTime), typed: "", keys: "" }
      : EMPTY_QUICK_MASK_STATE,
  );
  for (const key of keys) {
    const display = result.displayValue;
    if (result.kind === "free") {
      // 自由入力に切り替わった後は、打った文字がそのまま入る
      result = {
        ...result,
        displayValue:
          key === "BS"
            ? display.slice(0, -1)
            : typeof key === "string"
              ? display + key
              : key.paste,
      };
      continue;
    }
    if (typeof key !== "string") {
      result = applyQuickMaskInput(result.state, key.paste, {
        replacedFromStart: true,
      });
    } else if (key === "BS") {
      result = applyQuickMaskInput(result.state, display.slice(0, -1));
    } else {
      // 1文字ずつ打つ (onChange は1キーごとに来る)
      for (const ch of key) {
        if (result.kind === "free") {
          result = {
            kind: "free",
            displayValue: result.displayValue + ch,
            fromOverflow: result.fromOverflow,
          };
        } else {
          result = applyQuickMaskInput(result.state, result.displayValue + ch);
        }
      }
    }
  }
  if (result.kind === "mask") {
    return {
      display: result.displayValue,
      time: Math.round(result.time * 100) / 100,
      mode: "mask",
    };
  }
  let time: number;
  if (result.fromOverflow) {
    time = parseQuickOverflowText(result.displayValue);
  } else {
    const parsed = parseQuickTime(
      result.displayValue,
      quickTimeContextFromSeconds(prevTime ?? 0),
    );
    time = parsed ? parsed.time : parseTime(result.displayValue);
  }
  return {
    display: result.displayValue,
    time: Math.round(time * 100) / 100,
    mode: "free",
  };
}

describe("applyQuickMaskInput — いつもどおり全部の桁を打っても、打ったとおりの値になる", () => {
  it.each<[string, number | null, Key[], number, string]>([
    // [説明, 前の本, 打つキー, 確定値, 表示]
    ["続きの数字だけ (従来どおり)", 33.2, ["45"], 34.5, "34.5"],
    ["自動の「.」の位置で「.」を打っても同じ", 33.2, ["4.5"], 34.5, "34.5"],
    ["分つきの続き (従来どおり)", 65.3, ["83"], 68.3, "1.08.3"],
    [
      "33.2 のセルで「33.2」と全部打つ (以前は 33.3)",
      33.2,
      ["33.2"],
      33.2,
      "33.2",
    ],
    ["33.2 のセルで「34.5」と全部打つ", 33.2, ["34.5"], 34.5, "34.5"],
    [
      "1:05.3 のセルで「1.05.3」と全部打つ (以前は 1:01.0)",
      65.3,
      ["1.05.3"],
      65.3,
      "1.05.3",
    ],
    ["1:05.3 のセルで「1.12.4」と全部打つ", 65.3, ["1.12.4"], 72.4, "1.12.4"],
    [
      "58.5 のセルで 1:00.5 のつもりの「605」(以前は 56.0)",
      58.5,
      ["605"],
      60.5,
      "60.5",
    ],
    [
      "シードの続きに「.」と百分の一秒まで打つ「2.54」",
      33.2,
      ["2.54"],
      32.54,
      "2.54",
    ],
    [
      "3桁の数字だけはシードを使わない「254」(25.4。32.54 は「2.54」と打つ)",
      33.2,
      ["254"],
      25.4,
      "25.4",
    ],
    [
      "シード無しで4桁目を打つと、表示の続きとして百分の一秒になる",
      null,
      ["3254"],
      32.54,
      "32.54",
    ],
    // 桁が埋まった後の「.」は、自動の「.」入りの表示 (「10.5」) ではなく打ったキーから解釈する
    // (以前は「10.5.3」= 10:05.3 になった)
    [
      "シード無しで「105.3」と打つと 105.3 秒 (1:45.3)",
      null,
      ["105.3"],
      105.3,
      "105.3",
    ],
    [
      "シード無しで「332.1」と打つと 332.1 秒 (5:32.1)",
      null,
      ["332.1"],
      332.1,
      "332.1",
    ],
    [
      "前の本 1.0 (シード「0」) で「105.3」と打つと 105.3 秒",
      1.0,
      ["105.3"],
      105.3,
      "105.3",
    ],
    [
      "前の本 33.2 (シード「3」) で「332.1」と打つと 332.1 秒",
      33.2,
      ["332.1"],
      332.1,
      "332.1",
    ],
    [
      "前の本 1:05.3 (シード「1.0」) で「105.3」と打つと 105.3 秒",
      65.3,
      ["105.3"],
      105.3,
      "105.3",
    ],
    // 「.」の後を打たずに離れたら、「.」を打つ前の表示と同じ値で確定する (タイムが 0 にならない)
    ["シード無しで「332.」と打って離れると 33.2", null, ["332."], 33.2, "332."],
    [
      "前の本 33.2 で「332.」と打って離れると 33.2",
      33.2,
      ["332."],
      33.2,
      "332.",
    ],
    ["シード無しで「254.」と打って離れると 25.4", null, ["254."], 25.4, "254."],
    [
      "前の本 33.2 で「254.」と打って離れると 25.4",
      33.2,
      ["254."],
      25.4,
      "254.",
    ],
    [
      "区切り文字の「3-2」は十の位を引き継ぐ (従来どおり)",
      33.2,
      ["3-2"],
      33.2,
      "3-2",
    ],
    [
      "全選択して「33.21」を貼り付け (以前は 33.2)",
      33.2,
      [{ paste: "33.21" }],
      33.21,
      "33.21",
    ],
    [
      "全選択して「45.67」を貼り付け",
      33.2,
      [{ paste: "45.67" }],
      45.67,
      "45.67",
    ],
    [
      "全選択して「1:05.3」を貼り付け",
      33.2,
      [{ paste: "1:05.3" }],
      65.3,
      "1:05.3",
    ],
    [
      "全選択して「4」と打って続ける (シードを使わない)",
      33.2,
      [{ paste: "4" }, "56"],
      45.6,
      "45.6",
    ],
  ])("%s", (_label, prevTime, keys, expectedTime, expectedDisplay) => {
    const { time, display } = typeIntoCell(prevTime, keys);
    expect(display).toBe(expectedDisplay);
    expect(time).toBe(expectedTime);
  });
});

describe("applyQuickMaskInput — Backspace", () => {
  it("打った数字 → シードの順に戻す (従来どおり)", () => {
    expect(typeIntoCell(33.2, ["4", "BS"]).display).toBe("3");
    expect(typeIntoCell(33.2, ["4", "BS", "BS"]).display).toBe("");
  });

  it("シードの十の位だけを消すと分は残り、続きを打てば分つきのタイムになる", () => {
    const result = typeIntoCell(65.3, ["BS", "124"]);
    expect(result.display).toBe("1.12.4");
    expect(result.time).toBe(72.4);
  });

  it("分の区切り「.」を消したら分も消える (以前は「1」が十の位になり「124」が 11.2 になった)", () => {
    expect(typeIntoCell(65.3, ["BS", "BS"]).display).toBe("");
    const result = typeIntoCell(65.3, ["BS", "BS", "124"]);
    expect(result.display).toBe("12.4");
    expect(result.time).toBe(12.4);
  });

  it("分を消した後でも「1.12.4」と打てば分つきになる", () => {
    const result = typeIntoCell(65.3, ["BS", "BS", "1.12.4"]);
    expect(result.time).toBe(72.4);
  });

  it("打ち直した数字を消してから打ち足しても、自分で打った「.」は残る", () => {
    // 「1」「.」「0」→ Backspace →「0」「5」「.3」= 1.05.3
    const result = typeIntoCell(65.3, ["1.0", "BS", "05.3"]);
    expect(result.time).toBe(65.3);
  });
});

describe("applyQuickMaskInput — その他", () => {
  it("空にしたらシードも消える", () => {
    const result = applyQuickMaskInput(
      { seed: "3", typed: "4", keys: "4" },
      "",
    );
    expect(result).toEqual(quickMaskResult(EMPTY_QUICK_MASK_STATE));
  });

  it("途中を書き換えたら自由入力にする", () => {
    const result = applyQuickMaskInput(
      { seed: "3", typed: "45", keys: "45" },
      "39.5",
    );
    expect(result).toEqual({
      kind: "free",
      displayValue: "39.5",
      fromOverflow: false,
    });
  });

  it("打ち始めの「.」は無視する", () => {
    const result = typeIntoCell(33.2, ["."]);
    expect(result.display).toBe("3");
    expect(result.mode).toBe("mask");
  });
});

describe("applyQuickMaskInput — 前の本が1分以上のセルで、あふれる値を貼り付ける", () => {
  // 貼り付けは1回の change で自由入力に切り替わるので、引き継ぎ (分) を足してはいけない
  // (以前は 1:33.2 / 1:25.4 / 1:33.21 になった)
  it.each<[string, number]>([
    ["332.", 33.2],
    ["254.", 25.4],
    ["33.21", 33.21],
  ])("前の本 1:05.3 に「%s」を貼り付けると %s", (pasted, expected) => {
    const result = typeIntoCell(65.3, [{ paste: pasted }]);
    expect(result.mode).toBe("free");
    expect(result.time).toBe(expected);
  });

  it("区切り文字で切り替わったセルは、従来どおり分を引き継ぐ (前の本 1:05.3 で「3-2」→ 1:03.2)", () => {
    const result = typeIntoCell(65.3, ["3-2"]);
    expect(result.mode).toBe("free");
    expect(result.time).toBe(63.2);
  });

  it("分の引き継ぎを使う正しいケースは変わらない (前の本 1:05.3 で「58」→ 1:05.8、「1.05.3」→ 1:05.3)", () => {
    expect(typeIntoCell(65.3, ["58"]).time).toBe(65.8);
    expect(typeIntoCell(65.3, ["1.05.3"]).time).toBe(65.3);
  });
});

describe("parseQuickOverflowText — あふれで自由入力になったセルの確定", () => {
  it.each<[string, number]>([
    ["332.", 33.2],
    ["254.", 25.4],
    ["33..", 33],
    ["332.1", 332.1],
    ["33.21", 33.21],
    ["105.3", 105.3],
    ["1:05.3", 65.3],
    ["", 0],
    ["abc", 0],
  ])("「%s」→ %s 秒 (引き継ぎを使わない)", (input, expected) => {
    expect(Math.round(parseQuickOverflowText(input) * 100) / 100).toBe(
      expected,
    );
  });
});
