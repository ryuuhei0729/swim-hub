"use client";

import React from "react";
import { View, Text, StyleSheet } from "react-native";
import { useTranslation } from "react-i18next";
import { getDay, isValid, parseISO } from "date-fns";
import { formatDate } from "@apps/shared/utils/date";
import { useDateLocale } from "@/hooks/useDateLocale";

/**
 * 行の左端に置く日付 (上に日、下に曜日。土曜は青・日曜は赤)。
 * チームタブの出欠と予定で同じ見た目にするための共通部品。月は一覧の月見出しで示す。
 *
 * readable: スクリーンリーダーにこの日付を「2026年11月30日(月)」のように 1 つの要素として読ませる。
 * 出欠の行は行全体の読み上げ名に日付が入っているので不要。予定タブのカードは
 * 中のボタンを個別に選べるようにカード全体を読み上げ対象から外しているので、こちらで読ませる
 */
export function EventDateBlock({ date, readable = false }: { date: string; readable?: boolean }) {
  const { t } = useTranslation();
  const dateLocale = useDateLocale();
  const parsed = parseISO(date);
  const valid = isValid(parsed);
  const weekday = valid ? getDay(parsed) : -1;
  const weekdays = t("common.datePicker.weekdays", { returnObjects: true }) as string[];

  return (
    <View
      style={styles.date}
      accessible={readable}
      accessibilityLabel={
        readable && valid ? formatDate(parsed, "longWithWeekday", dateLocale) : undefined
      }
    >
      <Text style={styles.day}>{valid ? parsed.getDate() : "-"}</Text>
      <Text
        style={[styles.weekday, weekday === 0 && styles.sunday, weekday === 6 && styles.saturday]}
      >
        {valid ? (weekdays[weekday] ?? "") : ""}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  date: {
    width: 32,
    alignItems: "center",
  },
  day: {
    fontSize: 16,
    fontWeight: "700",
    color: "#111827",
    lineHeight: 19,
  },
  weekday: {
    fontSize: 10,
    color: "#6B7280",
  },
  sunday: {
    color: "#DC2626",
  },
  saturday: {
    color: "#2563EB",
  },
});
