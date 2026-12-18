import React from "react";
import { View, Text, Pressable, StyleSheet } from "react-native";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import type { RecordWithDetails } from "@swim-hub/shared/types";
import { colors } from "@/constants/theme";
import { formatTime } from "@/utils/formatters";
import { localizedStyleName } from "@/utils/styleName";
import { getRecordDate, type CompetitionGroup } from "@/utils/recordList";
import type { EntryOnlyItem } from "@/utils/entryOnlyFilter";
import {
  ListDateColumn,
  dateListStyles,
  listSegmentStyle,
} from "@/components/ui/DateGroupedList";
import { RecordFeedbackCountBadge } from "@/components/record-feedback/RecordFeedbackCountBadge";
import BestTimeBadge from "./BestTimeBadge";
import { PoolBadge } from "./PoolBadge";
import { RECORD_LIST_SIDE_MARGIN } from "./recordListLayout";

/** FB の件数 (チーム記録のみ)。記録 id ごと */
export type FeedbackSummaries = Record<string, { count: number; unreadCount: number }> | undefined;

const competitionTitle = (group: CompetitionGroup, t: TFunction) =>
  group.isStandalone
    ? `(${t("competition.client.bulkInputLabel")})`
    : group.title || t("competition.client.competitionFallback");

/** 種目名 (ja は「50m 自由形」) */
const eventName = (record: RecordWithDetails, t: TFunction) =>
  localizedStyleName(record.style, t) || t("recordMobile.unknownValue");

/** タイム。リレーの引き継ぎの記録は末尾に R を付ける (以前の一覧と同じ印) */
const RecordTime: React.FC<{ record: RecordWithDetails }> = ({ record }) => (
  <Text style={styles.time}>
    {formatTime(record.time)}
    {record.is_relaying && <Text style={styles.relayMark}> R</Text>}
  </Text>
);

/** ベスト差のバッジ (記録した時点の自己ベストとの差。判定は BestTimeBadge に任せる) */
const BestBadgeCell: React.FC<{ record: RecordWithDetails }> = ({ record }) => (
  <View style={styles.badgeCell}>
    <BestTimeBadge
      recordId={record.id}
      styleId={record.style_id}
      currentTime={record.time}
      recordDate={record.competition?.date ?? record.created_at}
      poolType={record.pool_type}
      isRelaying={record.is_relaying}
      showDiff={false}
      compact
    />
  </View>
);

/**
 * 記録 1 件の行: 種目 / FB / タイム (リレーは R) / ベスト差。
 * 大会に紐づかない一括入力の記録は大会の水路が無いので、記録ごとに水路の印を付ける
 */
const RecordLine: React.FC<{
  record: RecordWithDetails;
  feedback?: { count: number; unreadCount: number };
  showPool?: boolean;
}> = ({ record, feedback, showPool }) => {
  const { t } = useTranslation();
  return (
    <View style={styles.line}>
      <View style={styles.eventCell}>
        <Text style={styles.event} numberOfLines={1}>
          {eventName(record, t)}
        </Text>
        {showPool && <PoolBadge poolType={record.pool_type} />}
        <RecordFeedbackCountBadge
          count={feedback?.count ?? 0}
          hasUnread={(feedback?.unreadCount ?? 0) > 0}
        />
      </View>
      <RecordTime record={record} />
      <BestBadgeCell record={record} />
    </View>
  );
};

/** エントリー済みで記録がまだ無い種目の行: 種目 / 「記録を入力 ›」 */
const EntryLine: React.FC<{ entry: EntryOnlyItem }> = ({ entry }) => {
  const { t } = useTranslation();
  return (
    <View style={styles.line}>
      <View style={styles.eventCell}>
        <Text style={styles.event} numberOfLines={1}>
          {localizedStyleName(entry.styleName, t) || entry.styleName}
        </Text>
      </View>
      <Text style={styles.entered}>{t("dashboard.entry.entered")}</Text>
      <Text style={styles.enterRecord}>{t("recordMobile.list.enterRecord")} ›</Text>
    </View>
  );
};

