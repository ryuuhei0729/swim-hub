"use client";

import { Platform, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

/**
 * iPadOS 26 の幅の広い画面では、ネイティブのタブバーが画面の上部に浮かぶ (下端のバーではない)。
 * そのバーの下端は画面の上端から約 77pt (iPad Pro 13 の縦で実測) なので、余白を足して 84 までを空ける。
 * iPhone と iPad の狭い画面ではバーは下にあるので足さない。
 */
const TOP_TAB_BAR_BOTTOM_EDGE = 84;
const TOP_TAB_BAR_MIN_WIDTH = 700;

/**
 * 上の安全領域の下に、上部の浮きタブバーを避けるために足す余白 (pt)。バーが上に無いときは 0。
 */
export function useTopTabBarInset(): number {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const hasTopTabBar =
    Platform.OS === "ios" && Platform.isPad && width >= TOP_TAB_BAR_MIN_WIDTH;
  return hasTopTabBar ? Math.max(0, TOP_TAB_BAR_BOTTOM_EDGE - insets.top) : 0;
}
