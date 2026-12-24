// @vitest-environment jsdom
/**
 * LP の「練習記録の入力イメージ」(js/typing.js) で打つ数字。
 * メニュー（距離・本数・セット・サークル）を選んでからタイムを打つ順で、「「78」と打つだけで、47.8秒に」が、実際の入力欄 (quickTimeCell) と同じ動きになっていることを確かめる。
 */
import {
  changeQuickTimeCell,
  confirmQuickTimeCell,
  focusQuickTimeCell,
  pressQuickTimeCell,
  type QuickTimeCell,
} from "@apps/shared/utils/quickTimeCell";
import { describe, expect, it } from "vitest";

import { CELLS, drawInput, INPUT, inputForm, TAPS } from "@/app/[locale]/_components/lp/js/typing.js";

import { lpText } from "./lpText";

const T = lpText("ja");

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
    view.innerHTML = inputForm(T);
    const at = (q: number) => {
      drawInput(view, q, T);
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
    // 最後の1本を打ち終わるまで、キーボードは下がらない
    const last = CELLS.at(-1)!;
    expect(at(last.from + last.len!)).toEqual({ ...done, keyboard: true });
  });

  it("画面: メニューを選び終えてから、選んだ本数とセット数のタイム入力が入り、その後に打ち始める", () => {
    const view = document.createElement("div");
    view.innerHTML = inputForm(T);
    const at = (q: number) => {
      drawInput(view, q, T);
      const text = (selector: string) => view.querySelector(selector)!.textContent;
      return {
        tag: view.querySelector(".mf")!.classList.contains("tagged"),
        menu: [
          text("[data-g=st] .a"),
          text("[data-g=ds] .a"),
          text("[data-v=reps]"),
          text("[data-v=sets]"),
          text("[data-v=sec]"),
        ],
        opened: Number(view.querySelector<HTMLElement>(".push")!.style.getPropertyValue("--g")),
      };
    };
    // 押す前は、アプリの初めの値
    const blank = { tag: false, menu: ["自由形", "100", "4", "1", "30"], opened: 0 };
    const chosen = { tag: true, menu: ["平泳ぎ", "50", "3", "2", "40"], opened: 0 };
    expect(at(0)).toEqual(blank);
    expect(at(INPUT.chosen)).toEqual(chosen);
    expect(at((TAPS.at(-1)![0] as number) + 0.01)).toEqual(chosen);
    expect(view.querySelector(".tbt")!.classList.contains("hit")).toBe(true);
    expect(at(CELLS[0]!.from)).toEqual({ ...chosen, opened: 1 });

    const sets = [...view.querySelectorAll(".tf1")];
    expect(sets.map((s) => s.querySelectorAll("label").length)).toEqual([3, 3]);
    // 1つ戻せば、押す前に戻る
    expect(at(0)).toEqual(blank);
  });
});
