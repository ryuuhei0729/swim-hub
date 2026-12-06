import React from "react";
import { View, Text, Pressable, StyleSheet } from "react-native";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { toStyleCode } from "@apps/shared/utils/swimStyles";
import type { PracticeLogWithTags, PracticeWithLogs } from "@swim-hub/shared/types";
import { colors } from "@/constants/theme";
import { formatCircleTime, formatTimeAverage, getTextColorForBackground } from "@/utils/formatters";
import {
  getLogAverage,
  getLogTags,
  type PracticeDayGroup,
  type TaggedLogRow,
} from "@/utils/practiceList";
import {
  ListDateColumn,
  ListMonthHeader,
  dateListStyles,
  listSegmentStyle,
} from "@/components/ui/DateGroupedList";

/** 練習 (またはそのメニュー 1 件) を押したとき。log はメニュー未登録の練習なら null */
export type PracticeLogPressHandler = (
  practice: PracticeWithLogs,
  log: PracticeLogWithTags | null,
) => void;

/** 「100m × 6 × 3」。セットが 1 なら「× 1」は省く */
function formatMenu(log: PracticeLogWithTags): string {
  const base = `${log.distance}m × ${log.rep_count}`;
  return log.set_count > 1 ? `${base} × ${log.set_count}` : base;
}

/** 「@1'30" 自由形」(キック・プルは「@1'30" 自由形 Kick」)。サークルが無ければ種目だけ。showStyle が false なら種目は省く (種目の見出しの下で使う) */
function formatMenuDetail(log: PracticeLogWithTags, t: TFunction, showStyle: boolean): string {
  const circle = log.circle ? `@${formatCircleTime(log.circle)}` : "";
  if (!showStyle) return circle;
  const code = toStyleCode(log.style);
  // キック・プルは「自由形 Kick」のように種目の後ろに付ける (Swim は付けない。日別の詳細と同じ)
  const category = log.swim_category && log.swim_category !== "Swim" ? ` ${log.swim_category}` : "";
  const styleName = `${code ? t(`practice.styleAbbrev.${code}`) : log.style}${category}`;
  return circle ? `${circle} ${styleName}` : styleName;
}

const practiceTitle = (practice: PracticeWithLogs, t: TFunction) =>
  practice.title || t("practice.client.practiceTitle");

/** 月の見出し (「2026年12月」) */
export const PracticeMonthHeader = ListMonthHeader;

/** メニュー 1 件: 「100m × 6 × 3 @1'30" 自由形」と右に平均、下にタグ */
const MenuLine: React.FC<{
  log: PracticeLogWithTags;
  showTags?: boolean;
  showStyle?: boolean;
}> = ({ log, showTags = true, showStyle = true }) => {
  const { t } = useTranslation();
  const average = getLogAverage(log);
  const tags = showTags ? getLogTags(log) : [];
  const detail = formatMenuDetail(log, t, showStyle);
  return (
    <View>
      <View style={styles.menuRow}>
        <Text style={styles.menu} numberOfLines={1}>
          {formatMenu(log)}
          {detail ? <Text style={styles.menuDetail}> {detail}</Text> : null}
        </Text>
        {average !== null && (
          <View style={styles.average}>
            <Text style={styles.averageLabel}>{t("practice.list.average")}</Text>
            <Text style={styles.averageValue}>{formatTimeAverage(average)}</Text>
          </View>
        )}
      </View>
      {tags.length > 0 && (
        <View style={styles.tags}>
          {tags.map((tag) => (
            <View key={tag.id} style={[styles.tag, { backgroundColor: tag.color || "#6B7280" }]}>
              <Text
                style={[
                  styles.tagText,
                  { color: getTextColorForBackground(tag.color || "#6B7280") },
                ]}
              >
                {tag.name}
              </Text>
            </View>
          ))}
        </View>
      )}
    </View>
  );
};

/** 練習名と場所 (「朝練 · 辰巳」) */
const PracticeTitle: React.FC<{ practice: PracticeWithLogs }> = ({ practice }) => {
  const { t } = useTranslation();
  return (
    <Text style={dateListStyles.title} numberOfLines={1}>
      {practiceTitle(practice, t)}
      {practice.place ? <Text style={dateListStyles.titleSub}> · {practice.place}</Text> : null}
    </Text>
  );
};

interface PracticeDayRowProps {
  group: PracticeDayGroup;
  isFirstInMonth: boolean;
  isLastInMonth: boolean;
  onLogPress: PracticeLogPressHandler;
}

/**
 * タグを選んでいないときの一覧の 1 日分。日付は 1 回だけ出し、その日の練習を縦に並べる (朝練と夕練は点線で区切る)。
 * メニュー 1 件ごとに押せて、押したメニューだけを詳細で開く (練習名は最初のメニューと一緒に押せる)
 */
