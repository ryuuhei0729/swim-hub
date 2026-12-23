/**
 * 日本語 LP の代理入力の場面 (js/relay.js) で打つ数字。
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

import { CELLS } from "@/app/[locale]/_components/lp/ja/js/relay.js";

describe("代理入力の場面で打つ数字", () => {
  it("どのマスも、1キーごとの表示と確定した値が、実際の入力欄と同じ", () => {
    expect(CELLS).toHaveLength(9);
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

  it("文言の例は、最初の選手の1本目と2本目", () => {
    expect(CELLS[0]!.text).toBe("48.2");
    expect(CELLS[1]).toMatchObject({ typed: "78", text: "47.8" });
    expect([0, 1, 2].map(CELLS[1]!.shown)).toEqual(["4", "47.", "47.8"]);
  });
});
