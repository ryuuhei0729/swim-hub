/**
 * headerTabs.integration.test.tsx — 5タブ (ホーム・練習・大会・チーム・目標) と共通ヘッダーの3連ボタンの実ナビゲーション
 *
 * Sprint Contract v1 (mobile 共通ヘッダー + 5タブ, 2026-12-18) の自動テスト項目のうち、実ナビゲーションで見るもの。
 * 本物の NavigationContainer / native-stack / 本物の TabNavigator (共通ヘッダーは TabNavigator の screenLayout で包む) を組み、
 * タブの画面と push 先の画面だけをスタブにする (タブの画面のスタブとデータは ./tabNavigatorHarness)。
 * スタックはテスト内で組み、MainStack と同じルート名 (Notifications / Todo / Account / CompetitionTabForm) を登録する。
 * MainStack にこの3画面が登録されていることは navigation/__tests__/MainStack.routes.test.tsx が見る。
 *
 * 前提 (★ = QA が決めた形。実装と食い違うときは QA に相談):
 *   - タブボタン testID: tab-dashboard / tab-practices / tab-competitions / tab-teams / tab-goals
 *   - ヘッダーの3ボタン testID: header-notifications / header-todo / header-account
 *   - ★ ToDo の件数バッジは header-todo の中に formatBadgeCount の文字列で出す。0 件なら数字を出さない
 *   - 大会タブは route.params.openRecord を CompetitionsScreen の openRecordRequest に渡し、
 *     onOpenRecordRequestHandled で params から openRecord を消す (RecordsHubScreen から移す既存の props)
 *
 *   [HT-01] タブの routeNames が厳密に Dashboard / Practices / Competitions / Teams / Goals (Records・MyPage は無い)
 *   [HT-02] タブのラベルが ホーム・練習・大会・チーム・目標 (ja)。アイコンは ホーム=home、大会=award、チーム=users、目標=target、練習も何か1つ
 *   [HT-03] 5タブすべてで、表示中の画面に共通ヘッダー (画面名 + 3ボタン) が出る
 *   [HT-04] 3ボタンを押すと stack に Notifications / Todo / Account が積まれ、戻ると押したときのタブにフォーカスが戻る
 *   [HT-05] 同じボタンを続けて2回押しても、同じ画面を二重に積まない
 *   [HT-06] navigate(MainTabs > Competitions, { openRecord }) で大会タブに移り、CompetitionsScreen に要求が届く。
 *           処理済みを知らせると params から openRecord が消える
 *   [HT-07] ToDo バッジ = ToDo の行数 (出欠はイベント単位)。0 件なら出さない
 */
import React from "react";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { render, fireEvent, act, cleanup } from "@testing-library/react";
import { NavigationContainer, createNavigationContainerRef } from "@react-navigation/native";
import type { NavigationContainerRefWithCurrent } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import {
  NavTestProviders,
  currentTab,
  navHarness,
  resetNavHarness,
  settle,
  stackRouteNames,
  tabRouteParams,
  tabState,
  visible,
  visibleAll,
} from "./tabNavigatorHarness";
import { TabNavigator } from "@/navigation/TabNavigator";
import { MyPageScreen } from "@/screens/MyPageScreen";

const Stack = createNativeStackNavigator();
let navigationRef: NavigationContainerRefWithCurrent<ReactNavigation.RootParamList>;

const NotificationsStub = () => <span data-testid="screen-notifications" />;
const TodoStub = () => <span data-testid="screen-todo" />;
const CompetitionTabFormStub = () => <span data-testid="screen-competition-tab-form" />;

function renderApp() {
  navigationRef = createNavigationContainerRef();
  return render(
    <NavTestProviders>
      <NavigationContainer ref={navigationRef}>
        <Stack.Navigator screenOptions={{ headerShown: false }}>
          <Stack.Screen name="MainTabs" component={TabNavigator} />
          <Stack.Screen name="Notifications" component={NotificationsStub} />
          <Stack.Screen name="Todo" component={TodoStub} />
          <Stack.Screen name="Account" component={MyPageScreen} />
          <Stack.Screen name="CompetitionTabForm" component={CompetitionTabFormStub} />
        </Stack.Navigator>
      </NavigationContainer>
    </NavTestProviders>,
  );
}

