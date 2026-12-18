import React from "react";
import { View, Text, Pressable, StyleSheet } from "react-native";
import { Feather } from "@expo/vector-icons";
import { subYears } from "date-fns";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { formatDate, type SupportedLocale } from "@apps/shared/utils/date";
import type { RecordWithDetails } from "@swim-hub/shared/types";
import { SegmentedSwitch } from "@/components/ui/SegmentedSwitch";
import { cardSurface, colors } from "@/constants/theme";
import { useDateLocale } from "@/hooks/useDateLocale";
import { formatTime } from "@/utils/formatters";
import { getRecordDate, type EventHistory, type PoolFilter } from "@/utils/recordList";
import { PoolBadge } from "./PoolBadge";
import { RECORD_LIST_SIDE_MARGIN } from "./recordListLayout";

/**
 * 種目を選んだときの絞り込み: 水路の切り替え (全て / 短水路 / 長水路) と、右に「引き継ぎ」のチェック。
 * チェックを付けるとリレーの引き継ぎの記録だけ、外すと個人の記録だけを並べる (既定は外す)。
 * 種目のボタンと一緒に一覧の上に固定する (スクロールしても動かない)
 */
export const RecordEventFilters: React.FC<{
  pool: PoolFilter;
  onPoolChange: (value: PoolFilter) => void;
  relayOnly: boolean;
  onRelayOnlyChange: (value: boolean) => void;
}> = ({ pool, onPoolChange, relayOnly, onRelayOnlyChange }) => {
  const { t } = useTranslation();
  return (
    <View style={styles.filters}>
      <SegmentedSwitch<PoolFilter>
        appearance="primary"
        accessibilityLabel={t("competition.table.pool")}
        options={[
          { value: "all", label: t("recordMobile.list.all") },
          // 「引き継ぎ」と 1 行に並べるので略称 (en は SCM / LCM など。ja は短水路 / 長水路のまま)
          { value: 0, label: t("recordMobile.list.poolShortAbbrev") },
          { value: 1, label: t("recordMobile.list.poolLongAbbrev") },
        ]}
        selectedValue={pool}
        onSelect={onPoolChange}
        testID="record-event-pool"
      />
      <Pressable
        onPress={() => onRelayOnlyChange(!relayOnly)}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: relayOnly }}
        accessibilityLabel={t("recordMobile.list.relayOnly")}
        hitSlop={8}
        style={({ pressed }) => (pressed ? [styles.relayCheck, styles.pressed] : styles.relayCheck)}
        testID="record-event-relay"
      >
        <Feather
          name={relayOnly ? "check-square" : "square"}
          size={18}
          color={relayOnly ? colors.primary : "#9CA3AF"}
        />
        <Text style={[styles.relayCheckText, relayOnly && styles.relayCheckTextOn]}>
          {t("recordMobile.list.relayOnly")}
        </Text>
      </Pressable>
    </View>
  );
};

const bestSub = (best: RecordWithDetails, t: TFunction, locale: SupportedLocale) =>
  `${formatDate(getRecordDate(best), "numeric", locale)} ${
    best.competition
      ? best.competition.title || t("competition.client.competitionFallback")
      : `(${t("competition.client.bulkInputLabel")})`
  }`;

interface RecordEventSummaryProps {
  pool: PoolFilter;
  /** 「引き継ぎ」のチェック。付いているときは見出しを「引き継ぎベスト」にする */
  relayOnly: boolean;
  /** 選んでいる水路の自己ベスト (pool が "all" のときは使わない) */
  history: EventHistory;
  /** 「全て」のときに並べる、長水路と短水路それぞれの自己ベスト */
  longHistory: EventHistory;
  shortHistory: EventHistory;
  today: Date;
}

/**
 * 種目を選んだときのベストの欄 (一覧と一緒にスクロールする)。一覧と同じ記録 (個人 / 引き継ぎ) で出す。
 * - 全て: 長水路と短水路のベストを並べる (物差しが違うので 1 年前との差は出さない)
 * - 水路を絞ったとき: ベストと「1 年前の時点のベスト」、その差
 * 当てはまる記録が無いときは「条件に合う記録はありません」
 */
