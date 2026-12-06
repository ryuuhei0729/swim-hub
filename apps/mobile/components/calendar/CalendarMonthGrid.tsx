import React, { useMemo } from "react";
import { View, StyleSheet, type LayoutChangeEvent } from "react-native";
import { format, getDay } from "date-fns";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { CalendarItem } from "@apps/shared/types/ui";
import type { CalendarColorSettings } from "@apps/shared/types/calendarColors";
import { getCalendarGridDays, useCalendarMonthEntries } from "@/hooks/useCalendarQuery";
import { CalendarDay } from "./CalendarDay";

const NO_ENTRIES: CalendarItem[] = [];

interface CalendarMonthGridProps {
  supabase: SupabaseClient;
  /** この月の中の日付 (月初) */
  month: Date;
  /** ページャーの何ページ目か (高さを伝えるときに使う) */
  pageIndex: number;
  width: number;
  colorSettings: CalendarColorSettings;
  onDateClick: (date: Date) => void;
  /** 中身の高さ (予定の数で変わる) を伝える。ページを切り替えるときに高さを補間するのに使う */
  onHeightChange?: (pageIndex: number, height: number) => void;
}

/**
 * 1か月分のグリッド (常に6週)。カレンダーを横にめくる1ページ。
 * データはキャッシュから読むだけで、届く前でも日付の枠はすぐ描く
 */
export const CalendarMonthGrid: React.FC<CalendarMonthGridProps> = React.memo(
  function CalendarMonthGrid({
    supabase,
    month,
    pageIndex,
    width,
    colorSettings,
    onDateClick,
    onHeightChange,
  }) {
    const entries = useCalendarMonthEntries(supabase, month) ?? NO_ENTRIES;
    const monthTime = month.getTime();
    const days = useMemo(() => getCalendarGridDays(new Date(monthTime)), [monthTime]);

    // 日付別のエントリーをマッピング
    const entriesByDate = useMemo(() => {
      const map = new Map<string, CalendarItem[]>();
      for (const item of entries) {
        const list = map.get(item.date);
        if (list) list.push(item);
        else map.set(item.date, [item]);
      }
      return map;
    }, [entries]);

    const handleLayout = (e: LayoutChangeEvent) => {
      onHeightChange?.(pageIndex, e.nativeEvent.layout.height);
    };

    return (
      <View style={[styles.grid, { width }]} onLayout={handleLayout}>
        {days.map((day) => {
          const dayOfWeek = getDay(day); // 0 = 日曜日, 6 = 土曜日
          return (
            <View key={day.getTime()} style={styles.dayWrapper}>
              <CalendarDay
                date={day}
                currentDate={month}
                entries={entriesByDate.get(format(day, "yyyy-MM-dd")) ?? NO_ENTRIES}
                onPress={onDateClick}
                isFirstColumn={dayOfWeek === 0}
                isLastColumn={dayOfWeek === 6}
                colorSettings={colorSettings}
              />
            </View>
          );
        })}
      </View>
    );
  },
);

const styles = StyleSheet.create({
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    // 横並びのページの高さに引き伸ばされず、中身の高さを測れるようにする
    alignSelf: "flex-start",
  },
  dayWrapper: {
    width: "14.285714%", // 7列のグリッド（100% / 7）を正確に
  },
});
