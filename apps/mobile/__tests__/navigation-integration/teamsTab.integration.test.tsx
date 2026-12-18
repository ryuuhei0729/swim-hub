/**
 * teamsTab.integration.test.tsx — チームタブへの遷移の実ナビゲーション回帰テスト
 *
 * チーム詳細はスタックに積む画面 (旧 TeamDetail) をやめ、チームタブの中に表示する。
 * 他画面からは `navigate("MainTabs", { screen: "Teams", params: { teamId, initialTab } })` で開き、
 * 大会フォームの保存後は `popTo("MainTabs", { screen: "Teams", params })` で戻る。
 * 入れ子の params がタブ画面まで届くかはナビゲーターの実装次第なので、
 * 本物の NavigationContainer / Stack / Bottom Tab を組んで確かめる (createBottomTabNavigator をモックしない)。
 * 画面のスタブとデータのモックは ./tabNavigatorHarness (共通ヘッダーの ToDo・お知らせも同じデータを読む)。
 *
 *   [TT-01] ホームから navigate(MainTabs > Teams, {teamId, initialTab}) でチームタブにフォーカスし、
 *           TeamsScreen に params が届く。stack には何も積まれない
 *   [TT-02] スタックの画面 (大会フォーム相当) から popTo(MainTabs > Teams, params) で
 *           stack が MainTabs だけに戻り、チームタブにフォーカスし、params が届く
 *   [TT-03] チームタブのバッジ = 出欠未回答の件数 + 承認待ちメンバー数。0 件なら出さない
 *   [TT-04] 承認待ちの件数は自分が管理者の承認済みチームだけ、出欠未回答・エントリー未提出・お知らせは承認済みチームだけで数える
 *           (共通ヘッダーの ToDo・お知らせの赤い点も同じ。呼び出しすべてを見る)
 */
import React from "react";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { render, act, cleanup } from "@testing-library/react";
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
  visible,
} from "./tabNavigatorHarness";
import { TabNavigator } from "@/navigation/TabNavigator";

const Stack = createNativeStackNavigator();
// テストごとに作り直す (前テストのコンテナが attach したままの ref を読まないように)
let navigationRef: NavigationContainerRefWithCurrent<ReactNavigation.RootParamList>;

type LooseNavigation = {
  navigate: (name: string, params?: unknown) => void;
  dispatch: (action: unknown) => void;
};

function FormStub() {
  return <span data-testid="screen-form" />;
}

function renderApp() {
  navigationRef = createNavigationContainerRef();
  return render(
    <NavTestProviders>
      <NavigationContainer ref={navigationRef}>
        <Stack.Navigator screenOptions={{ headerShown: false }}>
          <Stack.Screen name="MainTabs" component={TabNavigator} />
          <Stack.Screen name="CompetitionTabForm" component={FormStub} />
        </Stack.Navigator>
      </NavigationContainer>
    </NavTestProviders>,
  );
}

const nav = () => navigationRef as unknown as LooseNavigation;
const teamsScreen = () => visible("screen-teams");

const attendance = (teamId: string, eventId: string) => ({
  teamId,
  teamName: teamId,
  eventId,
  eventType: "practice",
  eventName: `練習 ${eventId}`,
  eventDate: "2026-12-20",
});

