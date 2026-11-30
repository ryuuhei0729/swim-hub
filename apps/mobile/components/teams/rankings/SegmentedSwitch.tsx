"use client";

// =============================================================================
// ランキングの絞り込みのセグメントスイッチ (web の FilterRadioGroup の variant="switch" と同じ見た目)。
// グレーの枠の中に選択肢を並べ、選択中だけ白く浮かせる。`startsNewRow` の選択肢の前には
// 縦線を挟む (種目の 個人 | リレー の区切り)。
// 枠ごと横スクロールにできる (`scrollable`)。種目・距離のように選択肢が多い軸で使い、
// 折り返して1つだけ次の行に落ちるのを避ける。スクロールできる間 (右に続きがある間) だけ
// 右端を暗くするグラデーションを重ね、続きがあることを示す (ユーザー指定)。
// 判定は ChipScrollRow と同じ `shouldShowRightFade`。背景が薄いグレーなので、
// ChipScrollRow の白いフェードではなく暗くする向きにしている。
// 押した値はそのまま onSelect で返す (適用ボタンは無い。押したら結果が変わる)。
// =============================================================================

import React, { useState } from "react";
import { View, Text, Pressable, ScrollView, StyleSheet } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { shouldShowRightFade } from "@/components/ui/ChipScrollRow";
/** スイッチの1つの選択肢 */
export interface SwitchOption<T extends string | number> {
  value: T;
  label: string;
  /** true の選択肢の前に縦線を入れる (種目の 個人 | リレー の境目) */
  startsNewRow?: boolean;
}

export interface SegmentedSwitchProps<T extends string | number> {
  /** 読み上げ用のグループ名 (「性別」「種目」など。画面には出さない) */
  accessibilityLabel: string;
  options: SwitchOption<T>[];
  selectedValue: T;
  onSelect: (value: T) => void;
  /** 枠を1行のまま横スクロールさせるか */
  scrollable?: boolean;
  testID?: string;
}

export function SegmentedSwitch<T extends string | number>({
  accessibilityLabel,
  options,
  selectedValue,
  onSelect,
  scrollable = false,
  testID,
}: SegmentedSwitchProps<T>) {
  const track = (
    <View
      style={styles.track}
      accessibilityRole="radiogroup"
      accessibilityLabel={accessibilityLabel}
      testID={testID}
    >
      {options.map((option, index) => {
        const selected = option.value === selectedValue;
        return (
          <React.Fragment key={String(option.value)}>
            {option.startsNewRow && index > 0 && <View style={styles.separator} />}
            <Pressable
              style={[styles.item, selected && styles.itemSelected]}
              onPress={() => {
                if (selected) return;
                onSelect(option.value);
              }}
              accessibilityRole="radio"
              accessibilityState={{ selected, checked: selected }}
              accessibilityLabel={option.label}
              hitSlop={{ top: 4, bottom: 4 }}
              testID={testID ? `${testID}-option-${option.value}` : undefined}
            >
              <Text style={[styles.itemText, selected && styles.itemTextSelected]} numberOfLines={1}>
                {option.label}
              </Text>
            </Pressable>
          </React.Fragment>
        );
      })}
    </View>
  );

  if (!scrollable) return track;
  return <ScrollableTrack testID={testID}>{track}</ScrollableTrack>;
}

/** 横スクロールの枠。右に続きがある間だけ右端を暗くする */
function ScrollableTrack({ children, testID }: { children: React.ReactNode; testID?: string }) {
  const [containerWidth, setContainerWidth] = useState(0);
  const [contentWidth, setContentWidth] = useState(0);
  const [scrollX, setScrollX] = useState(0);
  const showRightFade = shouldShowRightFade({ containerWidth, contentWidth, scrollX });
  // 収まっている間はスクロールさせない (ChipScrollRow と同じ。外側のスワイプを奪わない)
  const isScrollable = contentWidth > containerWidth + 1;

  return (
    <View style={styles.scrollWrapper} onLayout={(e) => setContainerWidth(e.nativeEvent.layout.width)}>
      <ScrollView
        horizontal
        scrollEnabled={isScrollable}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.scrollContent}
        onContentSizeChange={(width) => setContentWidth(width)}
        onScroll={(e) => setScrollX(e.nativeEvent.contentOffset.x)}
        scrollEventThrottle={16}
      >
        {children}
      </ScrollView>
      {showRightFade && (
        <LinearGradient
          colors={["rgba(15,23,42,0)", "rgba(15,23,42,0.22)"]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0 }}
          style={styles.rightFade}
          pointerEvents="none"
          testID={testID ? `${testID}-right-fade` : undefined}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  scrollWrapper: {
    position: "relative",
  },
  scrollContent: {
    paddingRight: 12,
  },
  // 右端の暗いグラデーション。枠 (track) の角丸に合わせて右側だけ丸める
  rightFade: {
    position: "absolute",
    right: 0,
    top: 0,
    bottom: 0,
    width: 56,
    borderTopRightRadius: 10,
    borderBottomRightRadius: 10,
  },
  track: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    backgroundColor: "#E5E7EB",
    borderRadius: 10,
    padding: 3,
    gap: 2,
  },
  separator: {
    width: StyleSheet.hairlineWidth * 2,
    height: 18,
    backgroundColor: "#CBD5E1",
    marginHorizontal: 4,
  },
  // タップ標的の高さは 32dp (+ hitSlop 上下 4dp)。枠の padding と合わせて行の高さは 38dp
  item: {
    minHeight: 32,
    paddingHorizontal: 12,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  itemSelected: {
    backgroundColor: "#FFFFFF",
    shadowColor: "#000000",
    shadowOpacity: 0.12,
    shadowRadius: 2,
    shadowOffset: { width: 0, height: 1 },
    elevation: 1,
  },
  itemText: {
    fontSize: 13,
    fontWeight: "500",
    color: "#4B5563",
  },
  itemTextSelected: {
    color: "#111827",
    fontWeight: "700",
  },
});
