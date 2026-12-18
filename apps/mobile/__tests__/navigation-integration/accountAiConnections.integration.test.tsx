/**
 * accountAiConnections.integration.test.tsx — アカウント > 「AI と連携」の実ナビゲーション (MCP PR3c)
 *
 * 仕様: docs/specs/mcp-server.md 15.8 の「PR3c (mobile)」: アカウント設定に「AI と連携」の行と画面
 *
 * 本物の NavigationContainer と、本物の MainStack (createNativeStackNavigator をモックしない) を組む。
 * 画面コンポーネントだけを識別できるスタブに差し替える。MainTabs (TabNavigator) のスタブは、
 * アカウント画面 (ヘッダー右上から開く Account) の「AI と連携」の行と同じ呼び方 (navigation.navigate("AccountAiConnections")) をするボタンだけを持つ
 * (行がこの名前で navigate することは screens/__tests__/MyPageScreen.accountMenu.test.tsx が確かめる)。
 *
 * 判定対象:
 *   [AI-NAV-01] 行と同じ呼び方で AccountAiConnections に進み、AiConnectionsScreen が描画され、ヘッダーの見出しが「AI と連携」
 *   [AI-NAV-02] 戻るとスタックは MainTabs だけに戻る
 * 「押した/呼ばれた」ではなく実ナビゲーション状態 (routes) と描画で見る。
 */
import React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, fireEvent, act, cleanup } from "@testing-library/react";
import { NavigationContainer, createNavigationContainerRef, useNavigation } from "@react-navigation/native";
import type { NavigationContainerRefWithCurrent } from "@react-navigation/native";
import ja from "@apps/shared/messages/ja.json";

vi.mock("react-i18next", async () => {
  const messages = (await import("@apps/shared/messages/ja.json")).default as unknown as Record<string, unknown>;
  const t = (key: string) => {
    const value = key.split(".").reduce<unknown>((node, k) => (node && typeof node === "object" ? (node as Record<string, unknown>)[k] : undefined), messages);
    return typeof value === "string" ? value : key;
  };
  return { useTranslation: () => ({ t, i18n: { language: "ja", changeLanguage: vi.fn() } }) };
});

