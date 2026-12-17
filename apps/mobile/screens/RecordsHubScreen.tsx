import React, { useCallback, useEffect, useState } from "react";
import { View, StyleSheet, Platform, useWindowDimensions } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";
import type { BottomTabScreenProps } from "@react-navigation/bottom-tabs";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { PracticesScreen } from "./PracticesScreen";
import { CompetitionsScreen } from "./CompetitionsScreen";
import type { RecordsSegment, TabParamList } from "@/navigation/types";
import { colors } from "@/constants/theme";

type Props = BottomTabScreenProps<TabParamList, "Records">;

/**
 * iPadOS 26 の幅の広い画面では、ネイティブのタブバーが画面の上部に浮かぶ (下端のバーではない)。
 * ホーム・目標・アカウントは ScrollView の contentInsetAdjustmentBehavior で OS が余白を足すが、
 * この画面の切り替えはスクロールしないので、バーの下端 (画面の上端から約 77pt) に余白を足す
 * (iPad Pro 13 の縦で実測。iPhone と iPad の狭い画面ではバーは下にあるので足さない)
 */
const TOP_TAB_BAR_BOTTOM_EDGE = 84;
const TOP_TAB_BAR_MIN_WIDTH = 700;

/**
 * 記録タブ
 *
 * iOS 標準のタブバーは 5 つまでしか並ばないため、練習タブと大会タブをこの 1 タブに
 * まとめ、上の切り替えで練習記録一覧 / 大会記録一覧を出し分ける。
 * 中身は従来の PracticesScreen / CompetitionsScreen をそのまま使う (`embedded` で
 * 上端のインセットだけこちらが持つ)。表示中でない方はマウントしない
 * (フォーカス時の再取得が両方で走らないように。絞り込みはストアに残るので失われない)。
 * 他画面から開くときは `navigate("MainTabs", { screen: "Records", params: { segment } })`。
 * `openRecord` を渡すと、大会記録一覧でその記録の詳細 (カードをタップしたときと同じ画面) を開く。
 */
export const RecordsHubScreen: React.FC<Props> = ({ route, navigation }) => {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const hasTopTabBar = Platform.OS === "ios" && Platform.isPad && width >= TOP_TAB_BAR_MIN_WIDTH;
  const segmentPaddingTop = hasTopTabBar ? Math.max(8, TOP_TAB_BAR_BOTTOM_EDGE - insets.top) : 8;
  const [segment, setSegment] = useState<RecordsSegment>(route.params?.segment ?? "competitions");

  const requestedSegment = route.params?.segment;
  useEffect(() => {
    if (requestedSegment) setSegment(requestedSegment);
  }, [requestedSegment]);

  // ダッシュボードの FB 受信ポップアップ「記録画面へ」から渡される、詳細を開く要求。
  // 大会記録一覧が処理したらパラメータから消す (タブを開き直したときに再度開かないように)
  const openRecord = route.params?.openRecord;
  const handleOpenRecordHandled = useCallback(() => {
    navigation.setParams({ openRecord: undefined });
  }, [navigation]);

  return (
    <SafeAreaView style={styles.container} edges={["top", "left", "right"]}>
      <View style={[styles.segmentWrap, { paddingTop: segmentPaddingTop }]}>
        <SegmentedControl
          testID="records-segment"
          value={segment}
          onChange={setSegment}
          options={[
            { value: "practices", label: t("navigation.mobile.tabs.practices") },
            { value: "competitions", label: t("navigation.mobile.tabs.competitions") },
          ]}
        />
      </View>
      {segment === "practices" ? (
        <PracticesScreen embedded />
      ) : (
        <CompetitionsScreen
          embedded
          openRecordRequest={openRecord}
          onOpenRecordRequestHandled={handleOpenRecordHandled}
        />
      )}
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  segmentWrap: {
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 4,
  },
});
