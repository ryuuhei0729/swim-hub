/**
 * goalsTab.integration.test.tsx — 目標タブの実ナビゲーション回帰テスト (U1 / D3 / D9)
 *
 * 本物の NavigationContainer / Stack / Bottom Tab を組む (createBottomTabNavigator をモックしない)。
 * 画面コンポーネントとデータは ./tabNavigatorHarness のスタブ・モックを使う。
 *
 * 2026-12-18 (Sprint Contract v1: 共通ヘッダー + 5タブ) で、タブは ホーム・練習・大会・チーム・目標 になった。
 * 記録 (Records) とアカウント (MyPage) のタブは無くなり、アカウントはヘッダーの右上から開く。
 * 5タブの並び・ラベル・アイコンそのものは headerTabs.integration.test.tsx が見る。ここは目標タブとの行き来を見る。
 *
 * 判定対象:
 *   [GT-01] 目標タブはタブの最後 (5つ目)
 *   [GT-02] Goals タブのルート画面が GoalsScreen (スタブの testid が描画される)
 *   [GT-03] tab-goals を押すと Goals にフォーカスし、他タブ (大会) へ移ってまた戻れる
 *   [GT-04] Dashboard の「目標管理を見る」と同じ navigate("MainTabs", {screen:"Goals"}) で Goals タブにフォーカス
 *   [GT-05] Teams タブを押すとタブが切り替わるだけで、stack には何も積まれない
 *   [GT-06] 目標タブのラベルは ja の「目標」(i18n の navigation.mobile.tabs.goals)
 *   [GT-07] 目標タブのアイコンは Feather "target"
 * 「押した/呼ばれた」ではなく実ナビゲーション状態 (routeNames[index]) で見る。
 */
import React from "react";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { render, fireEvent, act, cleanup } from "@testing-library/react";
import { NavigationContainer, createNavigationContainerRef } from "@react-navigation/native";
import type { NavigationContainerRefWithCurrent } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import ja from "@apps/shared/messages/ja.json";
import {
  NavTestProviders,
  currentTab,
  navHarness,
  resetNavHarness,
  settle,
  stackRouteNames,
  tabState,
  visible,
} from "./tabNavigatorHarness";
import { TabNavigator } from "@/navigation/TabNavigator";

const Stack = createNativeStackNavigator();
let navigationRef: NavigationContainerRefWithCurrent<ReactNavigation.RootParamList>;

function renderApp() {
  navigationRef = createNavigationContainerRef();
  return render(
    <NavTestProviders>
      <NavigationContainer ref={navigationRef}>
        <Stack.Navigator screenOptions={{ headerShown: false }}>
          <Stack.Screen name="MainTabs" component={TabNavigator} />
        </Stack.Navigator>
      </NavigationContainer>
    </NavTestProviders>,
  );
}

async function press(testId: string) {
  const btn = document.querySelector(`[data-testid="${testId}"]`);
  expect(btn, `${testId} のタブボタンが見つからない`).not.toBeNull();
  await act(async () => {
    fireEvent.click(btn!);
  });
}

describe("目標タブ — 実ナビゲーション", () => {
  beforeEach(() => resetNavHarness());
  afterEach(() => cleanup());

  it("[GT-01] 目標タブは5つ目 (最後)", async () => {
    renderApp();
    await settle();
    const names = tabState(navigationRef)?.routeNames ?? [];
    expect(names).toHaveLength(5);
    expect(names[4]).toBe("Goals");
  });

  it("[GT-03][GT-02] tab-goals を押すと Goals にフォーカスし、GoalsScreen が描画され、他タブへ移って戻れる", async () => {
    renderApp();
    await settle();
    expect(currentTab(navigationRef)).toBe("Dashboard");
    expect(document.querySelector('[data-testid="screen-goals"]')).toBeNull();

    await press("tab-goals");
    await settle();
    expect(currentTab(navigationRef)).toBe("Goals");
    expect(visible("screen-goals")).not.toBeNull();

    await press("tab-competitions");
    await settle();
    expect(currentTab(navigationRef)).toBe("Competitions");
    await press("tab-goals");
    await settle();
    expect(currentTab(navigationRef)).toBe("Goals");
  });

  it("[GT-04] navigate('MainTabs', {screen:'Goals'}) (Dashboard の『目標管理を見る』と同じ呼び形) で Goals タブにフォーカスが移る", async () => {
    renderApp();
    await settle();
    expect(currentTab(navigationRef)).toBe("Dashboard");
    await act(async () => {
      (navigationRef as unknown as { navigate: (n: string, p: unknown) => void }).navigate("MainTabs", { screen: "Goals" });
    });
    await settle();
    expect(currentTab(navigationRef)).toBe("Goals");
  });

  it("[GT-05] Teams (所属1件) の tabPress はタブを切り替えるだけで、stack に画面を積まない", async () => {
    navHarness.teams = [
      {
        id: "m1", team_id: "team-alpha", user_id: "u1", role: "admin", status: "approved", is_active: true,
        joined_at: "2025-01-01", left_at: null, created_at: "2025-01-01T00:00:00Z", updated_at: "2025-01-01T00:00:00Z",
        users: { id: "u1", name: "t" }, teams: { id: "team-alpha", name: "A", description: null, invite_code: null },
      },
    ];
    renderApp();
    await settle();
    await press("tab-teams");
    await settle();
    expect(stackRouteNames(navigationRef)).toEqual(["MainTabs"]);
    expect(currentTab(navigationRef)).toBe("Teams");
  });

  it("[GT-06] 目標タブのラベルは navigation.mobile.tabs.goals の ja 値", async () => {
    renderApp();
    await settle();
    expect(document.querySelector('[data-testid="tab-goals"]')?.textContent).toContain(ja.navigation.mobile.tabs.goals);
  });

  it("[GT-07] 目標タブのアイコンは Feather 'target'", async () => {
    renderApp();
    await settle();
    expect(document.querySelector('[data-testid="tab-goals"] [data-testid="icon-target"]')).not.toBeNull();
  });
});
