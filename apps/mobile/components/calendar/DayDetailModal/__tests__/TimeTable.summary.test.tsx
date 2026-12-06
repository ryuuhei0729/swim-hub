/**
 * TimeTable — 表の下の「全体最速」「全体平均」のラベル (2026-12-04 ユーザー指定)
 *   - 全体最速と全体平均は表の行ではなく、表の下に 1 行のラベルで出す
 *   - 1 セットだけのときは全体平均を出さない (セット平均と同じ値になるため)
 */
import React from "react";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { TimeTable } from "../components/TimeTable";

const time = (setNumber: number, repNumber: number, value: number) => ({
  id: `${setNumber}-${repNumber}`,
  setNumber,
  repNumber,
  time: value,
});

// RN のモックは testID を testid 属性のまま出す
const summary = () => document.querySelector<HTMLElement>('[testid="time-table-summary"]')!;

describe("TimeTable の全体最速・全体平均", () => {
  it("2セット以上なら、表の下に全体最速と全体平均のラベルを1行で出す", () => {
    render(
      <TimeTable
        times={[time(1, 1, 68), time(1, 2, 70), time(2, 1, 67), time(2, 2, 71)]}
        repCount={2}
        setCount={2}
      />,
    );
    expect(within(summary()).getByText("全体最速")).toBeTruthy();
    expect(within(summary()).getByText("1:07.00")).toBeTruthy();
    expect(within(summary()).getByText("全体平均")).toBeTruthy();
    expect(within(summary()).getByText("1:09.00")).toBeTruthy();
    // 表の行としては出さない (ラベルの1か所だけ)
    expect(screen.getAllByText("全体最速")).toHaveLength(1);
    expect(screen.getAllByText("全体平均")).toHaveLength(1);
  });

  it("1セットだけなら、全体平均のラベルは出さず全体最速だけ出す", () => {
    render(
      <TimeTable times={[time(1, 1, 147.58), time(1, 2, 146.77)]} repCount={2} setCount={1} />,
    );
    expect(within(summary()).getByText("全体最速")).toBeTruthy();
    expect(within(summary()).getByText("2:26.77")).toBeTruthy();
    expect(screen.queryByText("全体平均")).toBeNull();
  });

  it("タイムが1本も入っていなければ、ラベルの行ごと出さない", () => {
    render(<TimeTable times={[time(1, 1, 0)]} repCount={1} setCount={2} />);
    expect(document.querySelector('[testid="time-table-summary"]')).toBeNull();
  });
});
