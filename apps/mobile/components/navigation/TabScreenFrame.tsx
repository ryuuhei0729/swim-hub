"use client";

import React from "react";
import { View, StyleSheet } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { TabScreenHeader } from "./TabScreenHeader";
import { useTopTabBarInset } from "@/hooks/useTopTabBarInset";
import { colors } from "@/constants/theme";

interface TabScreenFrameProps {
  title: string;
  /** このタブが選ばれているか。選ばれていないタブはヘッダーを隠す (非表示のタブに同じ3ボタンが残らないように) */
  selected: boolean;
  children: React.ReactNode;
}

/** StyleSheet.create を通さない素のオブジェクト (web では style 属性に出て、display が確認できる) */
const HIDDEN = { display: "none" } as const;

/**
 * タブ画面の枠。上の安全領域 (iPad は上部の浮きタブバーの下) を取り、その下に共通ヘッダーを置く。
 * 各タブの画面は上・左右の安全領域を取らない (二重の余白にしない)。
 * TabNavigator の screenLayout で全てのタブ画面を包むので、画面の loading / error / empty でもヘッダーが出る。
 */
export const TabScreenFrame: React.FC<TabScreenFrameProps> = ({
  title,
  selected,
  children,
}) => {
  const topTabBarInset = useTopTabBarInset();
  return (
    <SafeAreaView style={styles.container} edges={["top", "left", "right"]}>
      <View style={[{ paddingTop: topTabBarInset }, selected ? null : HIDDEN]}>
        <TabScreenHeader title={title} />
      </View>
      <View style={styles.body}>{children}</View>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  body: {
    flex: 1,
  },
});
