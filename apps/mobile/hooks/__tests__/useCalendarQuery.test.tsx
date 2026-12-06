// =============================================================================
// useCalendarQuery.test.ts - カレンダーデータ取得フックのユニットテスト
// =============================================================================

import { createMockSupabaseClient } from "@/__mocks__/supabase";
import { DashboardAPI } from "@apps/shared/api/dashboard";
import type { CalendarItem } from "@apps/shared/types/ui";
import { QueryClient, QueryClientProvider, onlineManager } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CALENDAR_FETCH_SETTLE_MS,
  getCalendarGridDays,
  getCalendarGridRange,
  useCalendarMonthEntries,
  useCalendarQuery,
} from "../useCalendarQuery";

// React Queryのテスト用ラッパー
const createQueryClient = () =>
  new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });

const createWrapper = (queryClient: QueryClient = createQueryClient()) => {
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
};

describe("useCalendarQuery", () => {
  let mockClient: ReturnType<typeof createMockSupabaseClient>;
  let mockApi: DashboardAPI;

  beforeEach(() => {
    mockClient = createMockSupabaseClient();
    mockApi = new DashboardAPI(mockClient);
  });

  it("カレンダーエントリーを取得できる", async () => {
    const mockCalendarItems: CalendarItem[] = [
      {
        id: "item-1",
        type: "practice" as const,
        date: "2025-01-15",
        title: "テスト練習",
        place: "テストプール",
        metadata: {},
      },
    ];

    vi.spyOn(mockApi, "getCalendarEntries").mockResolvedValue(mockCalendarItems);

    const currentDate = new Date("2025-01-15");

    const { result } = renderHook(
      () => useCalendarQuery(mockClient, { currentDate, api: mockApi }),
      { wrapper: createWrapper() },
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(result.current.data).toEqual(mockCalendarItems);
    expect(mockApi.getCalendarEntries).toHaveBeenCalled();
  });

  it("見えている6週 (42日) の範囲を、前月〜翌月まとめて1回で取る", async () => {
    vi.spyOn(mockApi, "getCalendarEntries").mockResolvedValue([]);

    const { result } = renderHook(
      () => useCalendarQuery(mockClient, { currentDate: new Date(2025, 0, 15), api: mockApi }),
      { wrapper: createWrapper() },
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    // 2025年1月のグリッドは 2024-12-29(日) 〜 2025-02-08(土) の6週。
    // 前後の月がまだ無いので、12月のグリッドの始まり (12/1) 〜 2月のグリッドの終わり (3/8) をまとめて取る
    expect(vi.mocked(mockApi.getCalendarEntries).mock.calls[0]).toEqual([
      "2024-12-01",
      "2025-03-08",
    ]);
  });

  it("異なる月で異なる範囲を取る", async () => {
    vi.spyOn(mockApi, "getCalendarEntries").mockResolvedValue([]);

    const { result } = renderHook(
      () => useCalendarQuery(mockClient, { currentDate: new Date(2025, 1, 15), api: mockApi }),
      { wrapper: createWrapper() },
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    // 2025年2月: 1月のグリッドの始まり (2024-12-29) 〜 3月のグリッドの終わり (2025-04-05)
    expect(vi.mocked(mockApi.getCalendarEntries).mock.calls[0]).toEqual([
      "2024-12-29",
      "2025-04-05",
    ]);
  });

  it("APIが提供されていない場合、新しいAPIインスタンスを作成する", async () => {
    const mockCalendarItems: CalendarItem[] = [];
    const apiSpy = vi
      .spyOn(DashboardAPI.prototype, "getCalendarEntries")
      .mockResolvedValue(mockCalendarItems);

    const currentDate = new Date("2025-01-15");

    const { result } = renderHook(() => useCalendarQuery(mockClient, { currentDate }), {
      wrapper: createWrapper(),
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(apiSpy).toHaveBeenCalled();
  });

  it("エラーが発生した場合、エラー状態を返す", async () => {
    const error = new Error("カレンダー取得エラー");
    vi.spyOn(mockApi, "getCalendarEntries").mockRejectedValue(error);

    const currentDate = new Date("2025-01-15");

    const { result } = renderHook(
      () => useCalendarQuery(mockClient, { currentDate, api: mockApi }),
      { wrapper: createWrapper() },
    );

    await waitFor(() => expect(result.current.isError).toBe(true));

    expect(result.current.error).toBe(error);
  });

  // =========================================================================
  // チームイベント通過テスト (V-10: team_practice / team_competition が表示される)
  // =========================================================================

  it("team_practice アイテムがフィルタアウトされずに返される", async () => {
    const teamPracticeItems: CalendarItem[] = [
      {
        id: "tp-1",
        type: "team_practice" as const,
        date: "2025-01-15",
        title: "チーム練習",
        place: "メインプール",
        metadata: { team_id: "team-1" },
      },
    ];

    vi.spyOn(mockApi, "getCalendarEntries").mockResolvedValue(teamPracticeItems);

    const currentDate = new Date("2025-01-15");
    const { result } = renderHook(
      () => useCalendarQuery(mockClient, { currentDate, api: mockApi }),
      { wrapper: createWrapper() },
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(result.current.data).toHaveLength(1);
    expect(result.current.data?.[0]!.type).toBe("team_practice"); // 直前の toHaveLength(1) で存在は保証済み
    expect(result.current.data?.[0]!.id).toBe("tp-1");
  });

  it("team_competition アイテムがフィルタアウトされずに返される", async () => {
    const teamCompetitionItems: CalendarItem[] = [
      {
        id: "tc-1",
        type: "team_competition" as const,
        date: "2025-01-20",
        title: "チーム大会",
        place: "大会会場",
        metadata: { team_id: "team-1" },
      },
    ];

    vi.spyOn(mockApi, "getCalendarEntries").mockResolvedValue(teamCompetitionItems);

    const currentDate = new Date("2025-01-15");
    const { result } = renderHook(
      () => useCalendarQuery(mockClient, { currentDate, api: mockApi }),
      { wrapper: createWrapper() },
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(result.current.data).toHaveLength(1);
    expect(result.current.data?.[0]!.type).toBe("team_competition"); // 直前の toHaveLength(1) で存在は保証済み
    expect(result.current.data?.[0]!.id).toBe("tc-1");
  });

  it("複数の team_id を持つ team_practice が混在しても全て返される", async () => {
    const mixedTeamPractices: CalendarItem[] = [
      {
        id: "tp-team-a-1",
        type: "team_practice" as const,
        date: "2025-01-10",
        title: "チームA練習",
        place: "プールA",
        metadata: { team_id: "team-a" },
      },
      {
        id: "tp-team-b-1",
        type: "team_practice" as const,
        date: "2025-01-12",
        title: "チームB練習",
        place: "プールB",
        metadata: { team_id: "team-b" },
      },
      {
        id: "tp-team-a-2",
        type: "team_practice" as const,
        date: "2025-01-15",
        title: "チームA練習2",
        place: "プールA",
        metadata: { team_id: "team-a" },
      },
    ];

    vi.spyOn(mockApi, "getCalendarEntries").mockResolvedValue(mixedTeamPractices);

    const currentDate = new Date("2025-01-15");
    const { result } = renderHook(
      () => useCalendarQuery(mockClient, { currentDate, api: mockApi }),
      { wrapper: createWrapper() },
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    // 全3件が返されること（team_idによるフィルタアウトなし）
    expect(result.current.data).toHaveLength(3);
    const ids = result.current.data?.map((item) => item.id);
    expect(ids).toContain("tp-team-a-1");
    expect(ids).toContain("tp-team-b-1");
    expect(ids).toContain("tp-team-a-2");
  });

  it("個人練習とチーム練習が混在する場合、全て返される", async () => {
    const mixedItems: CalendarItem[] = [
      {
        id: "practice-1",
        type: "practice" as const,
        date: "2025-01-10",
        title: "個人練習",
        place: "個人プール",
        metadata: { user_id: "test-user-id" },
      },
      {
        id: "tp-1",
        type: "team_practice" as const,
        date: "2025-01-12",
        title: "チーム練習",
        place: "チームプール",
        metadata: { team_id: "team-1" },
      },
      {
        id: "tc-1",
        type: "team_competition" as const,
        date: "2025-01-20",
        title: "チーム大会",
        place: "大会会場",
        metadata: { team_id: "team-1" },
      },
    ];

    vi.spyOn(mockApi, "getCalendarEntries").mockResolvedValue(mixedItems);

    const currentDate = new Date("2025-01-15");
    const { result } = renderHook(
      () => useCalendarQuery(mockClient, { currentDate, api: mockApi }),
      { wrapper: createWrapper() },
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(result.current.data).toHaveLength(3);
    const types = result.current.data?.map((item) => item.type);
    expect(types).toContain("practice");
    expect(types).toContain("team_practice");
    expect(types).toContain("team_competition");
  });
  describe("getCalendarGridRange / getCalendarGridDays", () => {
    it("月によらず常に6週 (日曜始まりの42日) を返す", () => {
      // 2025年1月 (1日が水曜): 5週で収まる月も6週にする
      expect(getCalendarGridRange(new Date(2025, 0, 15))).toEqual({
        startDate: "2024-12-29",
        endDate: "2025-02-08",
      });
      // 2026年2月 (1日が日曜・28日)
      expect(getCalendarGridRange(new Date(2026, 1, 10))).toEqual({
        startDate: "2026-02-01",
        endDate: "2026-03-14",
      });
      const days = getCalendarGridDays(new Date(2025, 0, 15));
      expect(days).toHaveLength(42);
      expect(days[0]!.getDay()).toBe(0);
      expect(days[41]!.getDay()).toBe(6);
    });
  });

  describe("前月〜翌月のまとめ取り", () => {
    it("まとめて取った結果を、表示中の月と前後の月のキャッシュに振り分ける", async () => {
      const item = (date: string): CalendarItem => ({
        id: date,
        type: "practice",
        date,
        title: "",
        metadata: {},
      });
      vi.spyOn(mockApi, "getCalendarEntries").mockResolvedValue([
        item("2024-12-05"), // 12月だけ
        item("2025-01-05"), // 12月のグリッド (〜1/11) と1月
        item("2025-01-20"), // 1月だけ
        item("2025-02-03"), // 1月のグリッド (〜2/8) と2月
        item("2025-03-01"), // 2月だけ
      ]);
      const queryClient = createQueryClient();

      const { result } = renderHook(
        () => useCalendarQuery(mockClient, { currentDate: new Date(2025, 0, 15), api: mockApi }),
        { wrapper: createWrapper(queryClient) },
      );
      await waitFor(() => expect(result.current.isSuccess).toBe(true));

      const ids = (items: CalendarItem[] | undefined) => items?.map((i) => i.id);
      expect(ids(result.current.data)).toEqual(["2025-01-05", "2025-01-20", "2025-02-03"]);
      expect(ids(queryClient.getQueryData(["calendar", "2024-12-01", "2025-01-11"]))).toEqual([
        "2024-12-05",
        "2025-01-05",
      ]);
      expect(ids(queryClient.getQueryData(["calendar", "2025-01-26", "2025-03-08"]))).toEqual([
        "2025-02-03",
        "2025-03-01",
      ]);
    });

    it("前後の月が手元にあれば、表示中の月だけを取る", async () => {
      const spy = vi.spyOn(mockApi, "getCalendarEntries").mockResolvedValue([]);
      const queryClient = createQueryClient();
      queryClient.setQueryData(["calendar", "2024-12-01", "2025-01-11"], []);
      queryClient.setQueryData(["calendar", "2025-01-26", "2025-03-08"], []);

      const { result } = renderHook(
        () => useCalendarQuery(mockClient, { currentDate: new Date(2025, 0, 15), api: mockApi }),
        { wrapper: createWrapper(queryClient) },
      );
      await waitFor(() => expect(result.current.isSuccess).toBe(true));

      expect(spy.mock.calls[0]).toEqual(["2024-12-29", "2025-02-08"]);
    });

    it("まとめて取った件数が上限に達したら、表示中の月だけ取り直し、前後の月には振り分けない", async () => {
      const full = Array.from(
        { length: 1000 },
        (_, i): CalendarItem => ({
          id: `full-${i}`,
          type: "practice",
          date: "2025-01-10",
          title: "",
          metadata: {},
        }),
      );
      const january: CalendarItem[] = [
        { id: "jan", type: "practice", date: "2025-01-10", title: "", metadata: {} },
      ];
      const spy = vi
        .spyOn(mockApi, "getCalendarEntries")
        .mockResolvedValueOnce(full)
        .mockResolvedValueOnce(january)
        .mockResolvedValue([]);
      const queryClient = createQueryClient();

      const { result } = renderHook(
        () => useCalendarQuery(mockClient, { currentDate: new Date(2025, 0, 15), api: mockApi }),
        { wrapper: createWrapper(queryClient) },
      );
      await waitFor(() => expect(result.current.isSuccess).toBe(true));

      expect(spy.mock.calls[1]).toEqual(["2024-12-29", "2025-02-08"]);
      expect(result.current.data).toEqual(january);
      // 前後の月は振り分けず、先読みで月ごとに取る
      await waitFor(() =>
        expect(spy.mock.calls.map(([start]) => start)).toContain("2024-12-01"),
      );
    });
  });

  describe("前後の月の先読み", () => {
    afterEach(() => {
      onlineManager.setOnline(true);
    });

    it("表示中の月が取得できたら、前後2か月まで取得しておく (前後1か月はまとめ取りで取得済み)", async () => {
      const spy = vi.spyOn(mockApi, "getCalendarEntries").mockResolvedValue([]);

      const { result } = renderHook(
        () => useCalendarQuery(mockClient, { currentDate: new Date(2025, 0, 15), api: mockApi }),
        { wrapper: createWrapper() },
      );
      await waitFor(() => expect(result.current.isSuccess).toBe(true));

      await waitFor(() => expect(spy).toHaveBeenCalledTimes(3));
      const requestedMonths = spy.mock.calls.map(([startDate]) => startDate).sort();
      // まとめ取り (12/1〜) と、11月 (10/27〜)・3月 (2/23〜) の先読み
      expect(requestedMonths).toEqual(["2024-10-27", "2024-12-01", "2025-02-23"]);
    });

    it("先読み済みの月へ切り替えたときは、取り直さずにすぐデータを返す", async () => {
      const spy = vi
        .spyOn(mockApi, "getCalendarEntries")
        .mockImplementation(async (startDate) => [
          { id: startDate, type: "practice", date: "2025-02-03", title: "", metadata: {} },
        ]);

      const { result, rerender } = renderHook(
        ({ currentDate }) => useCalendarQuery(mockClient, { currentDate, api: mockApi }),
        { wrapper: createWrapper(), initialProps: { currentDate: new Date(2025, 0, 15) } },
      );
      await waitFor(() => expect(spy).toHaveBeenCalledTimes(3));
      await waitFor(() => expect(result.current.isSuccess).toBe(true));

      rerender({ currentDate: new Date(2025, 1, 1) });

      // 読み込み中を挟まず、切り替えた直後のレンダーで2月のデータ (まとめ取りで振り分け済み) が返る
      expect(result.current.isPending).toBe(false);
      expect(result.current.data?.[0]?.id).toBe("2024-12-01");
      const callsToFebruary = spy.mock.calls.filter(([startDate]) => startDate === "2025-01-26");
      expect(callsToFebruary).toHaveLength(0);
    });

    it("圏外では先読みしない", async () => {
      const spy = vi.spyOn(mockApi, "getCalendarEntries").mockResolvedValue([]);
      onlineManager.setOnline(false);

      const { result } = renderHook(
        () => useCalendarQuery(mockClient, { currentDate: new Date(2025, 0, 15), api: mockApi }),
        { wrapper: createWrapper() },
      );
      await waitFor(() => expect(result.current.fetchStatus).not.toBe("fetching"));
      await new Promise((resolve) => setTimeout(resolve, 20));

      const requestedMonths = spy.mock.calls.map(([startDate]) => startDate);
      expect(requestedMonths).not.toContain("2024-10-27");
      expect(requestedMonths).not.toContain("2025-02-23");
    });
  });

  describe("月を送ったときの取得", () => {
    it("月を送ってすぐは取りに行かず、少し待ってから取る。速く通り過ぎた月は取らない", async () => {
      const spy = vi.spyOn(mockApi, "getCalendarEntries").mockResolvedValue([]);

      const { result, rerender } = renderHook(
        ({ currentDate }) => useCalendarQuery(mockClient, { currentDate, api: mockApi }),
        { wrapper: createWrapper(), initialProps: { currentDate: new Date(2025, 0, 15) } },
      );
      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      await waitFor(() => expect(spy).toHaveBeenCalledTimes(3));
      spy.mockClear();

      // 6月へ飛んですぐ7月へ (6月は通り過ぎただけ)
      rerender({ currentDate: new Date(2025, 5, 1) });
      rerender({ currentDate: new Date(2025, 6, 1) });
      expect(spy).not.toHaveBeenCalled();
      expect(result.current.fetchStatus).toBe("idle");

      await new Promise((resolve) => setTimeout(resolve, CALENDAR_FETCH_SETTLE_MS + 50));
      await waitFor(() => expect(result.current.isSuccess).toBe(true));

      const requestedStarts = spy.mock.calls.map(([startDate]) => startDate);
      // 7月 (前後がまだ無いので 6月〜8月をまとめて取る: 6/1〜)
      expect(requestedStarts[0]).toBe("2025-06-01");
      // 6月だけを取りに行くことはしていない
      expect(spy.mock.calls.filter(([s, e]) => s === "2025-06-01" && e === "2025-07-12")).toHaveLength(0);
    });
  });

  describe("useCalendarMonthEntries", () => {
    it("自分からは取りに行かず、キャッシュにあるデータだけを返す", async () => {
      const spy = vi.spyOn(DashboardAPI.prototype, "getCalendarEntries").mockResolvedValue([]);
      const queryClient = createQueryClient();

      const { result: empty } = renderHook(
        () => useCalendarMonthEntries(mockClient, new Date(2025, 0, 1)),
        { wrapper: createWrapper(queryClient) },
      );
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(empty.current).toBeUndefined();
      expect(spy).not.toHaveBeenCalled();

      const cached: CalendarItem[] = [
        { id: "a", type: "practice", date: "2025-01-10", title: "", metadata: {} },
      ];
      queryClient.setQueryData(["calendar", "2024-12-29", "2025-02-08"], cached);
      const { result } = renderHook(
        () => useCalendarMonthEntries(mockClient, new Date(2025, 0, 20)),
        { wrapper: createWrapper(queryClient) },
      );
      expect(result.current).toEqual(cached);
    });
  });
});
