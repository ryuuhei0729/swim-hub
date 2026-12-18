import React from "react";
import { View, Text, StyleSheet, type StyleProp, type ViewStyle } from "react-native";
import { useTranslation } from "react-i18next";

/**
 * 長水路 / 短水路の印。同じ種目でもタイムの物差しが違うので、ひと目で分かるよう色を分ける
 * (2026-12-03 ユーザー指定「長水路と短水路はもっと目立たせたい」)。
 * 長水路は藍、短水路は青緑。ベスト差のバッジ (青・橙・赤) と取り違えない色にしている
 */
export const PoolBadge: React.FC<{ poolType: number; style?: StyleProp<ViewStyle> }> = ({
  poolType,
  style,
}) => {
  const { t } = useTranslation();
  const isLong = poolType !== 0;
  return (
    <View style={[styles.badge, isLong ? styles.long : styles.short, style]}>
      <Text
        style={[styles.text, isLong ? styles.longText : styles.shortText]}
        numberOfLines={1}
      >
        {isLong ? t("recordMobile.poolTypeLong") : t("recordMobile.poolTypeShort")}
      </Text>
    </View>
  );
};

const styles = StyleSheet.create({
  badge: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 4,
  },
  long: {
    backgroundColor: "#E0E7FF",
  },
  short: {
    backgroundColor: "#CCFBF1",
  },
  text: {
    fontSize: 11,
    fontWeight: "700",
    textAlign: "center",
  },
  longText: {
    color: "#3730A3",
  },
  shortText: {
    color: "#0F766E",
  },
});
