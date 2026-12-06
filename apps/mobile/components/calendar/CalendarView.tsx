import React, { useEffect, useState } from "react";
import { View, Text, StyleSheet, type LayoutChangeEvent } from "react-native";
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
  Easing,
} from "react-native-reanimated";
import { useTranslation } from "react-i18next";
import type { SupabaseClient } from "@supabase/supabase-js";
import { CalendarHeader } from "./CalendarHeader";
import { CalendarMonthPager } from "./CalendarMonthPager";
import type { CalendarColorSettings } from "@apps/shared/types/calendarColors";

interface CalendarViewProps {
  supabase: SupabaseClient;
  currentDate: Date;
  /** 表示中の月のデータがまだ無い (取得待ち・取得中) */
  isLoading: boolean;
  onDateClick: (date: Date) => void;
  onPrevMonth: () => void;
  onNextMonth: () => void;
  onTodayClick: () => void;
  onMonthYearSelect: (year: number, month: number) => void;
  /** 横にめくって別の月で止まったとき */
  onMonthChange: (month: Date) => void;
  /** 横に動かし始めて進む方向がわかったとき (1 = 次の月へ, -1 = 前の月へ) */
  onDragStart?: (direction: 1 | -1) => void;
  colorSettings: CalendarColorSettings;
}

/**
 * カレンダービューコンポーネント
 * 月間カレンダーを表示する。グリッドは指に追従して横にめくれる (CalendarMonthPager)
 */
export const CalendarView: React.FC<CalendarViewProps> = ({
  supabase,
  currentDate,
  isLoading,
  onDateClick,
  onPrevMonth,
  onNextMonth,
  onTodayClick,
  onMonthYearSelect,
  onMonthChange,
  onDragStart,
  colorSettings,
}) => {
  const { t } = useTranslation();
  const weekdays = t("common.datePicker.weekdays", { returnObjects: true }) as string[];

  // 横にめくれることを伝える動きは、初めて表示中の月のデータが出たあとに1度だけ出す
  const [hasShownData, setHasShownData] = useState(false);
  if (!isLoading && !hasShownData) {
    setHasShownData(true);
  }

  return (
    <View style={styles.container}>
      {/* ヘッダー */}
      <CalendarHeader
        currentDate={currentDate}
        onPrevMonth={onPrevMonth}
        onNextMonth={onNextMonth}
        onTodayClick={onTodayClick}
        onMonthYearSelect={onMonthYearSelect}
      />

      {/* 曜日ヘッダー (めくっても動かさない) */}
      <View style={styles.weekdayHeader}>
        {weekdays.map((day) => (
          <View key={day} style={styles.weekdayCell}>
            <Text style={styles.weekdayText}>{day}</Text>
          </View>
        ))}
      </View>

      {/* カレンダーグリッド (横にめくる) */}
      <View>
        <CalendarMonthPager
          supabase={supabase}
          currentDate={currentDate}
          colorSettings={colorSettings}
          onDateClick={onDateClick}
          onMonthChange={onMonthChange}
          onDragStart={onDragStart}
          swipeHintEnabled={hasShownData}
        />
        <CalendarLoadingBar visible={isLoading} />
      </View>
    </View>
  );
};

/** 読み込み中にグリッドの上端に出す細いバー。グリッドは隠さず、月の切り替えも止めない */
const CalendarLoadingBar: React.FC<{ visible: boolean }> = ({ visible }) => {
  const { t } = useTranslation();
  const [trackWidth, setTrackWidth] = useState(0);
  const progress = useSharedValue(0);

  useEffect(() => {
    if (!visible) {
      cancelAnimation(progress);
      progress.set(0);
      return;
    }
    progress.set(0);
    progress.set(withRepeat(withTiming(1, { duration: 900, easing: Easing.inOut(Easing.ease) }), -1));
    return () => cancelAnimation(progress);
  }, [visible, progress]);

  const segmentWidth = trackWidth * 0.3;
  const segmentStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: -segmentWidth + progress.get() * (trackWidth + segmentWidth) }],
  }));

  if (!visible) return null;
  return (
    <View
      style={styles.loadingTrack}
      onLayout={(e: LayoutChangeEvent) => setTrackWidth(e.nativeEvent.layout.width)}
      pointerEvents="none"
      testID="calendar-loading-bar"
      accessibilityRole="progressbar"
      accessibilityLabel={t("common.loading")}
    >
      <Animated.View style={[styles.loadingSegment, { width: segmentWidth }, segmentStyle]} />
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    backgroundColor: "#FFFFFF",
  },
  weekdayHeader: {
    flexDirection: "row",
    borderBottomWidth: 1,
    borderBottomColor: "#E5E7EB",
    backgroundColor: "#F9FAFB",
  },
  weekdayCell: {
    flex: 1,
    paddingVertical: 3,
    alignItems: "center",
  },
  weekdayText: {
    fontSize: 12,
    fontWeight: "600",
    color: "#6B7280",
  },
  loadingTrack: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    height: 2,
    overflow: "hidden",
    backgroundColor: "#DBEAFE",
  },
  loadingSegment: {
    height: 2,
    backgroundColor: "#2563EB",
  },
});