vi.mock("@/navigation/TabNavigator", () => ({
  TabNavigator: () => {
    const navigation = useNavigation<{ navigate: (name: string) => void }>();
    return (
      <button type="button" data-testid="open-ai-connections" onClick={() => navigation.navigate("AccountAiConnections")}>
        open
      </button>
    );
  },
}));
vi.mock("@/screens/AiConnectionsScreen", () => ({ AiConnectionsScreen: () => <span data-testid="screen-ai-connections" /> }));
vi.mock("@/screens/AccountPlanScreen", () => ({ AccountPlanScreen: () => <span data-testid="screen-account-plan" /> }));
vi.mock("@/screens/AccountCalendarScreen", () => ({ AccountCalendarScreen: () => <span data-testid="screen-account-calendar" /> }));
vi.mock("@/screens/AccountSecurityScreen", () => ({ AccountSecurityScreen: () => <span data-testid="screen-account-security" /> }));
// 以下は MainStack が import するその他の画面 (このテストの対象外)。実物は AuthProvider などを読み込んで落ちる
vi.mock("@/screens/PracticeFormScreen", () => ({ PracticeFormScreen: () => null }));
vi.mock("@/screens/PracticeLogFormScreen", () => ({ PracticeLogFormScreen: () => null }));
vi.mock("@/screens/PracticeTabFormScreen", () => ({ PracticeTabFormScreen: () => null }));
vi.mock("@/screens/PracticeTimeFormScreen", () => ({ PracticeTimeFormScreen: () => null }));
vi.mock("@/screens/RecordFormScreen", () => ({ RecordFormScreen: () => null }));
vi.mock("@/screens/CompetitionBasicFormScreen", () => ({ CompetitionBasicFormScreen: () => null }));
vi.mock("@/screens/CompetitionTabFormScreen", () => ({ CompetitionTabFormScreen: () => null }));
vi.mock("@/screens/TimerResultCompetitionSelectScreen", () => ({ TimerResultCompetitionSelectScreen: () => null }));
vi.mock("@/screens/EntryLogFormScreen", () => ({ EntryLogFormScreen: () => null }));
vi.mock("@/screens/TeamRecordStyleListScreen", () => ({ TeamRecordStyleListScreen: () => null }));
vi.mock("@/screens/TeamRecordStyleDetailScreen", () => ({ TeamRecordStyleDetailScreen: () => null }));
vi.mock("@/screens/TeamPracticeLogBulkFormScreen", () => ({ TeamPracticeLogBulkFormScreen: () => null }));
vi.mock("@/screens/ScannerHandoffScreen", () => ({ ScannerHandoffScreen: () => null }));
vi.mock("@/screens/TeamEntryBulkFormScreen", () => ({ TeamEntryBulkFormScreen: () => null }));
vi.mock("@/screens/TeamBulkRegisterScreen", () => ({ TeamBulkRegisterScreen: () => null }));
vi.mock("@/screens/TeamSettingsScreen", () => ({ TeamSettingsScreen: () => null }));
vi.mock("@/screens/TeamAnnouncementsScreen", () => ({ TeamAnnouncementsScreen: () => null }));
vi.mock("@/screens/TeamRankingsScreen", () => ({ TeamRankingsScreen: () => null }));
vi.mock("@/screens/TeamMemberGoalsScreen", () => ({ TeamMemberGoalsScreen: () => null }));
vi.mock("@/screens/TeamMemberGoalDetailScreen", () => ({ TeamMemberGoalDetailScreen: () => null }));
vi.mock("@/screens/PracticeLogTemplatesScreen", () => ({ PracticeLogTemplatesScreen: () => null }));
vi.mock("@/screens/PaywallScreen", () => ({ PaywallScreen: () => null }));
vi.mock("@/screens/GoalDetailScreen", () => ({ GoalDetailScreen: () => null }));
vi.mock("@/screens/GoalFormScreen", () => ({ GoalFormScreen: () => null }));
vi.mock("@/screens/MilestoneFormScreen", () => ({ MilestoneFormScreen: () => null }));
// 共通ヘッダーの3ボタンから開く画面 (2026-12-18 Sprint Contract v1)。アカウント (Account) は MyPageScreen
vi.mock("@/screens/NotificationsScreen", () => ({ NotificationsScreen: () => null }));
vi.mock("@/screens/TodoScreen", () => ({ TodoScreen: () => null }));
vi.mock("@/screens/MyPageScreen", () => ({ MyPageScreen: () => null }));

import { MainStack } from "@/navigation/MainStack";

let navigationRef: NavigationContainerRefWithCurrent<ReactNavigation.RootParamList>;

function renderApp() {
  navigationRef = createNavigationContainerRef();
  return render(
    <NavigationContainer ref={navigationRef}>
      <MainStack />
    </NavigationContainer>,
  );
}

function routeNames(): string[] {
  return (navigationRef.getRootState()?.routes ?? []).map((r) => r.name);
}

async function settle() {
  await act(async () => {
    await new Promise((r) => requestAnimationFrame(() => r(null)));
    await new Promise((r) => setTimeout(r, 150));
  });
}

const q = (testId: string) => document.querySelector(`[data-testid="${testId}"]`);

describe("アカウント > AI と連携 — 実ナビゲーション", () => {
  afterEach(() => cleanup());

  it("[AI-NAV-01] 行と同じ呼び方で AccountAiConnections に進み、AiConnectionsScreen が描画され、見出しが「AI と連携」", async () => {
    renderApp();
    await settle();
    expect(routeNames()).toEqual(["MainTabs"]);
    expect(q("screen-ai-connections")).toBeNull();

    await act(async () => {
      fireEvent.click(q("open-ai-connections")!);
    });
    await settle();

    expect(routeNames()).toEqual(["MainTabs", "AccountAiConnections"]);
    expect(q("screen-ai-connections")).not.toBeNull();
    expect(document.body.textContent).toContain(ja.account.mobile.rows.ai);
  });

  it("[AI-NAV-02] 戻るとスタックは MainTabs だけに戻る", async () => {
    renderApp();
    await settle();
    await act(async () => {
      fireEvent.click(q("open-ai-connections")!);
    });
    await settle();
    expect(routeNames()).toEqual(["MainTabs", "AccountAiConnections"]);

    await act(async () => {
      navigationRef.goBack();
    });
    await settle();
    expect(routeNames()).toEqual(["MainTabs"]);
  });
});