/** 大会名 · 場所 と、大会の水路の印 */
const CompetitionTitle: React.FC<{ group: CompetitionGroup }> = ({ group }) => {
  const { t } = useTranslation();
  return (
    <View style={styles.titleRow}>
      <Text
        style={[dateListStyles.title, styles.titleText, group.isStandalone && styles.standaloneTitle]}
        numberOfLines={1}
      >
        {competitionTitle(group, t)}
        {group.place ? <Text style={dateListStyles.titleSub}> · {group.place}</Text> : null}
      </Text>
      {!group.isStandalone && group.poolType !== null && <PoolBadge poolType={group.poolType} />}
    </View>
  );
};

interface CompetitionRowProps {
  group: CompetitionGroup;
  isFirstInMonth: boolean;
  isLastInMonth: boolean;
  feedbackSummaries: FeedbackSummaries;
  onRecordPress: (record: RecordWithDetails) => void;
  onEntryPress: (entry: EntryOnlyItem) => void;
}

/**
 * 種目を選んでいないときの一覧の 1 大会分。日付と大会名は 1 回だけ出し、その大会の記録を種目ごとに並べる。
 * 記録 1 件ごとに押せて、押した記録の詳細を開く (大会名は最初の記録と一緒に押せる)。
 * エントリー済みで記録がまだ無い種目は「記録を入力 ›」を出し、押すとその大会の詳細を開く
 */
export const CompetitionRow: React.FC<CompetitionRowProps> = React.memo(function CompetitionRow({
  group,
  isFirstInMonth,
  isLastInMonth,
  feedbackSummaries,
  onRecordPress,
  onEntryPress,
}) {
  const { t } = useTranslation();
  const title = competitionTitle(group, t);
  return (
    <View
      style={[
        listSegmentStyle(isFirstInMonth, isLastInMonth),
        styles.segment,
        dateListStyles.row,
        styles.row,
      ]}
    >
      <ListDateColumn date={group.date} />
      <View style={dateListStyles.body}>
        {group.records.map((record, index) => (
          <Pressable
            key={record.id}
            onPress={() => onRecordPress(record)}
            accessibilityRole="button"
            accessibilityLabel={`${title} ${eventName(record, t)} ${formatTime(record.time)}${record.is_relaying ? " R" : ""}`}
            style={({ pressed }) => (pressed ? dateListStyles.pressed : undefined)}
          >
            {index === 0 && <CompetitionTitle group={group} />}
            <RecordLine
              record={record}
              feedback={feedbackSummaries?.[record.id]}
              showPool={group.isStandalone}
            />
          </Pressable>
        ))}
        {group.entries.map((entry, index) => (
          <Pressable
            key={entry.entryId}
            onPress={() => onEntryPress(entry)}
            accessibilityRole="button"
            accessibilityLabel={`${title} ${entry.styleName} ${t("recordMobile.list.enterRecord")}`}
            style={({ pressed }) => (pressed ? dateListStyles.pressed : undefined)}
          >
            {index === 0 && group.records.length === 0 && <CompetitionTitle group={group} />}
            <EntryLine entry={entry} />
          </Pressable>
        ))}
      </View>
    </View>
  );
});

interface EventRecordRowProps {
  record: RecordWithDetails;
  isFirst: boolean;
  isLast: boolean;
  onRecordPress: (record: RecordWithDetails) => void;
}

/**
 * 種目を選んだときの 1 行: 日付 / 大会名 / 水路の印 / タイム (リレーは R) / ベスト差。
 * 水路・タイム・ベスト差は最小の幅を決めた列にして、大会名の長さやベスト差の文字数で縦がずれないようにする
 * (幅を超えるのは 1500m のタイム・分の表記のベスト差・リレーの R だけ)
 */
