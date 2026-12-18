import React, { useMemo } from "react";
import { View, Text, Pressable, StyleSheet } from "react-native";
import { Feather } from "@expo/vector-icons";
import { useTranslation } from "react-i18next";
import { BottomSheet } from "@/components/history";
import { ChipScrollRow } from "@/components/ui/ChipScrollRow";
import { colors } from "@/constants/theme";
import { STROKE_ORDER, groupEventsByStroke, type EventOption } from "@/utils/recordList";
import { RECORD_LIST_SIDE_MARGIN } from "./recordListLayout";

/** ボタンの表記「50m Fr」(モック・ホームの次の大会カードと同じ、距離と略号の間に空白) */
const eventLabel = (event: EventOption) => `${event.style.distance}m ${event.style.style}`;

/** 上のボタンに並べる、よく泳ぐ種目の数 (残りは「その他」から) */
export const TOP_EVENT_COUNT = 4;

interface RecordEventChipsProps {
  /** 全期間で泳いだ回数が多い順の種目 */
  events: EventOption[];
  /** 選んでいる種目。null は何も選んでいない (大会ごとの一覧) */
  selectedStyleId: number | null;
  onSelect: (styleId: number | null) => void;
  onOpenMore: () => void;
}

/**
 * 大会タブの上の種目のボタン。よく泳ぐ種目 (横スクロール) と、右端に固定した「その他」。
 * 押すとその種目に絞り、選んでいるボタンをもう一度押すと解除して大会ごとの一覧に戻る
 * (「すべて」のボタンは置かない。2026-12-03 ユーザー指定)。
 * 「その他」から選んだ種目は、選んでいる間だけ先頭に出す
 */
export const RecordEventChips: React.FC<RecordEventChipsProps> = ({
  events,
  selectedStyleId,
  onSelect,
  onOpenMore,
}) => {
  const { t } = useTranslation();
  const chips = useMemo(() => {
    const top = events.slice(0, TOP_EVENT_COUNT);
    const selected = events.find((event) => event.styleId === selectedStyleId);
    return selected && !top.includes(selected) ? [selected, ...top] : top;
  }, [events, selectedStyleId]);

  return (
    <View style={styles.bar}>
      <View style={styles.scroll}>
        {/* 種目のボタンは画面の背景 (グレー) の上に置くので、右端のフェードも背景色にする */}
        <ChipScrollRow contentContainerStyle={styles.row} fadeColor={colors.background}>
          {chips.map((event) => (
            <Chip
              key={event.styleId}
              label={eventLabel(event)}
              selected={selectedStyleId === event.styleId}
              onPress={() => onSelect(selectedStyleId === event.styleId ? null : event.styleId)}
              testID={`record-event-chip-${event.styleId}`}
            />
          ))}
        </ChipScrollRow>
      </View>
      {events.length > TOP_EVENT_COUNT && (
        <Pressable
          onPress={onOpenMore}
          style={[styles.chip, styles.moreChip]}
          accessibilityRole="button"
          accessibilityLabel={t("recordMobile.list.pickEvent")}
          hitSlop={{ top: 4, bottom: 4 }}
          testID="record-event-chip-more"
        >
          <Text style={[styles.chipText, styles.moreText]}>{t("recordMobile.list.more")}</Text>
          <Feather name="chevron-down" size={14} color={colors.primary} />
        </Pressable>
      )}
    </View>
  );
};

const Chip: React.FC<{
  label: string;
  selected: boolean;
  onPress: () => void;
  testID: string;
}> = ({ label, selected, onPress, testID }) => (
  <Pressable
    onPress={onPress}
    style={[styles.chip, selected && styles.chipSelected]}
    // もう一度押すと解除できるので、ラジオではなく選択状態つきのボタンとして読み上げる
    accessibilityRole="button"
    accessibilityState={{ selected }}
    accessibilityLabel={label}
    hitSlop={{ top: 4, bottom: 4 }}
    testID={testID}
  >
    <Text style={[styles.chipText, selected && styles.chipTextSelected]} numberOfLines={1}>
      {label}
    </Text>
  </Pressable>
);

