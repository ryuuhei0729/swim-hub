/**
 * PracticeTimeFormScreen — 2本目以降のクイック入力のバックスペース (PRA-25 / Android の PRA-28)
 *
 * 回帰テストの NG: 1本目 1:12.3 → 2本目にフォーカスすると「1.1」(分.十の位) が自動で入る。
 * これをバックスペース2回で消して 3・3 と打つと、分の「1」が十の位として残り 13.3 になっていた。
 * 分の区切り「.」を消したら分も消し (shared の backspaceQuickSeed)、3・3 で 33 秒台になる。
 *
 * セルのキー入力は onKeyPress (数字・Backspace) で扱うので、keyDown で1キーずつ打つ。
 */

import { fireEvent, render } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import { harness, resetPracticeTimeFormHarness } from "./practiceTimeFormScreenHarness";
import { PracticeTimeFormScreen } from "../PracticeTimeFormScreen";

function renderOneSetThreeReps(firstTime: number) {
  harness.params = {
    setCount: 1,
    repCount: 3,
    initialTimes: [{ setNumber: 1, repNumber: 1, time: firstTime }],
  };
  const { container } = render(<PracticeTimeFormScreen />);
  const inputs = () => Array.from(container.querySelectorAll("input"));
  return { inputs };
}

function press(input: HTMLInputElement, keys: string[]) {
  for (const key of keys) fireEvent.keyDown(input, { key });
}

function save(container: Document = document) {
  const button = Array.from(container.querySelectorAll("*")).find(
    (el) => el.children.length === 0 && el.textContent === "保存",
  );
  if (!button) throw new Error("保存ボタンが見つからない");
  fireEvent.click(button);
}

describe("PracticeTimeFormScreen — クイック入力のバックスペース (PRA-25)", () => {
  beforeEach(() => {
    resetPracticeTimeFormHarness();
    harness.saveTimes.mockReset();
  });

  it("1本目 1:12.3 → 2本目は「1.1」が自動で入る", () => {
    const { inputs } = renderOneSetThreeReps(72.3);
    fireEvent.focus(inputs()[1]!);
    expect(inputs()[1]!.value).toBe("1.1");
  });

  it("「1.1」をバックスペース2回で消すと空になる (分の「1」が残らない)", () => {
    const { inputs } = renderOneSetThreeReps(72.3);
    fireEvent.focus(inputs()[1]!);
    press(inputs()[1]!, ["Backspace"]);
    expect(inputs()[1]!.value).toBe("1.");
    press(inputs()[1]!, ["Backspace"]);
    expect(inputs()[1]!.value).toBe("");
  });

  it("バックスペース2回のあと 3・3 と打つと「33.」、さらに 3 で「33.3」になり、33.3 秒で保存される (13.3 にならない)", () => {
    const { inputs } = renderOneSetThreeReps(72.3);
    fireEvent.focus(inputs()[1]!);
    press(inputs()[1]!, ["Backspace", "Backspace", "3", "3"]);
    expect(inputs()[1]!.value).toBe("33.");
    press(inputs()[1]!, ["3"]);
    expect(inputs()[1]!.value).toBe("33.3");

    save();
    expect(harness.saveTimes).toHaveBeenCalledTimes(1);
    const [menuId, entries] = harness.saveTimes.mock.calls[0]! as [
      string,
      Array<{ setNumber: number; repNumber: number; time: number }>,
    ];
    expect(menuId).toBe("menu-1");
    const second = entries.find((e) => e.setNumber === 1 && e.repNumber === 2);
    expect(second?.time).toBeCloseTo(33.3, 5);
  });

  it("十の位だけ消した (バックスペース1回) なら分は残り、2・4・5 で 1:24.5 になる", () => {
    const { inputs } = renderOneSetThreeReps(72.3);
    fireEvent.focus(inputs()[1]!);
    press(inputs()[1]!, ["Backspace", "2", "4", "5"]);
    expect(inputs()[1]!.value).toBe("1.24.5");

    save();
    const entries = harness.saveTimes.mock.calls[0]![1] as Array<{ repNumber: number; time: number }>;
    expect(entries.find((e) => e.repNumber === 2)?.time).toBeCloseTo(84.5, 5);
  });
});
