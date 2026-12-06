/**
 * カレンダーを横にめくる1ページ (CalendarMonthGrid) と、ページャーの位置の計算
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react";
import React from "react";
import { describe, expect, it, vi } from "vitest";
import type { CalendarItem } from "@apps/shared/types/ui";
import { DashboardAPI } from "@apps/shared/api/dashboard";
import { createMockSupabaseClient } from "@/__mocks__/supabase";
import { CalendarMonthGrid } from "../CalendarMonthGrid";
import { getPagerBaseMonth, getPagerIndex, PAGER_MONTH_COUNT } from "../CalendarMonthPager";

const colorSettings = { personal: { practice_color: null, competition_color: null }, byTeam: {} };

// 2025年1月のグリッド (6週) のキャッシュのキー
const JANUARY_KEY = ["calendar", "2024-12-29", "2025-02-08"];

function renderGrid(queryClient: QueryClient, onDateClick = vi.fn()) {
  render(
    <QueryClientProvider client={queryClient}>
      <CalendarMonthGrid
        supabase={createMockSupabaseClient()}
        month={new Date(2025, 0, 1)}
        pageIndex={0}
        width={390}
        colorSettings={colorSettings}
        onDateClick={onDateClick}
      />
    </QueryClientProvider>,
  );
  return onDateClick;
}

describe("CalendarMonthGrid", () => {
  it("データが届く前でも、6週分 (42日) の日付の枠をすぐ描き、自分からは取りに行かない", () => {
    const spy = vi.spyOn(DashboardAPI.prototype, "getCalendarEntries").mockResolvedValue([]);
    renderGrid(new QueryClient());

    // 2024-12-29(日) 〜 2025-02-08(土): 1日は1月・2月の2回、29日は12月・1月の2回出る
    expect(screen.getAllByText("1")).toHaveLength(2);
    expect(screen.getAllByText("29")).toHaveLength(2);
    expect(screen.getAllByText("8")).toHaveLength(2);
    expect(screen.getAllByRole("button")).toHaveLength(42);
    expect(spy).not.toHaveBeenCalled();
  });

  it("キャッシュに入った予定を、その日のマスに出す", async () => {
    const queryClient = new QueryClient();
    renderGrid(queryClient);
    expect(screen.queryByText("朝練")).toBeNull();

    const entries: CalendarItem[] = [
      { id: "p1", type: "practice", date: "2025-01-10", title: "朝練", metadata: {} },
    ];
    act(() => {
      queryClient.setQueryData(JANUARY_KEY, entries);
    });

    // React Query の通知は次のタイミングでまとめて届く
    expect(await screen.findByText("朝練")).toBeTruthy();
  });

  it("日付を押すと、その日で onDateClick が呼ばれる", () => {
    const onDateClick = renderGrid(new QueryClient());
    fireEvent.click(screen.getByText("15").closest("button")!);
    expect(onDateClick).toHaveBeenCalledWith(new Date(2025, 0, 15));
  });
});

describe("ページャーの位置", () => {
  it("表示中の月を真ん中にして、前後10年分の月を並べる", () => {
    const today = new Date(2026, 11, 3);
    const base = getPagerBaseMonth(today);
    expect(base).toEqual(new Date(2016, 11, 1));
    expect(getPagerIndex(base, today)).toBe((PAGER_MONTH_COUNT - 1) / 2);
    expect(getPagerIndex(base, new Date(2027, 0, 31))).toBe((PAGER_MONTH_COUNT - 1) / 2 + 1);
    // 範囲の外は範囲外の値を返す (ページャーはその月を真ん中に並べ直す)
    expect(getPagerIndex(base, new Date(2016, 10, 1))).toBe(-1);
    expect(getPagerIndex(base, new Date(2036, 11, 1))).toBe(PAGER_MONTH_COUNT - 1);
    expect(getPagerIndex(base, new Date(2037, 0, 1))).toBe(PAGER_MONTH_COUNT);
  });
});
