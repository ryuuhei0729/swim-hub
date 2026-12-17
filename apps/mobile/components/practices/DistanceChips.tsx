import React, { useState } from "react";
import { View, Text, TextInput, Pressable, StyleSheet } from "react-native";
import { useTranslation } from "react-i18next";
import { SwitchTrack, getSwitchItemStyles } from "@/components/ui/SegmentedSwitch";

/** よく泳ぐ距離プリセット。これ以外は「その他」で直接入力する (web practice-log/types.ts と同一) */
export const DISTANCE_PRESETS = [25, 50, 100, 200] as const;

interface DistanceChipsProps {
  /** 現在の距離。空入力を許容するため number | "" */
  value: number | "";
  onChange: (value: number | "") => void;
  disabled?: boolean;
  testID?: string;
}

/**
 * 距離入力チップ (web PracticeMenuItem の距離プリセット + 「その他」の RN 移植)。
 * プリセット (25/50/100/200) はチップで選択し、「その他」チップは選ぶと枠の下に数値入力欄が出る。
 */
export const DistanceChips: React.FC<DistanceChipsProps> = ({
  value,
  onChange,
  disabled = false,
  testID,
}) => {
  const { t } = useTranslation();
  // 距離がプリセット外 (空含む) なら「その他」入力モードで開始
  const [showCustom, setShowCustom] = useState(
    () => value === "" || !(DISTANCE_PRESETS as readonly number[]).includes(Number(value)),
  );

  // 数字以外を打って無視したとき、その場でわかるように出す案内 (空・フォーカスが外れる・プリセット選択で消す)。
  // iPad の数字キーパッドや外付けキーボードでは「.」を打てるので、無言で無視すると 12.5 が 125 に見える
  const [showIntegerHint, setShowIntegerHint] = useState(false);

  const otherStyles = getSwitchItemStyles(showCustom, "primary");

  return (
    <View style={styles.container} testID={testID}>
      <SwitchTrack scrollable>
        {DISTANCE_PRESETS.map((preset) => {
          const selected = !showCustom && Number(value) === preset;
          const itemStyles = getSwitchItemStyles(selected, "primary");
          return (
            <Pressable
              key={preset}
              style={itemStyles.item}
              onPress={() => {
                setShowIntegerHint(false);
                setShowCustom(false);
                onChange(preset);
              }}
              disabled={disabled}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              testID={testID ? `${testID}-preset-${preset}` : undefined}
            >
              <Text style={itemStyles.text} numberOfLines={1}>
                {preset}
              </Text>
            </Pressable>
          );
        })}
        <Pressable
          style={otherStyles.item}
          onPress={() => {
            if (showCustom) return;
            onChange("");
            setShowCustom(true);
          }}
          disabled={disabled}
          accessibilityRole="button"
          accessibilityState={{ selected: showCustom }}
          testID={testID ? `${testID}-other` : undefined}
        >
          <Text style={otherStyles.text} numberOfLines={1}>
            {t("forms.practiceMenu.distanceOther")}
          </Text>
        </Pressable>
      </SwitchTrack>
      {showCustom && (
        // 「その他」を選んでいる間は、枠の下に数値入力欄を出す
        <TextInput
          style={styles.customInput}
          value={value === "" ? "" : String(value)}
          onChangeText={(text) => {
            if (text === "") {
              setShowIntegerHint(false);
              onChange("");
              return;
            }
            // 距離は整数 (DB も整数列)。数字以外は受け付けない
            // (小数を打てるように見せて 12.5 が 125 に化けるのを防ぐ)
            // 数字以外を含む入力 (貼り付けの「12.5」「1e3」「-50」「1,000」など) は、部分的に拾わず丸ごと無視する
            if (!/^\d+$/.test(text)) {
              setShowIntegerHint(true);
              return;
            }
            // 案内は数字を足しても残す (「12.5」を打つと「12.」が無視され、5 で 125 になる。
            // 案内が 5 で消えると、125 に変わったことに気づけない)。空・フォーカスが外れる・プリセット選択で消す
            onChange(Number(text));
          }}
          placeholder="100"
          placeholderTextColor="#9CA3AF"
          keyboardType="number-pad"
          onBlur={() => setShowIntegerHint(false)}
          editable={!disabled}
          autoFocus
          accessibilityLabel={t("practice.form.distanceLabel")}
          testID={testID ? `${testID}-input` : undefined}
        />
      )}
      {showCustom && showIntegerHint && (
        <Text style={styles.integerHint} accessibilityRole="alert" testID={testID ? `${testID}-integer-hint` : undefined}>
          {t("forms.practiceMenu.distanceIntegerOnly")}
        </Text>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    gap: 8,
    alignItems: "flex-start",
  },
  integerHint: {
    fontSize: 12,
    color: "#DC2626",
  },
  customInput: {
    height: 38,
    width: 80,
    paddingHorizontal: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#2563EB",
    backgroundColor: "#FFFFFF",
    fontSize: 14,
    color: "#111827",
    textAlign: "center",
  },
});
