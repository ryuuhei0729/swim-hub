/**
 * PracticeTimeFormScreen — Free の上限 (1メニュー18件) に達したときのキーボード操作 (iOS のアクセサリバー)。
 *
 * 上限に達すると空のマスは editable=false になる。修正前は「次へ」が隣のマスに focus しようとして
 * 何も起きず、キーボードが閉じられなくなっていた。入力できないマスは飛ばし、後ろに入力できるマスが
 * 無ければ「完了」でキーボードを閉じる。
 *
 * アクセサリバー (InputAccessoryView) は iOS でだけ描画される。ハーネス (practiceTimeFormScreenHarness) が
 * Platform を iOS にし、InputAccessoryView を子をそのまま描画するものにしている。
 */

import { fireEvent, render, screen } from "@testing-library/react";
import { Keyboard } from "react-native";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { harness as h, resetPracticeTimeFormHarness } from "./practiceTimeFormScreenHarness";
import { PracticeTimeFormScreen } from "../PracticeTimeFormScreen";

// practice.form.timeInputNext / timeInputDone (テストの i18n は ja.json の値を返す)
const NEXT = "次へ";
const DONE = "完了";

/** 5本×4セットのうち、指定した 0 始まりのマスにタイムを入れた initialTimes */
function timesAt(indices: number[], repCount = 5) {
  return indices.map((i) => ({
    setNumber: Math.floor(i / repCount) + 1,
    repNumber: (i % repCount) + 1,
    time: 30 + i / 10,
  }));
}

/** マスごとのアクセサリバーのボタン (マスの順) */
function accessoryButtons(): HTMLElement[] {
  return screen.getAllByText(new RegExp(`^(${NEXT}|${DONE})$`));
}

describe("PracticeTimeFormScreen の上限到達時のキーボード (iOS)", () => {
  beforeEach(() => {
    resetPracticeTimeFormHarness();
    vi.mocked(Keyboard.dismiss).mockClear();
  });

  it("「次へ」は入力できない空のマスを飛ばして、次に入力できるマスへ進む", () => {
    // 3・4マス目 (index 2・3) を空けて 18 件。index 1 の次に入力できるのは index 4
    const filled = Array.from({ length: 20 }, (_, i) => i).filter((i) => ![2, 3].includes(i));
    h.params = { setCount: 4, repCount: 5, initialTimes: timesAt(filled) };
    const { container } = render(<PracticeTimeFormScreen />);
    const inputs = Array.from(container.querySelectorAll("input"));

    expect(accessoryButtons()).toHaveLength(20);
    fireEvent.click(accessoryButtons()[1]!);

    expect(document.activeElement).toBe(inputs[4]);
    expect(Keyboard.dismiss).not.toHaveBeenCalled();
  });

  it("後ろに入力できるマスが無いマスは「完了」になり、押すとキーボードを閉じる", () => {
    // 先頭から 18 件。19・20マス目は空で入力できない
    h.params = { setCount: 4, repCount: 5, initialTimes: timesAt(Array.from({ length: 18 }, (_, i) => i)) };
    render(<PracticeTimeFormScreen />);

    const buttons = accessoryButtons();
    expect(buttons[16]?.textContent).toBe(NEXT);
    expect(buttons[17]?.textContent).toBe(DONE);

    fireEvent.click(buttons[17]!);
    expect(Keyboard.dismiss).toHaveBeenCalledTimes(1);
  });
});