export const RecordEventSummary: React.FC<RecordEventSummaryProps> = ({
  pool,
  relayOnly,
  history,
  longHistory,
  shortHistory,
  today,
}) => {
  const { t } = useTranslation();
  const locale = useDateLocale();
  const bestLabel = t(relayOnly ? "recordMobile.list.relayBest" : "recordMobile.list.personalBest");
  const empty = <Text style={styles.empty}>{t("recordMobile.list.noMatchingRecords")}</Text>;

  if (pool === "all") {
    const columns = [
      { poolType: 1, best: longHistory.best },
      { poolType: 0, best: shortHistory.best },
    ].filter((column) => column.best);
    if (columns.length === 0) return empty;
    return (
      <View style={styles.card} testID="record-event-summary">
        <View style={styles.columns}>
          {columns.map(({ poolType, best }) => (
            <View key={poolType} style={styles.column}>
              <View style={styles.labelRow}>
                <Text style={styles.label}>{bestLabel}</Text>
                <PoolBadge poolType={poolType} />
              </View>
              <Text style={styles.bestValue}>{formatTime(best!.time)}</Text>
              <Text style={styles.sub} numberOfLines={1}>
                {bestSub(best!, t, locale)}
              </Text>
            </View>
          ))}
        </View>
      </View>
    );
  }

  const { best, bestOneYearAgo } = history;
  if (!best) return empty;
  const improvement = bestOneYearAgo !== null ? bestOneYearAgo - best.time : null;
  return (
    <View style={styles.card} testID="record-event-summary">
      <View style={styles.columns}>
        <View style={styles.column}>
          <Text style={styles.label}>{bestLabel}</Text>
          <Text style={styles.bestValue}>{formatTime(best.time)}</Text>
          <Text style={styles.sub} numberOfLines={1}>
            {bestSub(best, t, locale)}
          </Text>
        </View>
        {bestOneYearAgo !== null && (
          <View style={styles.column}>
            <Text style={styles.label}>
              {t(
                relayOnly
                  ? "recordMobile.list.relayBestOneYearAgo"
                  : "recordMobile.list.bestOneYearAgo",
              )}
            </Text>
            <Text style={styles.pastValue}>{formatTime(bestOneYearAgo)}</Text>
            <Text style={styles.sub}>
              {t("recordMobile.list.asOf", {
                date: formatDate(subYears(today, 1), "numeric", locale),
              })}
            </Text>
          </View>
        )}
      </View>
      {improvement !== null && (
        <View style={styles.diffRow} testID="record-event-improvement">
          {improvement > 0 ? (
            <View style={styles.diffChip}>
              <Feather name="arrow-up" size={14} color="#1D4ED8" />
              <Text style={styles.diffText}>
                {t("recordMobile.list.improvedInYear", {
                  diff: formatTime(improvement),
                })}
              </Text>
            </View>
          ) : (
            <Text style={styles.noChange}>{t("recordMobile.list.noChangeInYear")}</Text>
          )}
        </View>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  filters: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    paddingHorizontal: RECORD_LIST_SIDE_MARGIN,
    paddingTop: 8,
    paddingBottom: 2,
  },
  relayCheck: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingVertical: 6,
    paddingHorizontal: 4,
  },
  pressed: {
    opacity: 0.6,
  },
  relayCheckText: {
    fontSize: 14,
    fontWeight: "600",
    color: colors.textSecondary,
  },
  relayCheckTextOn: {
    color: colors.primary,
  },
  card: {
    ...cardSurface,
    borderRadius: 14,
    // 下に並ぶ記録の一覧と左右の端をそろえる
    marginHorizontal: RECORD_LIST_SIDE_MARGIN,
    marginTop: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  columns: {
    flexDirection: "row",
    gap: 12,
  },
  column: {
    flex: 1,
    minWidth: 0,
  },
  labelRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  label: {
    fontSize: 11,
    color: colors.textSecondary,
  },
  bestValue: {
    fontSize: 22,
    fontWeight: "700",
    color: colors.textPrimary,
    fontVariant: ["tabular-nums"],
  },
  pastValue: {
    fontSize: 22,
    fontWeight: "700",
    color: colors.textSecondary,
    fontVariant: ["tabular-nums"],
  },
  sub: {
    fontSize: 11,
    color: colors.textSecondary,
  },
  diffRow: {
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: "#F1F5F9",
    flexDirection: "row",
  },
  diffChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: "#DBEAFE",
  },
  diffText: {
    fontSize: 14,
    fontWeight: "700",
    color: "#1D4ED8",
  },
  noChange: {
    fontSize: 13,
    color: colors.textSecondary,
  },
  empty: {
    paddingVertical: 24,
    textAlign: "center",
    fontSize: 14,
    color: colors.textSecondary,
  },
});
