/**
 * LastPracticeCard (ダッシュボードの「前回の練習」)。
 * メニューが多い日にカルーセル全体が縦に伸びないよう、先頭の3件だけを出す (2026-12-06)。
 */
import React from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import type { LastPractice, LastPracticeLog } from "@apps/shared/utils/dashboardLastPractice";
import { renderWithI18n } from "@/__tests__/utils/render";
import LastPracticeCard from "../LastPracticeCard";

function log(i: number): LastPracticeLog {
  return {
    id: `log-${i}`,
    style: "Fr",
    swim_category: "Swim",
    distance: 100 * i,
    rep_count: 4,
    set_count: 1,
    circle: null,
    created_at: `2026-12-05T10:0${i}:00Z`,
    practice_times: null,
  };
}

function practice(logCount: number): LastPractice {
  return {
    id: "p1",
    date: "2026-12-05",
    title: "朝練",
    place: null,
    practice_logs: Array.from({ length: logCount }, (_, i) => log(i + 1)),
  };
}

describe("LastPracticeCard", () => {
  it("メニューが4件以上なら先頭の3件だけを出し、残りは「他 N 件」にまとめる。押すとその日の詳細を開く", () => {
    const onOpenDay = vi.fn();
    renderWithI18n(<LastPracticeCard practice={practice(5)} onOpenDay={onOpenDay} />);
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    expect(screen.getByText(/100×4/)).toBeInTheDocument();
    expect(screen.queryByText(/400×4/)).toBeNull();

    const more = screen.getByTestId("last-practice-more");
    expect(more).toHaveTextContent("他 2 件");
    fireEvent.click(more);
    expect(onOpenDay).toHaveBeenCalledWith("2026-12-05");
  });

  it("タイムの本数が多いメニューから並べる (上限の3件もこの順で選ぶ)", () => {
    const p = practice(4);
    const withTimes = (n: number) =>
      Array.from({ length: n }, (_, i) => ({ set_number: 1, rep_number: i + 1, time: 70 + i }));
    // 100m: 0本, 200m: 2本, 300m: 0本, 400m: 4本
    p.practice_logs[1]!.practice_times = withTimes(2); // practice(4) は4件のメニューを作る
    p.practice_logs[3]!.practice_times = withTimes(4);
    renderWithI18n(<LastPracticeCard practice={p} onOpenDay={vi.fn()} />);
    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent("400×4");
    expect(items[1]).toHaveTextContent("200×4");
    expect(items[2]).toHaveTextContent("100×4");
    expect(screen.getByTestId("last-practice-more")).toHaveTextContent("他 1 件");
  });

  it("メニューが3件以下なら「他 N 件」を出さない", () => {
    renderWithI18n(<LastPracticeCard practice={practice(3)} onOpenDay={vi.fn()} />);
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    expect(screen.queryByTestId("last-practice-more")).toBeNull();
  });
});
