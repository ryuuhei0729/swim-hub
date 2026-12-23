import React from "react";
import { View, Text, Pressable, StyleSheet } from "react-native";
import { Feather } from "@expo/vector-icons";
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

/** ベスト 1 件分のカード。poolType を渡すと見出しの横に水路のバッジを出す */
const BestCard: React.FC<{
  label: string;
  best: RecordWithDetails;
  poolType?: number;
}> = ({ label, best, poolType }) => {
  const { t } = useTranslation();
  const locale = useDateLocale();
  return (
    <View
      style={styles.card}
      testID={poolType === undefined ? "record-event-best" : `record-event-best-${poolType}`}
    >
      <View style={styles.labelRow}>
        <Text style={styles.label}>{label}</Text>
        {poolType !== undefined && <PoolBadge poolType={poolType} />}
      </View>
      <Text style={styles.bestValue}>{formatTime(best.time)}</Text>
      <Text style={styles.sub} numberOfLines={1}>
        {bestSub(best, t, locale)}
      </Text>
    </View>
  );
};

interface RecordEventSummaryProps {
  pool: PoolFilter;
  /** 「引き継ぎ」のチェック。付いているときは見出しを「引き継ぎベスト」にする */
  relayOnly: boolean;
  /** 選んでいる水路の自己ベスト (pool が "all" のときは使わない) */
  history: EventHistory;
  /** 「全て」のときに並べる、長水路と短水路それぞれの自己ベスト */
  longHistory: EventHistory;
  shortHistory: EventHistory;
}

/**
 * 種目を選んだときのベストの欄 (一覧と一緒にスクロールする)。一覧と同じ記録 (個人 / 引き継ぎ) で出す。
 * - 全て: 長水路と短水路のベストを、別々のカードで横に並べる (記録がある水路だけ)
 * - 水路を絞ったとき: その水路のベストのカード 1 つ
 * 1 年前との比較は出さない (2026-12-23 ユーザー指定)。
 * 当てはまる記録が無いときは「条件に合う記録はありません」
 */
export const RecordEventSummary: React.FC<RecordEventSummaryProps> = ({
  pool,
  relayOnly,
  history,
  longHistory,
  shortHistory,
}) => {
  const { t } = useTranslation();
  const label = t(relayOnly ? "recordMobile.list.relayBest" : "recordMobile.list.personalBest");
  const isAll = pool === "all";
  const { best } = history;
  const hasBest = isAll ? Boolean(longHistory.best || shortHistory.best) : Boolean(best);

  if (!hasBest) {
    return <Text style={styles.empty}>{t("recordMobile.list.noMatchingRecords")}</Text>;
  }
  return (
    <View style={styles.cards} testID="record-event-summary">
      {isAll ? (
        <>
          {longHistory.best && <BestCard label={label} best={longHistory.best} poolType={1} />}
          {shortHistory.best && <BestCard label={label} best={shortHistory.best} poolType={0} />}
        </>
      ) : (
        best && <BestCard label={label} best={best} />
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
  cards: {
    flexDirection: "row",
    gap: 10,
    // 下に並ぶ記録の一覧と左右の端をそろえる
    marginHorizontal: RECORD_LIST_SIDE_MARGIN,
    marginTop: 10,
  },
  card: {
    ...cardSurface,
    flex: 1,
    minWidth: 0,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  labelRow: {
    flexDirection: "row",
    // 狭い端末や長い訳語では、水路のバッジを次の行に送る
    flexWrap: "wrap",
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
  sub: {
    fontSize: 11,
    color: colors.textSecondary,
  },
  empty: {
    paddingVertical: 24,
    textAlign: "center",
    fontSize: 14,
    color: colors.textSecondary,
  },
});
