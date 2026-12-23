/**
 * PracticeTimeFormScreen (個人の練習タイム) — 2本目以降の入力を web・代理入力と同じにする。
 * 細かい打ち方は packages/shared/__tests__/utils/quickTimeCell.test.ts で確かめている。
 */
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import { harness, resetPracticeTimeFormHarness } from "./practiceTimeFormScreenHarness";
import { PracticeTimeFormScreen } from "../PracticeTimeFormScreen";

function renderScreen(times: number[]) {
  harness.params = {
    setCount: 1,
    repCount: 3,
    initialTimes: times.map((time, i) => ({ setNumber: 1, repNumber: i + 1, time })),
  };
  const { container } = render(<PracticeTimeFormScreen />);
  return (i: number) => container.querySelectorAll("input")[i]!;
}
/** 実機と同じく、キーの後にネイティブの入力欄の文字列 (自動の「.」が無いことがある) が届く */
function type(input: HTMLInputElement, keys: string) {
  for (const key of keys) {
    const native = input.value + key;
    fireEvent.keyDown(input, { key });
    fireEvent.change(input, { target: { value: native } });
  }
}
function savedTimes() {
  fireEvent.click(screen.getByText("保存"));
  return (harness.saveTimes.mock.calls[0]![1] as Array<{ time: number }>).map(
    (e) => Math.round(e.time * 100) / 100,
  );
}

describe("PracticeTimeFormScreen — 2本目以降の入力", () => {
  beforeEach(() => {
    resetPracticeTimeFormHarness();
    harness.saveTimes.mockReset();
  });

  it.each(["78", "7.8", "47.8"])("前の本 45.6 で「%s」と打つと 47.8", (keys) => {
    const cell = renderScreen([45.6]);
    fireEvent.focus(cell(1));
    expect(cell(1).value).toBe("4");
    type(cell(1), keys);
    expect(cell(1).value).toBe("47.8");
    expect(savedTimes()).toEqual([45.6, 47.8, 0]);
  });

  it("桁があふれて自由入力に切り替わっても、打ったとおりの値になる", () => {
    const cell = renderScreen([33.2]);
    fireEvent.focus(cell(1));
    type(cell(1), "105.3");
    expect(cell(1).value).toBe("105.3");
    expect(savedTimes()).toEqual([33.2, 105.3, 0]);
  });

  it("打たずに離れると空に戻る", () => {
    const cell = renderScreen([45.6]);
    fireEvent.focus(cell(1));
    fireEvent.blur(cell(1));
    expect(cell(1).value).toBe("");
    expect(savedTimes()).toEqual([45.6, 0, 0]);
  });

  it("既に入っているタイムは、通り過ぎても百分の一秒が落ちず、途中から直せる", () => {
    const cell = renderScreen([33.21, 34.56]);
    for (const i of [0, 1, 0, 1]) {
      fireEvent.focus(cell(i));
      fireEvent.blur(cell(i));
    }
    expect(cell(1).value).toBe("34.56");
    fireEvent.focus(cell(1));
    fireEvent.change(cell(1), { target: { value: "34.5" } });
    fireEvent.blur(cell(1));
    expect(savedTimes()).toEqual([33.21, 34.5, 0]);
  });

  it("1分以上の本の後に1本目や保存済みのタイムを直しても、分は付かない", () => {
    const cell = renderScreen([33.2, 65.3, 34.1]);
    fireEvent.focus(cell(1));
    fireEvent.blur(cell(1));
    for (const [i, value] of [[0, "33.5"], [2, "34.5"]] as const) {
      fireEvent.focus(cell(1));
      fireEvent.blur(cell(1));
      fireEvent.focus(cell(i));
      fireEvent.change(cell(i), { target: { value } });
      fireEvent.blur(cell(i));
    }
    expect(savedTimes()).toEqual([33.5, 65.3, 34.5]);
  });

  it("10秒台の本の後に9秒台以下のタイムを直しても、十の位は付かない", () => {
    const cell = renderScreen([8.5, 10.2]);
    fireEvent.focus(cell(1));
    fireEvent.blur(cell(1));
    fireEvent.focus(cell(0));
    fireEvent.change(cell(0), { target: { value: "8.7" } });
    fireEvent.blur(cell(0));
    expect(savedTimes()).toEqual([8.7, 10.2, 0]);
  });

  it("全選択して打ち直すと、先に入れた十の位は使わない", () => {
    const cell = renderScreen([45.6]);
    fireEvent.focus(cell(1));
    cell(1).setSelectionRange(0, 1);
    fireEvent.select(cell(1));
    fireEvent.keyDown(cell(1), { key: "3" });
    type(cell(1), "1");
    // 選択を無視すると「43.1」になる
    expect(cell(1).value).toBe("31.");
    type(cell(1), "2");
    expect(savedTimes()).toEqual([45.6, 31.2, 0]);
  });
});
