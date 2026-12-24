// @vitest-environment jsdom
/**
 * 日本語 LP の「練習記録の入力イメージ」(js/typing.js) で打つ数字。
 * 「「78」と打つだけで、47.8秒に」が、実際の入力欄 (quickTimeCell) と同じ動きになっていることを確かめる。
 */
import {
  changeQuickTimeCell,
  confirmQuickTimeCell,
  focusQuickTimeCell,
  pressQuickTimeCell,
  type QuickTimeCell,
} from "@apps/shared/utils/quickTimeCell";
import { describe, expect, it } from "vitest";

import { CELLS, drawTyping, timeForm } from "@/app/[locale]/_components/lp/ja/js/typing.js";

describe("練習のタイム入力で打つ数字", () => {
  it("どのマスも、1キーごとの表示と確定した値が、実際の入力欄と同じ", () => {
    expect(CELLS).toHaveLength(6);
    let previous = 0;
    for (const { j, text, typed, shown } of CELLS) {
      const empty: QuickTimeCell = { time: 0, displayValue: "" };
      let cell = j ? focusQuickTimeCell(empty, previous) : empty;
      expect(shown(0), text).toBe(cell.displayValue);
      [...typed].forEach((key, k) => {
        cell = j ? pressQuickTimeCell(cell, key) : changeQuickTimeCell(cell, typed.slice(0, k + 1));
        expect(shown(k + 1), `${text} の ${k + 1} キー目`).toBe(cell.displayValue);
      });
      const { cell: confirmed } = confirmQuickTimeCell(cell);
      expect(confirmed.displayValue).toBe(text);
      previous = confirmed.time;
    }
  });

  it("文言の例は、1本目と2本目", () => {
    expect(CELLS[0]!.text).toBe("48.2");
    expect(CELLS[1]).toMatchObject({ typed: "78", text: "47.8" });
    expect([0, 1, 2].map(CELLS[1]!.shown)).toEqual(["4", "47.", "47.8"]);
  });

  it("画面: 打つ前は未入力で始まり、打った分だけ平均と最速に入り、最後にキーボードが下がる", () => {
    const view = document.createElement("div");
    view.innerHTML = timeForm();
    const at = (q: number, still = false) => {
      drawTyping(view, q, still);
      return {
        cells: [...view.querySelectorAll(".tf label span")].map((e) => e.textContent),
        average: view.querySelector(".all")!.textContent,
        fastest: view.querySelector(".top1")!.textContent,
        keyboard: Number(view.querySelector<HTMLElement>(".kb")!.style.getPropertyValue("--y")) < 1,
      };
    };
    const blank = Array(6).fill("2.00.00");
    const done = {
      cells: ["48.2", "47.8", "47.5", "47.6", "47.1", "46.8"],
      average: "47.50",
      fastest: "46.80",
      keyboard: false,
    };
    expect(at(0)).toEqual({ cells: blank, average: "未入力", fastest: "未入力", keyboard: true });
    expect(at(CELLS[1]!.from + 0.001)).toEqual({
      cells: ["48.2", "4", ...blank.slice(2)],
      average: "48.20",
      fastest: "48.20",
      keyboard: true,
    });
    expect(at(1)).toEqual(done);
    // 動きを減らす設定では、はじめから打ち終わった姿
    expect(at(0, true)).toEqual(done);
  });
});