describe("チームタブへの遷移 — 実ナビゲーション状態", () => {
  beforeEach(() => resetNavHarness());
  // globals 無効のため自動 cleanup が走らない
  afterEach(() => cleanup());

  it("[TT-01] ホームから navigate でチームタブに移り、teamId / initialTab が届く。stack には積まない", async () => {
    renderApp();
    await settle();
    expect(currentTab(navigationRef)).toBe("Dashboard");

    await act(async () => {
      nav().navigate("MainTabs", {
        screen: "Teams",
        params: { teamId: "team-alpha", initialTab: "attendance" },
      });
    });
    await settle();

    expect(currentTab(navigationRef)).toBe("Teams");
    expect(stackRouteNames(navigationRef)).toEqual(["MainTabs"]);
    expect(teamsScreen()?.getAttribute("data-team-id")).toBe("team-alpha");
    expect(teamsScreen()?.getAttribute("data-initial-tab")).toBe("attendance");
  });

  it("[TT-02] スタックの画面から popTo で MainTabs に戻り、チームタブの予定タブ指定が届く", async () => {
    renderApp();
    await settle();

    await act(async () => {
      nav().navigate("CompetitionTabForm");
    });
    await settle();
    expect(stackRouteNames(navigationRef)).toEqual(["MainTabs", "CompetitionTabForm"]);

    await act(async () => {
      nav().dispatch({
        type: "POP_TO",
        payload: {
          name: "MainTabs",
          params: { screen: "Teams", params: { teamId: "team-beta", initialTab: "schedule" } },
        },
      });
    });
    await settle();

    expect(stackRouteNames(navigationRef)).toEqual(["MainTabs"]);
    expect(currentTab(navigationRef)).toBe("Teams");
    expect(teamsScreen()?.getAttribute("data-team-id")).toBe("team-beta");
    expect(teamsScreen()?.getAttribute("data-initial-tab")).toBe("schedule");
  });

  it("[TT-03] バッジは出欠未回答 + 承認待ちの合計。0 件なら出さない", async () => {
    navHarness.unanswered = [attendance("team-x", "p1"), attendance("team-x", "p2")];
    navHarness.pendingCount = 1;
    navHarness.teams = [
      { id: "m-x", team_id: "team-x", role: "admin", status: "approved", is_active: true, teams: { id: "team-x", name: "X" } },
    ];
    const { unmount } = renderApp();
    await settle();
    const teamsTab = document.querySelector('[data-testid="tab-teams"]');
    expect(teamsTab?.textContent).toContain("3");
    unmount();

    resetNavHarness();
    renderApp();
    await settle();
    const emptyTab = document.querySelector('[data-testid="tab-teams"]');
    expect(emptyTab?.textContent).toBe(ja.navigation.mobile.tabs.teams);
  });

  it("[TT-04] 承認待ちは管理者の承認済みチームだけ、出欠・エントリー・お知らせは承認済みチームだけを対象にする", async () => {
    const membership = (teamId: string, role: string, status: string, isActive: boolean | null) => ({
      id: `m-${teamId}`,
      team_id: teamId,
      role,
      status,
      is_active: isActive,
      teams: { id: teamId, name: teamId },
    });
    navHarness.teams = [
      membership("team-admin", "admin", "approved", true),
      membership("team-member", "member", "approved", true),
      membership("team-pending", "admin", "pending", null),
      membership("team-left", "admin", "approved", false),
    ];
    renderApp();
    await settle();

    const approved = ["team-admin", "team-member"];
    expect(navHarness.calls.pendingTeamIds.at(-1)).toEqual(["team-admin"]);
    expect(navHarness.calls.unansweredTeams.length).toBeGreaterThan(0);
    for (const teams of navHarness.calls.unansweredTeams) {
      expect(teams.map((t) => t.team_id)).toEqual(approved);
    }
    // 共通ヘッダーの ToDo (エントリー未提出) とお知らせの赤い点 (チームのお知らせ) も承認済みチームだけ
    expect(navHarness.calls.unsubmittedTeams.length, "ToDo がエントリー未提出を読んでいない").toBeGreaterThan(0);
    for (const teams of navHarness.calls.unsubmittedTeams) {
      expect(teams.map((t) => t.team_id)).toEqual(approved);
    }
    expect(navHarness.calls.announcementTeamIds.length, "お知らせの点がチームのお知らせを読んでいない").toBeGreaterThan(0);
    for (const ids of navHarness.calls.announcementTeamIds) {
      expect([...ids]).toEqual(approved);
    }
  });
});
