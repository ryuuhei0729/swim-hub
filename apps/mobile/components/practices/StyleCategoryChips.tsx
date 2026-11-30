import React from "react";
import { View, Text, Pressable, StyleSheet } from "react-native";
import { useTranslation } from "react-i18next";
import { SwitchTrack, getSwitchItemStyles } from "@/components/ui/SegmentedSwitch";
import { SWIM_STYLES } from "@/utils/formatters";

/** 泳法カテゴリ (Swim/Pull/Kick)。個人・チーム代理入力の両画面で共有する唯一の定義元 */
export const SWIM_CATEGORIES = [
  { value: "Swim", label: "Swim" },
  { value: "Pull", label: "Pull" },
  { value: "Kick", label: "Kick" },
] as const;

export type SwimCategory = (typeof SWIM_CATEGORIES)[number]["value"];

interface StyleCategoryChipsProps {
  style: string;
  swimCategory: SwimCategory;
  onChangeStyle: (value: string) => void;
  onChangeCategory: (value: SwimCategory) => void;
  disabled?: boolean;
}

/**
 * 種目 (泳法) チップ + カテゴリ (Swim/Pull/Kick) チップの2段表示。
 * PracticeTabFormScreen (個人の練習ログ) から抽出し、TeamPracticeLogBulkFormScreen
 * (チーム代理入力) と共有する。style 軸と swimCategory 軸を取り違えないこと。
 */
export const StyleCategoryChips: React.FC<StyleCategoryChipsProps> = ({
  style,
  swimCategory,
  onChangeStyle,
  onChangeCategory,
  disabled = false,
}) => {
  const { t } = useTranslation();
  return (
    <View style={styles.container}>
      <Text style={styles.label}>
        {t("practice.form.styleLabel")} <Text style={styles.required}>*</Text>
      </Text>
      <SwitchTrack scrollable>
        {SWIM_STYLES.map((s) => (
          <Pressable
            key={s.value}
            style={getSwitchItemStyles(style === s.value, "primary").item}
            onPress={() => onChangeStyle(s.value)}
            disabled={disabled}
            // 選択中を読み上げで伝える (距離・大会の種目のスイッチと揃える)
            accessibilityRole="button"
            accessibilityState={{ selected: style === s.value, disabled }}
          >
            <Text
              style={getSwitchItemStyles(style === s.value, "primary").text}
            >
              {t(`practice.styleAbbrev.${s.value}`)}
            </Text>
          </Pressable>
        ))}
      </SwitchTrack>
      <SwitchTrack scrollable>
        {SWIM_CATEGORIES.map((c) => (
          <Pressable
            key={c.value}
            style={getSwitchItemStyles(swimCategory === c.value, "primary").item}
            onPress={() => onChangeCategory(c.value)}
            disabled={disabled}
            accessibilityRole="button"
            accessibilityState={{ selected: swimCategory === c.value, disabled }}
          >
            <Text
              style={getSwitchItemStyles(swimCategory === c.value, "primary").text}
            >
              {c.label}
            </Text>
          </Pressable>
        ))}
      </SwitchTrack>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    gap: 8,
  },
  label: {
    fontSize: 14,
    fontWeight: "600",
    color: "#374151",
  },
  required: {
    color: "#EF4444",
  },
});
