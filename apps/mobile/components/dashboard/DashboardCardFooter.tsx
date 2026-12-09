import React, { createContext, useContext } from "react";
import { View, Text, StyleSheet, type StyleProp, type ViewStyle } from "react-native";

/** カードがカルーセルの中にあり、右下に ‹ ● › が重なるか */
export const CarouselNavContext = createContext(false);

/**
 * カードの一番下の行。左に children (「他 N 種目」など) を出し、カルーセルの中では右下に重なる ‹ ● › の分の
 * 高さを空けておく (2026-12-08 ユーザー指定。web と同じく ‹ ● › をカードの外の段からカードの中へ移して縦を詰めた)。
 * カルーセルで高さが揃って伸びたカードでも、‹ ● › と同じ一番下に来るよう marginTop: "auto" で下に寄せる。
 * カルーセルの外で children も無ければ何も出さない
 */
export const DashboardCardFooter: React.FC<{
  children?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}> = ({ children, style }) => {
  const hasNav = useContext(CarouselNavContext);
  if (!hasNav && !children) return null;
  return (
    <View style={[styles.footer, style]}>
      <View style={[styles.footerContent, hasNav && styles.footerContentBesideNav]}>{children}</View>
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
    // ‹ ● › (高さ 24) が収まる高さ。minHeight は paddingTop を含む
    minHeight: 30,
    flexDirection: "row",
    alignItems: "center",
  },
  footerContent: {
    flex: 1,
  },
  footerContentBesideNav: {
    // 右下に重なる ‹ ● › (カード2枚で幅 約 94) と文字が重ならないよう、その幅だけ空ける
    paddingRight: 100,
  },
  footerText: {
    fontSize: 12,
    color: "#6B7280",
  },
});
