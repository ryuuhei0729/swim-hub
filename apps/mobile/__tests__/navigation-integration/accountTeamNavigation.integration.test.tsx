/**
 * accountTeamNavigation.integration.test.tsx — アカウント画面からチームタブへ移る経路の実ナビゲーション
 *
 * 2026-12-18 (Sprint Contract v1) でアカウントはタブではなく、共通ヘッダーから push で開く Account 画面になった。
 * Account の上から navigate("MainTabs", …) すると、React Navigation v7 の navigate は戻らずに MainTabs をもう1つ積み、
 * stack が ["MainTabs", "Account", "MainTabs"] になる (reviewer の High)。popTo("MainTabs", …) で底の MainTabs に戻ること。
 *
 * Account のスタブ (tabNavigatorHarness の screen-account) だとこの経路を通らないので、Account のルートには
 * 本物の ProfileDisplay (所属チームのバッジと、その handleTeamPress を持つ部品) を描く画面を置く。
 * MyPageScreen 本体の「チームを作成・参加した後」(handleTeamAdded) は screens/__tests__/MyPageScreen.accountMenu.test.tsx が見る。
 *
 *   [AT-NAV-01] header-account → Account → 所属チームのバッジ → stack は MainTabs だけ・チームタブ・押したチームの teamId
 *   [AT-NAV-02] 別のタブ (目標) から開いても同じ (戻った先はチームタブ)
 *
 * 修正前 (navigate) だと stack が ["MainTabs", "Account", "MainTabs"] になり、どちらも赤になる。
 */
import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, fireEvent, act, cleanup } from "@testing-library/react";
import { NavigationContainer, createNavigationContainerRef } from "@react-navigation/native";
import type { NavigationContainerRefWithCurrent } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import type { TeamMembershipWithUser, UserProfile } from "@swim-hub/shared/types";
import {
  NavTestProviders,
  currentTab,
  navHarness,
  resetNavHarness,
  settle,
  stackRouteNames,
  visible,
} from "./tabNavigatorHarness";

// ProfileDisplay のアバター (画像なしのときは描かない) 用。このテストの経路とは関係しない
vi.mock("expo-image", () => ({ Image: () => null }));
vi.mock("@/hooks/useSignedImageUrl", () => ({ useSignedImageUrl: () => ({ url: null }) }));

import { TabNavigator } from "@/navigation/TabNavigator";
import { ProfileDisplay } from "@/components/profile/ProfileDisplay";

const membership = (teamId: string, name: string) =>
  ({
    id: `m-${teamId}`,
    team_id: teamId,
    user_id: "u1",
    role: "user",
    status: "approved",
    is_active: true,
    teams: { id: teamId, name },
  }) as unknown as TeamMembershipWithUser;

const TEAMS = [membership("team-alpha", "スイムクラブ海峰"), membership("team-beta", "Guma")];

const PROFILE = {
  id: "u1",
  name: "QA選手",
  gender: 0,
  birthday: null,
  profile_image_path: null,
  bio: null,
} as unknown as UserProfile;

/** Account のルートに、本物の ProfileDisplay (所属チームのバッジ) を描く */
function AccountWithRealProfile() {
  return (
    <span data-testid="screen-account-real">
      <ProfileDisplay profile={PROFILE} teams={TEAMS} />
    </span>
  );
}

const Stack = createNativeStackNavigator();
let navigationRef: NavigationContainerRefWithCurrent<ReactNavigation.RootParamList>;

function renderApp() {
  navigationRef = createNavigationContainerRef();
  return render(
    <NavTestProviders>
      <NavigationContainer ref={navigationRef}>
        <Stack.Navigator screenOptions={{ headerShown: false }}>
          <Stack.Screen name="MainTabs" component={TabNavigator} />
          <Stack.Screen name="Account" component={AccountWithRealProfile} />
        </Stack.Navigator>
      </NavigationContainer>
    </NavTestProviders>,
  );
}

async function press(el: Element | null, label: string) {
  expect(el, label).not.toBeNull();
  await act(async () => {
    fireEvent.click(el!);
  });
  await settle();
}

/** Account 画面の中の、アクセシビリティ名がチーム名のバッジ */
function teamBadge(name: string): Element | null {
  return document.querySelector(`[data-testid="screen-account-real"] [aria-label="${name}"]`);
}

describe("アカウント画面 → 所属チームのバッジ → チームタブ (実ナビゲーション)", () => {
  beforeEach(() => {
    resetNavHarness();
    navHarness.teams = TEAMS;
  });
  afterEach(() => cleanup());

  it("[AT-NAV-01] ホームから Account を開き、チームのバッジを押すと stack は MainTabs だけになり、チームタブで押したチームを開く", async () => {
    renderApp();
    await settle();
    await press(visible("header-account"), "header-account");
    expect(stackRouteNames(navigationRef)).toEqual(["MainTabs", "Account"]);

    await press(teamBadge("Guma"), "Guma のバッジ");

    expect(stackRouteNames(navigationRef)).toEqual(["MainTabs"]);
    expect(currentTab(navigationRef)).toBe("Teams");
    expect(visible("screen-teams")?.getAttribute("data-team-id")).toBe("team-beta");
  });

  it("[AT-NAV-02] 目標タブから Account を開いても、バッジで MainTabs に戻ってチームタブに移る", async () => {
    renderApp();
    await settle();
    await press(document.querySelector('[data-testid="tab-goals"]'), "tab-goals");
    expect(currentTab(navigationRef)).toBe("Goals");
    await press(visible("header-account"), "header-account");
    expect(stackRouteNames(navigationRef)).toEqual(["MainTabs", "Account"]);

    await press(teamBadge("スイムクラブ海峰"), "スイムクラブ海峰 のバッジ");

    expect(stackRouteNames(navigationRef)).toEqual(["MainTabs"]);
    expect(currentTab(navigationRef)).toBe("Teams");
    expect(visible("screen-teams")?.getAttribute("data-team-id")).toBe("team-alpha");
  });
});