const TABS = [
  { route: "Dashboard", testID: "tab-dashboard", label: "ホーム", screen: "screen-dashboard" },
  { route: "Practices", testID: "tab-practices", label: "練習", screen: "screen-practices" },
  { route: "Competitions", testID: "tab-competitions", label: "大会", screen: "screen-competitions" },
  { route: "Teams", testID: "tab-teams", label: "チーム", screen: "screen-teams" },
  { route: "Goals", testID: "tab-goals", label: "目標", screen: "screen-goals" },
] as const;

async function press(testId: string) {
  const el = visible(testId);
  expect(el, `${testId} が表示されていない`).not.toBeNull();
  await act(async () => {
    fireEvent.click(el!);
  });
  await settle();
}

/** 表示中の要素のうち、自分の文字がちょうど text のもの (子孫に同じ文字を持つ親は数えない) */
function visibleExactText(text: string): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>("body *")).filter((el) => {
    if (el.textContent?.trim() !== text) return false;
    if (Array.from(el.children).some((c) => c.textContent?.trim() === text)) return false;
    for (let node: HTMLElement | null = el; node; node = node.parentElement) {
      if (node.style?.display === "none") return false;
    }
    return true;
  });
}

describe("5タブと共通ヘッダー — 実ナビゲーション", () => {
  beforeEach(() => resetNavHarness());
  afterEach(() => cleanup());

  it("[HT-01] タブの routeNames が厳密に Dashboard / Practices / Competitions / Teams / Goals", async () => {
    renderApp();
    await settle();
    expect(tabState(navigationRef)?.routeNames).toEqual(["Dashboard", "Practices", "Competitions", "Teams", "Goals"]);
    expect(currentTab(navigationRef)).toBe("Dashboard");
  });

  it("[HT-01] tab-records / tab-mypage のボタンは無い", async () => {
    renderApp();
    await settle();
    expect(document.querySelector('[data-testid="tab-records"]')).toBeNull();
    expect(document.querySelector('[data-testid="tab-mypage"]')).toBeNull();
  });

  it("[HT-02] タブのラベルは ja の ホーム・練習・大会・チーム・目標、アイコンが各タブに1つずつある", async () => {
    renderApp();
    await settle();
    for (const tab of TABS) {
      const button = document.querySelector(`[data-testid="${tab.testID}"]`);
      expect(button, tab.testID).not.toBeNull();
      expect(button!.textContent, tab.testID).toContain(tab.label);
      expect(button!.querySelector('[data-testid^="icon-"]'), `${tab.testID} のアイコン`).not.toBeNull();
    }
    const iconOf = (testID: string) =>
      document.querySelector(`[data-testid="${testID}"] [data-testid^="icon-"]`)?.getAttribute("data-testid");
    expect(iconOf("tab-dashboard")).toBe("icon-home");
    expect(iconOf("tab-competitions")).toBe("icon-award");
    expect(iconOf("tab-teams")).toBe("icon-users");
    expect(iconOf("tab-goals")).toBe("icon-target");
  });

  it.each(TABS)("[HT-03] $route タブに移ると、表示中の画面に共通ヘッダー (「$label」と3ボタン) が出る", async (tab) => {
    renderApp();
    await settle();
    if (tab.route !== "Dashboard") await press(tab.testID);
    expect(currentTab(navigationRef)).toBe(tab.route);
    expect(visible(tab.screen), tab.screen).not.toBeNull();

    for (const id of ["header-notifications", "header-todo", "header-account"]) {
      expect(visibleAll(id), `${tab.route}: ${id}`).toHaveLength(1);
    }
    // タブバーのラベルとヘッダーの画面名の2か所に出る
    expect(visibleExactText(tab.label).length, `${tab.route}: 画面名`).toBeGreaterThanOrEqual(2);
  });

  it.each([
    { button: "header-notifications", route: "Notifications", screen: "screen-notifications", from: TABS[0] },
    { button: "header-todo", route: "Todo", screen: "screen-todo", from: TABS[4] },
    { button: "header-account", route: "Account", screen: "screen-account", from: TABS[2] },
  ])(
    "[HT-04] $from.route タブで $button を押すと $route が積まれ、戻ると $from.route タブに戻る",
    async ({ button, route, screen, from }) => {
      renderApp();
      await settle();
      if (from.route !== "Dashboard") await press(from.testID);
      expect(currentTab(navigationRef)).toBe(from.route);

      await press(button);
      expect(stackRouteNames(navigationRef)).toEqual(["MainTabs", route]);
      expect(document.querySelector(`[data-testid="${screen}"]`)).not.toBeNull();

      await act(async () => {
        navigationRef.goBack();
      });
      await settle();
      expect(stackRouteNames(navigationRef)).toEqual(["MainTabs"]);
      expect(currentTab(navigationRef)).toBe(from.route);
      expect(visible(from.screen)).not.toBeNull();
    },
  );

  it.each(["header-notifications", "header-todo", "header-account"])(
    "[HT-05] %s を続けて2回押しても、同じ画面は1つしか積まれない",
    async (button) => {
      renderApp();
      await settle();
      const el = visible(button);
      expect(el).not.toBeNull();
      await act(async () => {
        fireEvent.click(el!);
        fireEvent.click(el!);
      });
      await settle();
      expect(stackRouteNames(navigationRef)).toHaveLength(2);
    },
  );

  it("[HT-06] navigate(MainTabs > Competitions, { openRecord }) で大会タブに移り、処理済みで params から openRecord が消える", async () => {
    renderApp();
    await settle();
    const openRecord = {
      recordId: "rec-1",
      competitionId: "comp-1",
      competitionTitle: "秋季大会",
      competitionDate: "2026-11-20",
      requestKey: "k1",
    };
    await act(async () => {
      (navigationRef as unknown as { navigate: (n: string, p: unknown) => void }).navigate("MainTabs", {
        screen: "Competitions",
        params: { openRecord },
      });
    });
    await settle();

    expect(currentTab(navigationRef)).toBe("Competitions");
    expect(stackRouteNames(navigationRef)).toEqual(["MainTabs"]);
    expect(visible("screen-competitions")?.getAttribute("data-open-record")).toBe("rec-1");

    await press("competitions-open-record-handled");
    expect(tabRouteParams(navigationRef, "Competitions")?.openRecord).toBeUndefined();
    expect(visible("screen-competitions")?.getAttribute("data-open-record")).toBe("");
  });

  it("[HT-07] ToDo バッジは ToDo の行数 (出欠はイベント単位で数える)", async () => {
    navHarness.teams = [
      {
        id: "m1", team_id: "team-alpha", user_id: "u1", role: "member", status: "approved", is_active: true,
        teams: { id: "team-alpha", name: "スイムクラブ海峰" },
      },
    ];
    // 同じチームの出欠未回答が2イベント → 2行
    navHarness.unanswered = [
      { teamId: "team-alpha", teamName: "スイムクラブ海峰", eventId: "p1", eventType: "practice", eventName: "合同練習", eventDate: "2026-12-20" },
      { teamId: "team-alpha", teamName: "スイムクラブ海峰", eventId: "c1", eventType: "competition", eventName: "冬季記録会", eventDate: "2026-12-27" },
    ];
    navHarness.unsubmitted = [
      { teamId: "team-alpha", teamName: "スイムクラブ海峰", competitionId: "comp-9", competitionName: "春季選手権", competitionDate: "2027-03-20" },
    ];
    navHarness.unrecorded = [{ competitionId: "comp-2", competitionName: "秋季記録会", competitionDate: "2026-11-23" }];
    renderApp();
    await settle();
    const todo = visible("header-todo");
    expect(todo, "header-todo").not.toBeNull();
    expect(todo!.textContent).toContain("4");
  });

  it("[HT-07] ToDo が0件ならバッジの数字を出さない", async () => {
    renderApp();
    await settle();
    const todo = visible("header-todo");
    expect(todo, "header-todo").not.toBeNull();
    expect(todo!.textContent ?? "").not.toMatch(/\d/);
  });
});
