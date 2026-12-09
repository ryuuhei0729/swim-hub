import React from "react";
import { View, Text, Pressable, StyleSheet } from "react-native";
import type { PracticeTag } from "@swim-hub/shared/types";
import { ChipScrollRow } from "@/components/ui/ChipScrollRow";
import { colors } from "@/constants/theme";

interface PracticeTagChipsProps {
  /** 並べるタグ (使われた回数が多い順に並べ替え済み) */
  tags: PracticeTag[];
  /** 選んでいるタグ。null は何も選んでいない (最近の練習の一覧) */
  selectedTagId: string | null;
  onSelect: (tagId: string | null) => void;
}

/**
 * 練習タブの上に並べるタグのボタン。タグを押すとそのタグが付いたメニューだけの一覧に切り替わり、
 * 選んでいるタグをもう一度押すと解除して最近の練習の一覧に戻る (「すべて」のボタンは置かない。
 * 2026-12-03 ユーザー指定)。横にはみ出す分は横スクロール (右端を暗くして続きを示す)
 */
export const PracticeTagChips: React.FC<PracticeTagChipsProps> = ({
  tags,
  selectedTagId,
  onSelect,
}) => {
  return (
    <View style={styles.container}>
      {/* 画面の背景 (グレー) の上に置くので、右端のフェードも背景色にする (白だと帯に見える) */}
      <ChipScrollRow contentContainerStyle={styles.row} fadeColor={colors.background}>
        {tags.map((tag) => (
          <Chip
            key={tag.id}
            label={tag.name}
            color={tag.color}
            selected={selectedTagId === tag.id}
            onPress={() => onSelect(selectedTagId === tag.id ? null : tag.id)}
            testID={`practice-tag-chip-${tag.id}`}
          />
        ))}
      </ChipScrollRow>
    </View>
  );
};

const Chip: React.FC<{
  label: string;
  color?: string;
  selected: boolean;
  onPress: () => void;
  testID: string;
}> = ({ label, color, selected, onPress, testID }) => (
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
    {color ? (
      <View style={[styles.dot, { backgroundColor: selected ? "#FFFFFF" : color }]} />
    ) : null}
    <Text style={[styles.chipText, selected && styles.chipTextSelected]} numberOfLines={1}>
      {label}
    </Text>
  </Pressable>
);

const styles = StyleSheet.create({
  container: {
    paddingTop: 10,
    paddingBottom: 2,
  },
  row: {
    gap: 8,
    paddingHorizontal: 16,
  },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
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
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  chipText: {
    fontSize: 13,
    fontWeight: "600",
    color: "#374151",
  },
  chipTextSelected: {
    color: "#FFFFFF",
  },
});
