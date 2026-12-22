import React from "react";
import { View, Text, StyleSheet, type StyleProp, type ViewStyle } from "react-native";

/**
 * カードの一番下の行。children (「他 N 種目」など) を出す。children が無ければ何も出さない。
 * カルーセルで高さが揃って伸びたカードでも一番下に来るよう marginTop: "auto" で下に寄せる。
 * カルーセルの ‹ ● › はカードの外 (カードの下) に置くので、この行ではその分を空けない
 * (2026-12-18 ユーザー指定。12-08 にカードの中へ移したものを外へ戻した)
 */
export const DashboardCardFooter: React.FC<{
  children?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}> = ({ children, style }) => {
  if (!children) return null;
  return (
    <View style={[styles.footer, style]}>
      <View style={styles.footerContent}>{children}</View>
    </View>
  );
};

/** カードの下の「他 N 種目」などの文 */
export const DashboardCardFooterText: React.FC<{ children: React.ReactNode; testID?: string }> = ({
  children,
  testID,
}) => (
  <Text style={styles.footerText} numberOfLines={1} testID={testID}>
    {children}
  </Text>
);

const styles = StyleSheet.create({
  footer: {
    marginTop: "auto",
    paddingTop: 6,
    // カードの下の余白は最小 (2) なので、「他 N 種目」の下はここで空ける
    paddingBottom: 8,
    flexDirection: "row",
    alignItems: "center",
  },
  footerContent: {
    flex: 1,
  },
  footerText: {
    fontSize: 12,
    color: "#6B7280",
  },
});
