"use client";

// =============================================================================
// セグメントスイッチ。ランキングの絞り込みと、距離・種目などのチップ選択で共有する。
// グレーの枠の中に選択肢を並べ、選択中だけを塗る。塗り方は `appearance` で選ぶ:
//   - raised (既定): 白く浮かせる (web の FilterRadioGroup の variant="switch" と同じ)。
//     2026-12-03 にランキングも primary に変えたため、今はどこからも使っていない
//   - primary: 青地に白。距離・種目・泳法の選択とランキング (web の segmentedSwitchStyles と同じ)
// `startsNewRow` の選択肢の前には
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

/** 選択中の見た目。raised = 白く浮かせる、primary = 青地に白文字 (練習ログ・ランキング) */
export type SwitchAppearance = "raised" | "primary";

export interface SegmentedSwitchProps<T extends string | number> {
  /** 読み上げ用のグループ名 (「性別」「種目」など。画面には出さない) */
  accessibilityLabel: string;
  options: SwitchOption<T>[];
  selectedValue: T;
  onSelect: (value: T) => void;
  /** 枠を1行のまま横スクロールさせるか */
  scrollable?: boolean;
  appearance?: SwitchAppearance;
  testID?: string;
}

export function SegmentedSwitch<T extends string | number>({
  accessibilityLabel,
  options,
  selectedValue,
  onSelect,
  scrollable = false,
  appearance = "raised",
  testID,
}: SegmentedSwitchProps<T>) {
  return (
    <SwitchTrack
      scrollable={scrollable}
      accessibilityRole="radiogroup"
      accessibilityLabel={accessibilityLabel}
      testID={testID}
    >
      {options.map((option, index) => {
        const selected = option.value === selectedValue;
        const itemStyles = getSwitchItemStyles(selected, appearance);
        return (
          <React.Fragment key={String(option.value)}>
            {option.startsNewRow && index > 0 && <View style={styles.separator} />}
            <Pressable
              style={itemStyles.item}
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
              <Text style={itemStyles.text} numberOfLines={1}>
                {option.label}
              </Text>
            </Pressable>
          </React.Fragment>
        );
      })}
    </SwitchTrack>
  );
}

/**
 * スイッチの枠 (グレーの角丸 + 項目を並べる行)。`scrollable` なら横スクロール + 右端の暗いフェード。
 * 項目は呼び出し側が自分の Pressable / testID / a11y で並べ、見た目だけ `getSwitchItemStyles` を使う。
 */
export function SwitchTrack({
  children,
  scrollable = false,
  accessibilityRole,
  accessibilityLabel,
  testID,
}: {
  children: React.ReactNode;
  scrollable?: boolean;
  accessibilityRole?: "radiogroup";
  accessibilityLabel?: string;
  testID?: string;
}) {
  const track = (
    <View
      style={styles.track}
      accessibilityRole={accessibilityRole}
      accessibilityLabel={accessibilityLabel}
      testID={testID}
    >
      {children}
    </View>
  );
  if (!scrollable) return track;
  return <ScrollableTrack testID={testID}>{track}</ScrollableTrack>;
}

/** 項目 (Pressable) と文字 (Text) のスタイル。選択中の色だけ appearance で変わる */
export function getSwitchItemStyles(selected: boolean, appearance: SwitchAppearance = "raised") {
  const selectedItem = appearance === "primary" ? styles.itemSelectedPrimary : styles.itemSelected;
  const selectedText =
    appearance === "primary" ? styles.itemTextSelectedPrimary : styles.itemTextSelected;
  return {
    item: [styles.item, selected && selectedItem],
    text: [styles.itemText, selected && selectedText],
  };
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
        // RN の横 ScrollView は既定で flexGrow: 1 を持ち、縦にスクロールするフォームの中では
        // 縦方向にも伸びて後ろの欄を画面の外へ押し出す (練習ログで本数・サークル・タイムが
        // 見えなくなった。2026-11-30 シミュレータで再現)。中身の高さに留める
        style={styles.scrollView}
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
  scrollView: {
    flexGrow: 0,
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
  // 枠のグレーは web の bg-gray-100 と同じ #F3F4F6 (未選択の項目が沈んで見えないよう、
  // ユーザー指定で #E5E7EB から1段明るくした)
  track: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    backgroundColor: "#F3F4F6",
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
  itemSelectedPrimary: {
    backgroundColor: "#2563EB",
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
  itemTextSelectedPrimary: {
    color: "#FFFFFF",
    fontWeight: "700",
  },
});
