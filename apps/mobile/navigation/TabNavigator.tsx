"use client";

import React, { useCallback } from "react";
import { useNavigationState } from "@react-navigation/native";
import type { BottomTabScreenProps } from "@react-navigation/bottom-tabs";
import { useTranslation } from "react-i18next";
import { DashboardScreen } from "@/screens/DashboardScreen";
import { PracticesScreen } from "@/screens/PracticesScreen";
import { CompetitionsScreen } from "@/screens/CompetitionsScreen";
import { TeamsScreen } from "@/screens/TeamsScreen";
import { GoalsScreen } from "@/screens/GoalsScreen";
import { TabScreenFrame } from "@/components/navigation/TabScreenFrame";
import {
  createTabNavigator,
  TabBarShell,
  tabNavigatorScreenLayout,
  tabScreenOptions,
  useTabNavigatorScreenOptions,
} from "./tabBar";
import { useTeamBadgeCounts } from "@/hooks/useTeamBadgeCounts";
import { formatBadgeCount } from "@/utils/formatBadgeCount";
import type { TabParamList } from "./types";

// 実機では tabBar.native.tsx (OS 標準のタブバー)、web とテストでは tabBar.tsx (JS 描画)
const Tab = createTabNavigator();

type TabScreenLayout = NonNullable<
  React.ComponentProps<typeof Tab.Navigator>["screenLayout"]
>;
type TabScreenLayoutProps = Parameters<TabScreenLayout>[0];

/** ヘッダーの画面名 = タブのラベルと同じ文言 */
const TAB_TITLE_KEYS = {
  Dashboard: "navigation.mobile.tabs.home",
  Practices: "navigation.mobile.tabs.practices",
  Competitions: "navigation.mobile.tabs.competitions",
  Teams: "navigation.mobile.tabs.teams",
  Goals: "navigation.mobile.tabs.goals",
} as const satisfies Record<keyof TabParamList, string>;

const FramedTabScreen: React.FC<{
  routeName: keyof TabParamList;
  routeKey: string;
  children: React.ReactNode;
}> = ({ routeName, routeKey, children }) => {
  const { t } = useTranslation();
  // 選ばれているかはタブナビゲーター自身の state で見る (useIsFocused だと、上にスタックの画面を積んだだけで
  // false になり、戻るスライドの間にヘッダーが消える。tabBar.native.tsx の TabFadeIn と同じ)
  const selected = useNavigationState(
    (state) => state.routes[state.index]?.key === routeKey,
  );
  return (
    <TabScreenFrame title={t(TAB_TITLE_KEYS[routeName])} selected={selected}>
      {children}
    </TabScreenFrame>
  );
};

/**
 * 全てのタブ画面を、上の安全領域 + 共通ヘッダー (TabScreenFrame) で包む。
 * screenLayout なので、画面の loading / error / empty の分岐でもヘッダーが出る。
 * ネイティブのタブバー版は更に外側にフェードインと Android のタブバー分の余白を持つ
 * (外側から 安全領域 → ヘッダー → 画面 の順になる)。
 */
const screenLayout: TabScreenLayout = (props: TabScreenLayoutProps) => {
  const framed = (
    <FramedTabScreen
      routeName={props.route.name as keyof TabParamList}
      routeKey={props.route.key}
    >
      {props.children}
    </FramedTabScreen>
  );
  const outer = tabNavigatorScreenLayout as TabScreenLayout | undefined;
  return outer ? outer({ ...props, children: framed }) : framed;
};

/**
 * 大会タブ。route.params.openRecord (FB 受信ポップアップ・お知らせ画面から渡される、記録の詳細を開く要求) を
 * 大会記録一覧に渡し、処理されたらパラメータから消す (タブを開き直したときに再度開かないように)
 */
const CompetitionsTab: React.FC<
  BottomTabScreenProps<TabParamList, "Competitions">
> = ({ route, navigation }) => {
  const handleOpenRecordHandled = useCallback(() => {
    navigation.setParams({ openRecord: undefined });
  }, [navigation]);
  return (
    <CompetitionsScreen
      openRecordRequest={route.params?.openRecord}
      onOpenRecordRequestHandled={handleOpenRecordHandled}
    />
  );
};

/**
 * タブナビゲーター
 * 認証済みユーザー向けのメイン画面遷移を管理
 * ホーム・練習・大会・チーム・目標の5タブ。お知らせ・ToDo・アカウントは
 * 共通ヘッダー (TabScreenHeader) の右上のボタンから MainStack に積む
 * (iOS 標準のタブバーは 5 つまでしか並ばず、6 つ目以降は「その他」にまとめられてしまう)
 */
export const TabNavigator: React.FC = () => {
  const { t } = useTranslation();
  const screenOptions = useTabNavigatorScreenOptions();

  // チームタブのバッジ = 出欠未回答の件数 + 自分が管理者のチームの承認待ちメンバー数。
  // チーム画面の中のタブ・チーム切替シートも同じフックでチームごとの件数を出す
  const { total: teamsBadgeTotal } = useTeamBadgeCounts();
  const teamsBadge = formatBadgeCount(teamsBadgeTotal);

  return (
    <TabBarShell>
      <Tab.Navigator screenOptions={screenOptions} screenLayout={screenLayout}>
        <Tab.Screen
          name="Dashboard"
          component={DashboardScreen}
          options={tabScreenOptions({
            label: t("navigation.mobile.tabs.home"),
            testID: "tab-dashboard",
            feather: "home",
          })}
        />
        <Tab.Screen
          name="Practices"
          component={PracticesScreen}
          options={tabScreenOptions({
            label: t("navigation.mobile.tabs.practices"),
            testID: "tab-practices",
            feather: "waves",
          })}
        />
        <Tab.Screen
          name="Competitions"
          component={CompetitionsTab}
          options={tabScreenOptions({
            label: t("navigation.mobile.tabs.competitions"),
            testID: "tab-competitions",
            feather: "award",
          })}
        />
        <Tab.Screen
          name="Teams"
          component={TeamsScreen}
          options={tabScreenOptions({
            label: t("navigation.mobile.tabs.teams"),
            testID: "tab-teams",
            feather: "users",
            badge: teamsBadge,
          })}
        />
        <Tab.Screen
          name="Goals"
          component={GoalsScreen}
          options={tabScreenOptions({
            label: t("navigation.mobile.tabs.goals"),
            testID: "tab-goals",
            feather: "target",
          })}
        />
      </Tab.Navigator>
    </TabBarShell>
  );
};