export const EventRecordRow: React.FC<EventRecordRowProps> = React.memo(function EventRecordRow({
  record,
  isFirst,
  isLast,
  onRecordPress,
}) {
  const { t } = useTranslation();
  const name = record.competition
    ? record.competition.title || t("competition.client.competitionFallback")
    : `(${t("competition.client.bulkInputLabel")})`;
  return (
    <View style={[listSegmentStyle(isFirst, isLast), styles.segment]}>
      <Pressable
        onPress={() => onRecordPress(record)}
        accessibilityRole="button"
        accessibilityLabel={`${name} ${formatTime(record.time)}${record.is_relaying ? " R" : ""}`}
        style={({ pressed }) =>
          pressed
            ? [dateListStyles.row, styles.row, styles.eventRow, dateListStyles.pressed]
            : [dateListStyles.row, styles.row, styles.eventRow]
        }
      >
        <ListDateColumn date={getRecordDate(record)} withMonth />
        <Text style={styles.eventRowName} numberOfLines={1}>
          {name}
        </Text>
        <View style={styles.poolCell}>
          <PoolBadge poolType={record.pool_type} style={styles.poolCellBadge} />
        </View>
        <RecordTime record={record} />
        <BestBadgeCell record={record} />
      </Pressable>
    </View>
  );
});

/**
 * ベスト差の列の最小の幅。compact の「Best+15.56」(約 70.5) まで収まる (2026-12-18 reviewer が SF の幅で測り、iPhone でも確認)。
 * 「Best+5x.xx」の一部は 1pt 未満、分の表記の差 (「Best+1:00.00」約 81) は大きくはみ出し、その行だけ列が広がる
 */
const BADGE_COLUMN_WIDTH = 72;

const styles = StyleSheet.create({
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginBottom: 2,
  },
  titleText: {
    flexShrink: 1,
    marginBottom: 0,
  },
  standaloneTitle: {
    color: "#4B5563",
  },
  line: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: 26,
  },
  eventCell: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  event: {
    flexShrink: 1,
    fontSize: 13,
    color: "#1F2937",
  },
  // 右寄せの数字で列の右端をそろえる。幅を決めておき、左隣の水路の列も縦にそろえる
  // (「9:59.99」まで収まる幅。1500m の「15:00.00」やリレーの R はこの幅を少し超えて押し出す)
  time: {
    minWidth: 72,
    fontSize: 16,
    fontWeight: "700",
    color: colors.textPrimary,
    fontVariant: ["tabular-nums"],
    textAlign: "right",
  },
  relayMark: {
    fontSize: 13,
    fontWeight: "700",
    color: "#DC2626",
  },
  // ベスト差の列。「Best+0.58」も「初」も同じ幅の中で中央に置き、文字数でタイムが動かないようにする
  // (幅を超えるラベルは折り返さず、その行だけ列が広がる。幅の目安は BADGE_COLUMN_WIDTH)
  badgeCell: {
    minWidth: BADGE_COLUMN_WIDTH,
    alignItems: "center",
  },
  entered: {
    fontSize: 12,
    color: colors.textSecondary,
  },
  enterRecord: {
    minWidth: BADGE_COLUMN_WIDTH,
    textAlign: "right",
    fontSize: 12,
    fontWeight: "700",
    color: colors.primary,
  },
  segment: {
    marginHorizontal: RECORD_LIST_SIDE_MARGIN,
  },
  row: {
    gap: 8,
    paddingLeft: 4,
    paddingRight: 8,
  },
  eventRow: {
    alignItems: "center",
  },
  eventRowName: {
    flex: 1,
    minWidth: 0,
    fontSize: 13,
    color: "#374151",
  },
  // 水路の列。「短水路」「長水路」を省略せずに出し、印の幅をそろえる (英語などで長い言語は列が少し広がる)
  poolCell: {
    minWidth: 48,
  },
  poolCellBadge: {
    paddingHorizontal: 4,
  },
});