export const PracticeDayRow: React.FC<PracticeDayRowProps> = React.memo(function PracticeDayRow({
  group,
  isFirstInMonth,
  isLastInMonth,
  onLogPress,
}) {
  const { t } = useTranslation();
  return (
    <View style={[listSegmentStyle(isFirstInMonth, isLastInMonth), dateListStyles.row]}>
      <ListDateColumn date={group.date} />
      <View style={dateListStyles.body}>
        {group.practices.map((practice, practiceIndex) => {
          const logs = practice.practice_logs ?? [];
          return (
            <View
              key={practice.id}
              style={[styles.practiceBlock, practiceIndex > 0 && styles.practiceBlockDivider]}
            >
              {logs.length === 0 ? (
                <Pressable
                  onPress={() => onLogPress(practice, null)}
                  accessibilityRole="button"
                  accessibilityLabel={practiceTitle(practice, t)}
                  style={({ pressed }) => (pressed ? dateListStyles.pressed : undefined)}
                >
                  <PracticeTitle practice={practice} />
                </Pressable>
              ) : (
                logs.map((log, logIndex) => (
                  <Pressable
                    key={log.id}
                    onPress={() => onLogPress(practice, log)}
                    accessibilityRole="button"
                    accessibilityLabel={`${practiceTitle(practice, t)} ${formatMenu(log)}`}
                    style={({ pressed }) =>
                      pressed
                        ? [logIndex > 0 && styles.menuGap, dateListStyles.pressed]
                        : logIndex > 0
                          ? styles.menuGap
                          : undefined
                    }
                  >
                    {logIndex === 0 && <PracticeTitle practice={practice} />}
                    <MenuLine log={log} />
                  </Pressable>
                ))
              )}
            </View>
          );
        })}
      </View>
    </View>
  );
});

interface PracticeTagLogRowProps {
  row: TaggedLogRow;
  isFirst: boolean;
  isLast: boolean;
  onLogPress: PracticeLogPressHandler;
}

/** タグを選んだときの 1 行: 日付 / メニュー (下に練習名 · 場所) / 平均。種目は見出しに出すので行には出さない */
export const PracticeTagLogRow: React.FC<PracticeTagLogRowProps> = React.memo(
  function PracticeTagLogRow({ row, isFirst, isLast, onLogPress }) {
    const { t } = useTranslation();
    const { practice, log } = row;
    return (
      <View style={listSegmentStyle(isFirst, isLast)}>
        <Pressable
          onPress={() => onLogPress(practice, log)}
          accessibilityRole="button"
          accessibilityLabel={`${practiceTitle(practice, t)} ${formatMenu(log)}`}
          style={({ pressed }) =>
            pressed ? [dateListStyles.row, dateListStyles.pressed] : dateListStyles.row
          }
        >
          <ListDateColumn date={practice.date} withMonth />
          <View style={dateListStyles.body}>
            <MenuLine log={log} showTags={false} showStyle={false} />
            <Text style={styles.subTitle} numberOfLines={1}>
              {practiceTitle(practice, t)}
              {practice.place ? ` · ${practice.place}` : ""}
            </Text>
          </View>
        </Pressable>
      </View>
    );
  },
);

interface PracticeTagMoreRowProps {
  groupKey: string;
  /** まだ出していないメニューの数 */
  remaining: number;
  onPress: (groupKey: string) => void;
}

/** タグを選んだときのカードの最後の行: 「もっと見る (あと n 件)」。押すとそのカードの残りを全部出す */
export const PracticeTagMoreRow: React.FC<PracticeTagMoreRowProps> = React.memo(
  function PracticeTagMoreRow({ groupKey, remaining, onPress }) {
    const { t } = useTranslation();
    const label = `${t("common.loadMore.button")} (${t("common.loadMore.remaining", { n: remaining })})`;
    return (
      <View style={listSegmentStyle(false, true)}>
        <Pressable
          onPress={() => onPress(groupKey)}
          accessibilityRole="button"
          accessibilityLabel={label}
          style={({ pressed }) => (pressed ? [styles.more, dateListStyles.pressed] : styles.more)}
          testID={`practice-tag-more-${groupKey}`}
        >
          <Text style={styles.moreText}>{label}</Text>
        </Pressable>
      </View>
    );
  },
);

const styles = StyleSheet.create({
  more: {
    paddingVertical: 10,
    alignItems: "center",
  },
  moreText: {
    fontSize: 13,
    fontWeight: "600",
    color: colors.primary,
  },
  practiceBlock: {
    gap: 2,
  },
  // 点線は 4 辺の色が揃っていないと iOS で描かれない (RN の RCTBorderDrawing が
  // "Unsupported dashed / dotted border style" で諦める) ので、色は borderColor で 4 辺に付け、
  // 幅だけ上の辺に付ける
  practiceBlockDivider: {
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderColor: colors.border,
    borderStyle: "dashed",
  },
  menuGap: {
    marginTop: 6,
  },
  subTitle: {
    marginTop: 2,
    fontSize: 11,
    color: colors.textSecondary,
  },
  menuRow: {
    flexDirection: "row",
    alignItems: "baseline",
    gap: 10,
  },
  menu: {
    flex: 1,
    fontSize: 13,
    color: "#1F2937",
    fontVariant: ["tabular-nums"],
  },
  menuDetail: {
    color: colors.textSecondary,
  },
  average: {
    flexDirection: "row",
    alignItems: "baseline",
    gap: 4,
  },
  averageLabel: {
    fontSize: 10,
    color: colors.textSecondary,
  },
  averageValue: {
    fontSize: 16,
    fontWeight: "700",
    color: colors.textPrimary,
    fontVariant: ["tabular-nums"],
  },
  tags: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 4,
    marginTop: 4,
  },
  tag: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 12,
  },
  tagText: {
    fontSize: 11,
    fontWeight: "600",
  },
});
