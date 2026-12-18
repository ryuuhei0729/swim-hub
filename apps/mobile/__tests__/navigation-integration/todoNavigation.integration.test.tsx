/**
 * todoNavigation.integration.test.tsx — ヘッダーの ToDo から開く画面 (本物の TodoScreen) の行を押したときの実ナビゲーション
 *
 * Sprint Contract v1 の PM 決定 1:
 *   出欠の行は Teams タブへ navigate("MainTabs", …) (ToDo は閉じる)。
 *   エントリー・記録の行は今のホームと同じく CompetitionTabForm を積む (戻ると ToDo に戻る)。
 * 本物の TabNavigator (共通ヘッダー) と本物の TodoScreen を組み、データは ./tabNavigatorHarness のモックから返す。
 * 押した結果は「呼ばれたか」ではなく、実ナビゲーション状態 (stack の routes とタブ) で見る。
 *
 *   [TD-NAV-01] 出欠の行 → stack は MainTabs だけ (ToDo は閉じる)、チームタブに teamId / initialTab:"attendance" / asMember:true が届く
 *   [TD-NAV-02] エントリーの行 → MainTabs / Todo / CompetitionTabForm (initialTab:"entry")。戻ると ToDo
 *   [TD-NAV-03] 記録の行 → MainTabs / Todo / CompetitionTabForm (initialTab:"record")。戻ると ToDo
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
  visible,
} from "./tabNavigatorHarness";
import { TabNavigator } from "@/navigation/TabNavigator";
import { TodoScreen } from "@/screens/TodoScreen";

const Stack = createNativeStackNavigator();
let navigationRef: NavigationContainerRefWithCurrent<ReactNavigation.RootParamList>;

const CompetitionTabFormStub = () => <span data-testid="screen-competition-tab-form" />;
const Stub = () => null;

function renderApp() {
  navigationRef = createNavigationContainerRef();
  return render(
    <NavTestProviders>
      <NavigationContainer ref={navigationRef}>
        <Stack.Navigator screenOptions={{ headerShown: false }}>
          <Stack.Screen name="MainTabs" component={TabNavigator} />
          <Stack.Screen name="Notifications" component={Stub} />
          <Stack.Screen name="Todo" component={TodoScreen} />
          <Stack.Screen name="Account" component={Stub} />
          <Stack.Screen name="CompetitionTabForm" component={CompetitionTabFormStub} />
        </Stack.Navigator>
      </NavigationContainer>
    </NavTestProviders>,
  );
}

/** 文字を含む一番内側の要素を押す (行全体が押せる前提。押せる祖先まで click がバブルする) */
async function pressText(text: string) {
  const candidates = Array.from(document.querySelectorAll<HTMLElement>("body *")).filter(
    (el) => el.textContent?.includes(text) && !Array.from(el.children).some((c) => c.textContent?.includes(text)),
  );
  expect(candidates.length, `「${text}」が見つからない`).toBeGreaterThan(0);
  await act(async () => {
    fireEvent.click(candidates[candidates.length - 1]!);
  });
  await settle();
}

function routeParams(name: string): Record<string, unknown> | undefined {
  const route = (navigationRef.getRootState()?.routes ?? []).find((r) => r.name === name);
  return route?.params as Record<string, unknown> | undefined;
}

async function openTodo() {
  renderApp();
  await settle();
  const button = visible("header-todo");
  expect(button, "header-todo").not.toBeNull();
  await act(async () => {
    fireEvent.click(button!);
  });
  await settle();
  expect(stackRouteNames(navigationRef)).toEqual(["MainTabs", "Todo"]);
}

describe("ToDo の行からの遷移 — 実ナビゲーション", () => {
  beforeEach(() => {
    resetNavHarness();
    navHarness.teams = [
      {
        id: "m1", team_id: "team-alpha", user_id: "u1", role: "member", status: "approved", is_active: true,
        teams: { id: "team-alpha", name: "スイムクラブ海峰" },
      },
    ];
    navHarness.unanswered = [
      { teamId: "team-alpha", teamName: "スイムクラブ海峰", eventId: "p1", eventType: "practice", eventName: "合同練習", eventDate: "2026-12-20" },
    ];
    navHarness.unsubmitted = [
      { teamId: "team-alpha", teamName: "スイムクラブ海峰", competitionId: "comp-9", competitionName: "春季選手権", competitionDate: "2027-03-20" },
    ];
    navHarness.unrecorded = [{ competitionId: "comp-2", competitionName: "秋季記録会", competitionDate: "2026-11-23" }];
  });
  afterEach(() => cleanup());

  it("[TD-NAV-01] 出欠の行を押すと ToDo が閉じ、チームタブの出欠を利用者ビューで開く", async () => {
    await openTodo();
    await pressText("合同練習");

    expect(stackRouteNames(navigationRef)).toEqual(["MainTabs"]);
    expect(currentTab(navigationRef)).toBe("Teams");
    const teams = visible("screen-teams");
    expect(teams?.getAttribute("data-team-id")).toBe("team-alpha");
    expect(teams?.getAttribute("data-initial-tab")).toBe("attendance");
    expect(teams?.getAttribute("data-as-member")).toBe("true");
  });

  it("[TD-NAV-02] エントリーの行は CompetitionTabForm (エントリータブ) を積み、戻ると ToDo に戻る", async () => {
    await openTodo();
    await pressText("春季選手権");

    expect(stackRouteNames(navigationRef)).toEqual(["MainTabs", "Todo", "CompetitionTabForm"]);
    expect(routeParams("CompetitionTabForm")).toEqual({
      competitionId: "comp-9",
      date: "2027-03-20",
      initialTab: "entry",
    });

    await act(async () => {
      navigationRef.goBack();
    });
    await settle();
    expect(stackRouteNames(navigationRef)).toEqual(["MainTabs", "Todo"]);
  });

  it("[TD-NAV-03] 記録の行は CompetitionTabForm (記録タブ) を積み、戻ると ToDo に戻る", async () => {
    await openTodo();
    await pressText("秋季記録会");

    expect(stackRouteNames(navigationRef)).toEqual(["MainTabs", "Todo", "CompetitionTabForm"]);
    expect(routeParams("CompetitionTabForm")).toEqual({
      competitionId: "comp-2",
      date: "2026-11-23",
      initialTab: "record",
    });

    await act(async () => {
      navigationRef.goBack();
    });
    await settle();
    expect(stackRouteNames(navigationRef)).toEqual(["MainTabs", "Todo"]);
  });
});
