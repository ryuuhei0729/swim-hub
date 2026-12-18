"use client";

import React from "react";
import {
  View,
  Text,
  ScrollView,
  Pressable,
  RefreshControl,
  Platform,
  StyleSheet,
} from "react-native";
import { Feather } from "@expo/vector-icons";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useTranslation } from "react-i18next";
import { formatDate } from "@apps/shared/utils/date";
import { RetryView } from "@/components/layout/RetryView";
import { LoadingSpinner } from "@/components/layout/LoadingSpinner";
import { useDateLocale } from "@/hooks/useDateLocale";
import { usePullToRefresh } from "@/hooks/usePullToRefresh";
import { useSafeInsets } from "@/hooks/useSafeInsets";
import { useTodoItems, type TodoRow } from "@/hooks/useTodoItems";
import { getAutoAdjustedFooterPadding } from "@/utils/safeFooterPadding";
import { cardSurface, colors } from "@/constants/theme";
import type { MainStackParamList } from "@/navigation/types";

type TodoKind = TodoRow["kind"];

const SECTIONS: ReadonlyArray<{
  kind: TodoKind;
  titleKey:
    | "todo.screen.sectionAttendance"
    | "todo.screen.sectionEntry"
    | "todo.screen.sectionRecord";
}> = [
  { kind: "attendance", titleKey: "todo.screen.sectionAttendance" },
  { kind: "entry", titleKey: "todo.screen.sectionEntry" },
  { kind: "record", titleKey: "todo.screen.sectionRecord" },
];

/**
 * ヘッダーの ToDo から開く「やること」の画面。
 * 出欠の未回答 (イベントごとに1行)・エントリー受付中で未提出・大会記録の未入力を、種類ごとの見出しで並べる。
 */
export const TodoScreen: React.FC = () => {
  const { t } = useTranslation();
  const locale = useDateLocale();
  const insets = useSafeInsets();
  const navigation =
    useNavigation<NativeStackNavigationProp<MainStackParamList>>();
  const { rows, isLoading, isError, refetchAll, retryFailed } = useTodoItems();
  const { refreshing, handleRefresh } = usePullToRefresh(refetchAll);

  const handlePress = (row: TodoRow) => {
    switch (row.kind) {
      case "attendance":
        // push で重ねたこの画面を閉じてから、底の MainTabs のチームタブを開く
        // (v7 の navigate は戻らず MainTabs をもう1つ積むため、先に閉じる)
        navigation.goBack();
        navigation.navigate("MainTabs", {
          screen: "Teams",
          params: {
            teamId: row.teamId,
            initialTab: "attendance",
            asMember: true,
          },
        });
        return;
      case "entry":
        // teamId は渡さない: 渡すと保存後にチームタブへ戻される (ホームの旧お知らせ欄と同じ)
        navigation.navigate("CompetitionTabForm", {
          competitionId: row.competitionId,
          date: row.eventDate,
          initialTab: "entry",
        });
        return;
      case "record":
        navigation.navigate("CompetitionTabForm", {
          competitionId: row.competitionId,
          date: row.eventDate,
          initialTab: "record",
        });
        return;
    }
  };

  if (rows.length === 0 && isLoading) {
    return (
      <View style={styles.center} testID="todo-loading">
        <LoadingSpinner message={t("todo.screen.loading")} />
      </View>
    );
  }

  if (rows.length === 0 && isError) {
    return (
      <View style={styles.center} testID="todo-error">
        <RetryView
          message={t("todo.screen.loadFailed")}
          onRetry={() => void retryFailed()}
        />
      </View>
    );
  }

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={[
        styles.content,
        {
          paddingBottom: getAutoAdjustedFooterPadding(
            24,
            insets.bottom,
            Platform.OS,
          ),
        },
      ]}
      contentInsetAdjustmentBehavior="automatic"
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={handleRefresh}
          colors={["#2563EB"]}
          tintColor="#2563EB"
        />
      }
    >
      {rows.length === 0 ? (
        <View style={styles.empty} testID="todo-empty">
          <Feather name="check-circle" size={40} color="#9CA3AF" />
          <Text style={styles.emptyText}>{t("todo.screen.empty")}</Text>
        </View>
      ) : (
        SECTIONS.map(({ kind, titleKey }) => {
          const sectionRows = rows.filter((row) => row.kind === kind);
          if (sectionRows.length === 0) return null;
          return (
            <View key={kind} style={styles.section}>
              <Text style={styles.sectionTitle}>{t(titleKey)}</Text>
              {sectionRows.map((row) => (
                <Pressable
                  key={row.key}
                  style={styles.row}
                  onPress={() => handlePress(row)}
                  accessibilityRole="button"
                >
                  <Feather name="alert-triangle" size={16} color="#B45309" />
                  <View style={styles.rowBody}>
                    <Text style={styles.rowTitle} numberOfLines={2}>
                      {row.eventName}
                    </Text>
                    <Text style={styles.rowLine} numberOfLines={1}>
                      {rowLine(row, t)}
                    </Text>
                  </View>
                  <Text style={styles.rowDate}>
                    {formatDate(row.eventDate, "short", locale)}
                  </Text>
                </Pressable>
              ))}
            </View>
          );
        })
      )}
    </ScrollView>
  );
};

function rowLine(
  row: TodoRow,
  t: (key: string, options?: Record<string, unknown>) => string,
): string {
  switch (row.kind) {
    case "attendance":
      return t("todo.screen.attendanceLine", { teamName: row.teamName });
    case "entry":
      return t("todo.screen.entryLine", { teamName: row.teamName });
    case "record":
      return t("todo.screen.recordLine");
  }
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  content: {
    paddingHorizontal: 16,
    paddingTop: 12,
    gap: 20,
  },
  center: {
    flex: 1,
    justifyContent: "center",
    backgroundColor: colors.background,
  },
  section: {
    gap: 8,
  },
  sectionTitle: {
    fontSize: 13,
    fontWeight: "700",
    color: "#374151",
  },
  row: {
    ...cardSurface,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 12,
    backgroundColor: "#FFFBEB",
    borderColor: "#FDE68A",
  },
  rowBody: {
    flex: 1,
    gap: 2,
  },
  rowTitle: {
    fontSize: 15,
    fontWeight: "600",
    color: "#111827",
  },
  rowLine: {
    fontSize: 12,
    color: "#6B7280",
  },
  rowDate: {
    fontSize: 12,
    color: "#6B7280",
  },
  empty: {
    alignItems: "center",
    gap: 12,
    paddingVertical: 64,
  },
  emptyText: {
    fontSize: 14,
    color: "#6B7280",
  },
});
