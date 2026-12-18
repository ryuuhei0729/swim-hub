import React from "react";
import { View, Text, StyleSheet, type StyleProp, type TextStyle, type ViewStyle } from "react-native";
import { getDay, isValid, parseISO } from "date-fns";
import { formatDate } from "@apps/shared/utils/date";
import { colors } from "@/constants/theme";
import { useDateLocale } from "@/hooks/useDateLocale";

// =============================================================================
// 日付ごとに並べる一覧の共通部品 (練習・大会の一覧、2026-12-03 ユーザーと決めた形)
//   月の見出し → 月ごとに 1 枚の白いカード → カードの中に 1 日 (1 大会) 1 行。
//   行の左に日付の数字と曜日 (日曜は赤、土曜は青) を置く。チームの予定タブと同じ見え方
// =============================================================================

const SUNDAY = 0;
const SATURDAY = 6;

/** 月の見出し (「2026年12月」)。month は yyyy-MM-dd。style で左右の余白を一覧に合わせられる */
export const ListMonthHeader: React.FC<{ month: string; style?: StyleProp<TextStyle> }> = ({
  month,
  style,
}) => {
  const locale = useDateLocale();
  return (
    <Text style={[dateListStyles.sectionHeader, style]} accessibilityRole="header">
      {formatDate(month, "yearMonth", locale)}
    </Text>
  );
};

/** 一覧の見出し (タグ名・年など、月の見出しと同じ見た目) */
export const ListSectionHeader: React.FC<{ title: string; style?: StyleProp<TextStyle> }> = ({
  title,
  style,
}) => (
  <Text style={[dateListStyles.sectionHeader, style]} accessibilityRole="header">
    {title}
  </Text>
);

/**
 * 行の左の日付の列。月の見出しの下では日の数字だけ、月をまたいで並ぶ一覧では「12/2」の形
 */
export const ListDateColumn: React.FC<{ date: string; withMonth?: boolean }> = ({
  date,
  withMonth,
}) => {
  const locale = useDateLocale();
  const parsed = parseISO(date);
  const dayOfWeek = isValid(parsed) ? getDay(parsed) : -1;
  return (
    <View style={[dateListStyles.dateColumn, withMonth && dateListStyles.dateColumnWithMonth]}>
      <Text
        style={[dateListStyles.dateLabel, withMonth && dateListStyles.dateLabelWithMonth]}
        numberOfLines={1}
      >
        {formatDate(date, withMonth ? "monthDayNumeric" : "dayNumber", locale)}
      </Text>
      <Text
        style={[
          dateListStyles.weekday,
          dayOfWeek === SUNDAY && dateListStyles.sunday,
          dayOfWeek === SATURDAY && dateListStyles.saturday,
        ]}
      >
        {isValid(parsed) ? formatDate(date, "weekdayShort", locale) : ""}
      </Text>
    </View>
  );
};

/** 月のカードの中の 1 行の枠。最初の行と最後の行だけ角を丸め、上下の線を引く */
export function listSegmentStyle(isFirst: boolean, isLast: boolean): StyleProp<ViewStyle> {
  return [
    dateListStyles.segment,
    isFirst ? dateListStyles.segmentFirst : dateListStyles.segmentDivider,
    isLast && dateListStyles.segmentLast,
  ];
}

export const dateListStyles = StyleSheet.create({
  sectionHeader: {
    marginHorizontal: 18,
    marginTop: 12,
    marginBottom: 6,
    fontSize: 14,
    fontWeight: "700",
    color: "#374151",
  },
  segment: {
    marginHorizontal: 16,
    backgroundColor: colors.surface,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    borderColor: colors.border,
  },
  segmentFirst: {
    borderTopWidth: 1,
    borderTopLeftRadius: 14,
    borderTopRightRadius: 14,
  },
  segmentDivider: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: "#E2E8F0",
  },
  segmentLast: {
    borderBottomWidth: 1,
    borderBottomLeftRadius: 14,
    borderBottomRightRadius: 14,
  },
  /** 行の中身 (左に日付の列、右に本文) */
  row: {
    flexDirection: "row",
    gap: 10,
    paddingVertical: 8,
    paddingLeft: 8,
    paddingRight: 12,
  },
  body: {
    flex: 1,
    minWidth: 0,
  },
  pressed: {
    opacity: 0.6,
  },
  dateColumn: {
    width: 40,
    alignItems: "center",
    paddingTop: 1,
  },
  dateLabel: {
    fontSize: 17,
    fontWeight: "700",
    color: colors.textPrimary,
    fontVariant: ["tabular-nums"],
  },
  // 「12/31」が 1 行に収まる幅 (幅 40・14pt では「11/1」と「8」に折り返した。2026-12-03 シミュレータで確認)
  dateColumnWithMonth: {
    width: 52,
  },
  dateLabelWithMonth: {
    fontSize: 13,
  },
  weekday: {
    fontSize: 11,
    color: colors.textSecondary,
  },
  sunday: {
    color: "#DC2626",
  },
  saturday: {
    color: colors.primary,
  },
  /** 行の 1 段目 (練習名・大会名。右に場所を小さく添える) */
  title: {
    fontSize: 14,
    fontWeight: "700",
    color: colors.textPrimary,
    marginBottom: 2,
  },
  titleSub: {
    fontSize: 12,
    fontWeight: "400",
    color: colors.textSecondary,
  },
});
