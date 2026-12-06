// =============================================================================
// カレンダーデータ取得用React Queryフック（モバイル版）
// =============================================================================

import { DashboardAPI } from "@apps/shared/api/dashboard";
import type { CalendarItem } from "@apps/shared/types/ui";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  onlineManager,
  useQuery,
  useQueryClient,
  type QueryClient,
  type UseQueryResult,
} from "@tanstack/react-query";
import { addDays, addMonths, getDay, startOfMonth } from "date-fns";
import { toISODateString } from "@apps/shared/utils/date";
import { useCallback, useEffect, useMemo, useState } from "react";

export interface UseCalendarQueryOptions {
  currentDate: Date;
  api?: DashboardAPI;
}

/** カレンダーのクエリキー。["calendar"] の前方一致で月のデータ (と日の詳細) をまとめて無効化できる */
export const calendarKeys = {
  all: ["calendar"] as const,
  month: (startDate: string, endDate: string) => ["calendar", startDate, endDate] as const,
};

const CALENDAR_STALE_TIME = 5 * 60 * 1000; // 5分

/** 月表示のグリッドは常に6週 (42日)。月によって5週・6週と高さが変わり、下の欄がずれるのを防ぐ */
export const CALENDAR_GRID_DAYS = 42;

/**
 * 月を送ってから、その月を取りに行くまでの待ち時間。
 * 続けて何か月もめくったときに、通り過ぎただけの月まで取りに行かないようにする
 * (取得済みのデータはこの間も表示される)
 */
export const CALENDAR_FETCH_SETTLE_MS = 150;

/**
 * 1回のリクエストで返る件数の上限 (Supabase/PostgREST の既定の max_rows)。
 * 3か月分をまとめて取った件数がここに達したら欠けている恐れがあるので、表示中の月だけ取り直す
 */
const MAX_ROWS_PER_REQUEST = 1000;

/**
 * 月表示のカレンダーで見えている範囲 (日曜始まりで、前月末・翌月初めを含む6週)。
 * CalendarMonthGrid の日付の並べ方と同じ計算。
 */
export function getCalendarGridRange(dateInMonth: Date): { startDate: string; endDate: string } {
  const monthStart = startOfMonth(dateInMonth);
  const gridStart = addDays(monthStart, -getDay(monthStart));
  return {
    startDate: toISODateString(gridStart),
    endDate: toISODateString(addDays(gridStart, CALENDAR_GRID_DAYS - 1)),
  };
}

/** その月のグリッドに並べる42日 */
export function getCalendarGridDays(dateInMonth: Date): Date[] {
  const monthStart = startOfMonth(dateInMonth);
  const gridStart = addDays(monthStart, -getDay(monthStart));
  return Array.from({ length: CALENDAR_GRID_DAYS }, (_, i) => addDays(gridStart, i));
}

function calendarMonthKey(dateInMonth: Date) {
  const { startDate, endDate } = getCalendarGridRange(dateInMonth);
  return calendarKeys.month(startDate, endDate);
}

const pickRange = (items: CalendarItem[], range: { startDate: string; endDate: string }) =>
  items.filter((item) => item.date >= range.startDate && item.date <= range.endDate);

/**
 * 1か月分 (見えている6週) のエントリーを取る。
 * 前後の月がどちらもまだ手元に無いとき (初回・離れた月へ飛んだとき) は、前月〜翌月を1回で取り、
 * 前後の月のキャッシュにも振り分ける (3回のリクエストが1回で済む)。
 * calendar_view は item_date の範囲で絞り込んでいるので、広く取って日付で分けても月ごとに取った結果と同じになる。
 */
async function fetchCalendarMonth(
  queryClient: QueryClient,
  api: DashboardAPI,
  dateInMonth: Date,
): Promise<CalendarItem[]> {
  const range = getCalendarGridRange(dateInMonth);
  const neighbors = [addMonths(dateInMonth, -1), addMonths(dateInMonth, 1)];
  const missingNeighbors = neighbors.filter(
    (month) => queryClient.getQueryData(calendarMonthKey(month)) === undefined,
  );
  if (missingNeighbors.length < neighbors.length) {
    return api.getCalendarEntries(range.startDate, range.endDate);
  }

  const windowStart = getCalendarGridRange(neighbors[0]!).startDate;
  const windowEnd = getCalendarGridRange(neighbors[1]!).endDate;
  const items = await api.getCalendarEntries(windowStart, windowEnd);
  if (items.length >= MAX_ROWS_PER_REQUEST) {
    return api.getCalendarEntries(range.startDate, range.endDate);
  }
  for (const month of missingNeighbors) {
    const key = calendarMonthKey(month);
    // 取っている間に別の経路 (先読み) で入っていれば、そちらを残す
    if (queryClient.getQueryData(key) === undefined) {
      queryClient.setQueryData(key, pickRange(items, getCalendarGridRange(month)));
    }
  }
  return pickRange(items, range);
}