interface RecordEventSheetProps {
  isOpen: boolean;
  onClose: () => void;
  events: EventOption[];
  selectedStyleId: number | null;
  onSelect: (styleId: number | null) => void;
}

/**
 * 「その他」のシート。泳法ごとに、記録がある距離だけをボタンで並べる (記録の回数を添える)。
 * 水路はここでは選ばない (種目を選んだあとの画面で切り替える)
 */
export const RecordEventSheet: React.FC<RecordEventSheetProps> = ({
  isOpen,
  onClose,
  events,
  selectedStyleId,
  onSelect,
}) => {
  const { t } = useTranslation();
  const byStroke = useMemo(() => groupEventsByStroke(events), [events]);
  return (
    <BottomSheet isOpen={isOpen} onClose={onClose} title={t("recordMobile.list.pickEvent")}>
      <View style={styles.sheetBody}>
        {STROKE_ORDER.map((stroke) => (
          <View key={stroke} style={styles.strokeRow}>
            <Text style={styles.strokeName}>{t(`practice.styleAbbrev.${stroke}`)}</Text>
            {byStroke[stroke].length === 0 ? (
              <Text style={styles.noRecords}>{t("recordMobile.list.noRecordsForStroke")}</Text>
            ) : (
              <View style={styles.distances}>
                {byStroke[stroke].map((event) => {
                  const selected = event.styleId === selectedStyleId;
                  return (
                    <Pressable
                      key={event.styleId}
                      onPress={() => onSelect(selected ? null : event.styleId)}
                      style={[styles.chip, styles.distanceChip, selected && styles.chipSelected]}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      accessibilityLabel={eventLabel(event)}
                      testID={`record-event-sheet-${event.styleId}`}
                    >
                      <Text style={[styles.chipText, selected && styles.chipTextSelected]}>
                        {event.style.distance}m
                      </Text>
                      {/* 個人で泳いだ回数。引き継ぎでしか泳いでいない種目は「1R」のように引き継ぎの回数 */}
                      <Text style={[styles.count, selected && styles.countSelected]}>
                        {event.count > 0 ? event.count : `${event.relayCount}R`}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            )}
          </View>
        ))}
      </View>
    </BottomSheet>
  );
};

const styles = StyleSheet.create({
  bar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingTop: 10,
    paddingBottom: 2,
    paddingRight: RECORD_LIST_SIDE_MARGIN,
  },
  scroll: {
    flex: 1,
    minWidth: 0,
  },
  // 下の記録の一覧と左の端をそろえる
  row: {
    gap: 8,
    paddingLeft: RECORD_LIST_SIDE_MARGIN,
  },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    height: 34,
    paddingHorizontal: 14,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "#D1D5DB",
    backgroundColor: colors.surface,
  },
  chipSelected: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  chipText: {
    fontSize: 13,
    fontWeight: "600",
    color: "#374151",
  },
  chipTextSelected: {
    color: "#FFFFFF",
  },
  moreChip: {
    paddingHorizontal: 12,
    borderStyle: "dashed",
    borderColor: "#93C5FD",
  },
  moreText: {
    color: colors.primary,
  },
  sheetBody: {
    gap: 14,
  },
  strokeRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
  },
  strokeName: {
    width: 84,
    paddingTop: 7,
    fontSize: 14,
    fontWeight: "700",
    color: "#374151",
  },
  noRecords: {
    paddingTop: 7,
    fontSize: 13,
    color: "#9CA3AF",
  },
  distances: {
    flex: 1,
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  distanceChip: {
    paddingHorizontal: 12,
    gap: 5,
  },
  count: {
    fontSize: 11,
    color: colors.textSecondary,
  },
  countSelected: {
    color: "#DBEAFE",
  },
});