/**
 * 指定した日が属する月の、カレンダー取得クエリの設定。
 * 前月末・翌月初めの日も押して予定を見られるよう、見えている範囲全体を取る
 */
function calendarMonthQueryOptions(queryClient: QueryClient, api: DashboardAPI, dateInMonth: Date) {
  const month = startOfMonth(dateInMonth);
  return {
    queryKey: calendarMonthKey(month),
    queryFn: () => fetchCalendarMonth(queryClient, api, month),
    staleTime: CALENDAR_STALE_TIME,
  };
}

function useDashboardApi(supabase: SupabaseClient, providedApi?: DashboardAPI) {
  return useMemo(() => providedApi ?? new DashboardAPI(supabase), [supabase, providedApi]);
}

/**
 * カレンダーデータ取得クエリ
 * 指定された月のカレンダーエントリーを取得 (前月末・翌月初めの見えている日を含む)
 *
 * - 月を送ってから CALENDAR_FETCH_SETTLE_MS 待って取りに行く (速くめくった途中の月は取らない)。
 *   取得済みのデータはその間も返す
 * - 表示中の月が取得できたら、前後1か月 → 前後2か月の順に先に取得しておく
 *   (取得済みで新しければ何もしない)。取り直したとき (dataUpdatedAt が変わったとき) も、
 *   古くなった前後の月を取り直す
 */
export function useCalendarQuery(
  supabase: SupabaseClient,
  options: UseCalendarQueryOptions,
): UseQueryResult<CalendarItem[], Error> {
  const { currentDate, api: providedApi } = options;
  const queryClient = useQueryClient();
  const api = useDashboardApi(supabase, providedApi);

  // 同じ月の中で日付だけが変わっても取り直さないよう、月初のタイムスタンプで表す
  const monthTime = startOfMonth(currentDate).getTime();
  const queryOptions = useMemo(
    () => calendarMonthQueryOptions(queryClient, api, new Date(monthTime)),
    [queryClient, api, monthTime],
  );

  // 月を送ったら少し待ってから取りに行く (最初の月はすぐ取る)
  const [settledMonthTime, setSettledMonthTime] = useState(monthTime);
  useEffect(() => {
    if (settledMonthTime === monthTime) return;
    const timer = setTimeout(() => setSettledMonthTime(monthTime), CALENDAR_FETCH_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [monthTime, settledMonthTime]);

  const query = useQuery({ ...queryOptions, enabled: settledMonthTime === monthTime });

  // 表示中の月を優先するため、取得できてから前後の月を先読みする
  const hasCurrentMonth = query.data !== undefined;
  const { dataUpdatedAt } = query;
  useEffect(() => {
    if (!hasCurrentMonth) return;
    // 圏外では失敗するだけなので先読みしない (電波が戻って月を送ったときに取得される)
    if (!onlineManager.isOnline()) return;
    let cancelled = false;
    const month = new Date(monthTime);
    // 失敗しても表示には影響しない (その月を開いたときに改めて取得される)
    const prefetch = (offsets: number[]) =>
      Promise.all(
        offsets.map((offset) =>
          queryClient.prefetchQuery(
            calendarMonthQueryOptions(queryClient, api, addMonths(month, offset)),
          ),
        ),
      );
    void (async () => {
      await prefetch([1, -1]);
      if (cancelled) return;
      await prefetch([2, -2]);
    })();
    return () => {
      cancelled = true;
    };
  }, [hasCurrentMonth, dataUpdatedAt, monthTime, api, queryClient]);

  return query;
}

/**
 * 指定した月のデータを先に取っておく関数を返す (取得済みで新しければ何もしない)。
 * カレンダーを横に動かし始めたとき、進む方向の月を取りに行くのに使う
 */
export function usePrefetchCalendarMonth(
  supabase: SupabaseClient,
  providedApi?: DashboardAPI,
): (dateInMonth: Date) => void {
  const queryClient = useQueryClient();
  const api = useDashboardApi(supabase, providedApi);
  return useCallback(
    (dateInMonth: Date) => {
      if (!onlineManager.isOnline()) return;
      void queryClient.prefetchQuery(calendarMonthQueryOptions(queryClient, api, dateInMonth));
    },
    [queryClient, api],
  );
}

/**
 * カレンダーの1ページ (1か月) が表示に使うデータ。自分からは取りに行かず、
 * useCalendarQuery (表示中の月) と先読みが入れたキャッシュを読むだけ
 * (横にめくって通り過ぎるだけの月まで取りに行かないため)
 */
export function useCalendarMonthEntries(
  supabase: SupabaseClient,
  dateInMonth: Date,
): CalendarItem[] | undefined {
  const queryClient = useQueryClient();
  const api = useDashboardApi(supabase);
  const monthTime = startOfMonth(dateInMonth).getTime();
  const queryOptions = useMemo(
    () => calendarMonthQueryOptions(queryClient, api, new Date(monthTime)),
    [queryClient, api, monthTime],
  );
  return useQuery({ ...queryOptions, enabled: false }).data;
}
