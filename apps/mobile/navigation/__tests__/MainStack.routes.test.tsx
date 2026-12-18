// =============================================================================
// MainStack.routes.test.tsx — MainStack に登録された画面と options
// =============================================================================
//
//   [goals-D3] 目標管理の stack 画面 (GoalDetail / GoalForm / MilestoneForm) の登録とタイトル
//   [TD-1]     チーム詳細は stack に積む画面 (旧 TeamDetail) ではなく、チームタブの中に出す。
//              TeamDetail が stack に再登録されていないこと
//   [TD-2]     チームタブから開く画面 (チーム設定・お知らせ・ランキング・メンバーの目標) の登録とタイトル
//   [TD-3]     メンバーの目標の詳細 (TeamMemberGoalDetail) の登録と、見出し = メンバー名
//   [header]   共通ヘッダーの3ボタンから開く Notifications / Todo / Account (= MyPageScreen) の登録・ヘッダー・タイトル
//              (2026-12-18 Sprint Contract v1)。Records / MyPage はどこにも登録しない
//
// ■ テスト方針
//   MainStack 全体を実描画すると 20 近い画面が起動するため、画面はすべて null
//   スタブに差し替え、createNativeStackNavigator をこのファイル限定で上書きして
//   <Stack.Screen> に渡された props を記録する。options の評価は
//   **実プロダクションコードの関数をそのまま呼ぶ** (ロジックの再実装はしない)。
// =============================================================================

import { render } from "@testing-library/react";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ja from "@apps/shared/messages/ja.json";

vi.mock("@/screens/PracticeFormScreen", () => ({ PracticeFormScreen: () => null }));
vi.mock("@/screens/PracticeLogFormScreen", () => ({ PracticeLogFormScreen: () => null }));
vi.mock("@/screens/PracticeTabFormScreen", () => ({ PracticeTabFormScreen: () => null }));
vi.mock("@/screens/PracticeTimeFormScreen", () => ({ PracticeTimeFormScreen: () => null }));
vi.mock("@/screens/RecordFormScreen", () => ({ RecordFormScreen: () => null }));
vi.mock("@/screens/CompetitionBasicFormScreen", () => ({ CompetitionBasicFormScreen: () => null }));
vi.mock("@/screens/CompetitionTabFormScreen", () => ({ CompetitionTabFormScreen: () => null }));
// SwimHub Timer の受け渡しで「記録を追加する大会」を選ぶ画面。未モックだと実物が AuthProvider 経由で
// expo-auth-session (expo-modules-core の CodedError 未モック) に到達して落ちる
vi.mock("@/screens/TimerResultCompetitionSelectScreen", () => ({
  TimerResultCompetitionSelectScreen: () => null,
}));
vi.mock("@/screens/EntryLogFormScreen", () => ({ EntryLogFormScreen: () => null }));
// TeamRecordBulkFormScreen (旧・チーム大会記録の代理入力画面) は2階層化に伴い
// TeamRecordStyleListScreen (一覧) / TeamRecordStyleDetailScreen (詳細) の
// 2画面に置き換わった (MainStack.tsx の TeamRecordBulkForm /
// TeamRecordBulkFormDetail ルート定義を参照)。旧画面へのモックのままだと
// MainStack が実際に import する新2画面が未モック化のまま実モジュールとして
// 読み込まれ、依存チェーン経由で expo-auth-session (expo-modules-core の
// CodedError 未モック) に到達して落ちる (QA Sprint Contract Phase B で修正)。
vi.mock("@/screens/TeamRecordStyleListScreen", () => ({
  TeamRecordStyleListScreen: () => null,
}));
vi.mock("@/screens/TeamRecordStyleDetailScreen", () => ({
  TeamRecordStyleDetailScreen: () => null,
}));
vi.mock("@/screens/TeamPracticeLogBulkFormScreen", () => ({
  TeamPracticeLogBulkFormScreen: () => null,
}));
// SwimHub Scanner の解析結果の取り込み先を選ぶ画面 (docs/specs/scanner-handoff.md A1)。未モックだと実物が
// AuthProvider 経由で expo-auth-session まで読み込んで落ちる
vi.mock("@/screens/ScannerHandoffScreen", () => ({ ScannerHandoffScreen: () => null }));
vi.mock("@/screens/TeamEntryBulkFormScreen", () => ({ TeamEntryBulkFormScreen: () => null }));
vi.mock("@/screens/TeamBulkRegisterScreen", () => ({ TeamBulkRegisterScreen: () => null }));
vi.mock("@/screens/TeamSettingsScreen", () => ({ TeamSettingsScreen: () => null }));
vi.mock("@/screens/TeamAnnouncementsScreen", () => ({ TeamAnnouncementsScreen: () => null }));
vi.mock("@/screens/TeamRankingsScreen", () => ({ TeamRankingsScreen: () => null }));
vi.mock("@/screens/TeamMemberGoalsScreen", () => ({ TeamMemberGoalsScreen: () => null }));
// メンバーの目標の詳細 (一覧で押したメンバーを開く)。未モックだと実物が AuthProvider 経由で
// expo-modules-core (CodedError 未モック) に到達して落ちる
vi.mock("@/screens/TeamMemberGoalDetailScreen", () => ({ TeamMemberGoalDetailScreen: () => null }));
vi.mock("@/screens/AccountPlanScreen", () => ({ AccountPlanScreen: () => null }));
vi.mock("@/screens/AccountCalendarScreen", () => ({ AccountCalendarScreen: () => null }));
// アカウント > AI と連携 (MCP PR3c)。未モックだと実物が AuthProvider 経由で expo-modules-core まで読み込んで落ちる
vi.mock("@/screens/AiConnectionsScreen", () => ({ AiConnectionsScreen: () => null }));
vi.mock("@/screens/AccountSecurityScreen", () => ({ AccountSecurityScreen: () => null }));
vi.mock("@/screens/PracticeLogTemplatesScreen", () => ({
  PracticeLogTemplatesScreen: () => null,
}));
vi.mock("@/screens/PaywallScreen", () => ({ PaywallScreen: () => null }));
// 目標管理 (6タブ化) で MainStack に増えた3画面。未モックだと実物が AuthProvider 経由で
// expo-modules-core (CodedError 未モック) に到達して落ちる。
vi.mock("@/screens/GoalDetailScreen", () => ({ GoalDetailScreen: () => null }));
vi.mock("@/screens/GoalFormScreen", () => ({ GoalFormScreen: () => null }));
vi.mock("@/screens/MilestoneFormScreen", () => ({ MilestoneFormScreen: () => null }));
// 共通ヘッダーの3ボタンから開く画面 (2026-12-18 Sprint Contract v1)。アカウント (Account) の画面は MyPageScreen
vi.mock("@/screens/NotificationsScreen", () => ({ NotificationsScreen: () => null }));
vi.mock("@/screens/TodoScreen", () => ({ TodoScreen: () => null }));
vi.mock("@/screens/MyPageScreen", () => ({ MyPageScreen: () => null }));
// フォーカスポイントの追加・編集画面 (ホームと目標タブのカードから開く)
vi.mock("../TabNavigator", () => ({ TabNavigator: () => null }));

interface CapturedScreenProps {
  name?: string;
  options?: unknown;
  [key: string]: unknown;
}

const stackMocks = vi.hoisted(() => ({
  screens: [] as CapturedScreenProps[],
}));

vi.mock("@react-navigation/native-stack", () => ({
  createNativeStackNavigator: () => ({
    Navigator: ({ children }: { children: React.ReactNode }) => children,
    Screen: (props: CapturedScreenProps) => {
      stackMocks.screens.push(props);
      return null;
    },
  }),
}));

import { ScannerHandoffScreen } from "@/screens/ScannerHandoffScreen";
import { AiConnectionsScreen } from "@/screens/AiConnectionsScreen";
import { NotificationsScreen } from "@/screens/NotificationsScreen";
import { TodoScreen } from "@/screens/TodoScreen";
import { MyPageScreen } from "@/screens/MyPageScreen";
import { CommonActions, StackRouter } from "@react-navigation/routers";
import { MainStack } from "../MainStack";

describe("MainStack — 登録された画面", () => {
  beforeEach(() => {
    stackMocks.screens = [];
    render(<MainStack />);
  });

  it.each([
    { name: "Notifications", component: () => NotificationsScreen, title: () => ja.navigation.mobile.titles.notifications },
    { name: "Todo", component: () => TodoScreen, title: () => ja.navigation.mobile.titles.todo },
    { name: "Account", component: () => MyPageScreen, title: () => ja.account.mobile.pageTitle },
  ])(
    "[header] 共通ヘッダーから開く $name が1つ登録され、画面・ネイティブヘッダー (戻る付き)・タイトルが付いている",
    ({ name, component, title }) => {
      const registered = stackMocks.screens.filter((s) => s.name === name);
      expect(registered, name).toHaveLength(1);
      expect(registered[0]!.component).toBe(component());
      const options = registered[0]!.options as { title?: string; headerShown?: boolean; headerBackTitle?: string; presentation?: string };
      expect(typeof options, `${name} の options はオブジェクト`).toBe("object");
      expect(typeof title(), `${name} のタイトルの ja 文言がある`).toBe("string");
      expect(options.title).toBe(title());
      expect(options.headerShown).toBe(true);
      expect(options.headerBackTitle).toBe(ja.common.back);
      // 右からスライドする通常の push (モーダルではない)
      expect(options.presentation ?? "card").toBe("card");
    },
  );

  it("[header] 5タブ化で外したタブ (Records / MyPage) は MainStack にも登録しない", () => {
    const names = stackMocks.screens.map((s) => s.name);
    expect(names).not.toContain("Records");
    expect(names).not.toContain("MyPage");
  });

  it("[TD-1] チーム詳細 (TeamDetail) は stack に登録されていない (チームタブの中に出す)", () => {
    const names = stackMocks.screens.map((s) => s.name);
    expect(names).not.toContain("TeamDetail");
    expect(names).toContain("MainTabs");
  });

  it("[TD-2] チームタブから開く 4 画面が 1 つずつ登録され、タイトルが付いている", () => {
    const titles: Record<string, string> = {
      TeamSettings: "チーム設定",
      TeamAnnouncements: "お知らせ",
      TeamRankings: "ランキング",
      TeamMemberGoals: "メンバーの目標",
    };
    for (const [name, title] of Object.entries(titles)) {
      const registered = stackMocks.screens.filter((s) => s.name === name);
      expect(registered, name).toHaveLength(1);
      expect((registered[0]!.options as { title?: string }).title).toBe(title);
    }
  });

  it("[TD-3] メンバーの目標の詳細 (TeamMemberGoalDetail) が1つ登録され、見出しは route.params.memberName", () => {
    // 旧タブの W2「選択中のメンバー名を結果の上に固定表示」の移り先。名前は画面の見出しに出す
    const registered = stackMocks.screens.filter((s) => s.name === "TeamMemberGoalDetail");
    expect(registered).toHaveLength(1);
    const options = registered[0]!.options as (a: {
      route: { params: { teamId: string; memberId: string; memberName: string } };
    }) => { title?: string; headerShown?: boolean };
    expect(typeof options).toBe("function");
    const resolved = options({
      route: { params: { teamId: "t1", memberId: "u-alice", memberName: "Alice" } },
    });
    expect(resolved.title).toBe("Alice");
    // 他の画面と同じヘッダーの基本設定を引き継いでいる (一覧の TeamMemberGoals と同じ見た目)
    const listOptions = stackMocks.screens.find((s) => s.name === "TeamMemberGoals")!.options as Record<
      string,
      unknown
    >;
    for (const [key, value] of Object.entries(listOptions)) {
      if (key === "title") continue;
      expect((resolved as Record<string, unknown>)[key], key).toEqual(value);
    }
  });

  it("[goals-D3] 目標管理の stack 画面 GoalDetail / GoalForm / MilestoneForm が登録され、Goals (タブ側) は MainStack に無い", () => {
    const names = stackMocks.screens.map((s) => s.name);
    for (const n of ["GoalDetail", "GoalForm", "MilestoneForm"]) {
      expect(names.filter((x) => x === n), n).toHaveLength(1);
    }
    expect(names).not.toContain("Goals");
  });

  it("[goals-D3] GoalDetail のタイトルは navigation.mobile.titles.goalDetail の ja 値", () => {
    const screen = stackMocks.screens.find((s) => s.name === "GoalDetail");
    const options = screen?.options as { title?: string };
    expect(typeof options.title).toBe("string");
    expect(options.title).toBe("目標詳細");
  });

  it("[focus-points] フォーカスポイントの追加・編集は画面ではなくシートなので、FocusPointForm は登録しない", () => {
    expect(stackMocks.screens.filter((s) => s.name === "FocusPointForm")).toHaveLength(0);
  });

  it("[goals-D3] GoalForm / MilestoneForm のタイトルは params の goalId / milestoneId で作成・編集を切り替える", () => {
    const resolve = (name: string, params?: Record<string, unknown>) => {
      const screen = stackMocks.screens.find((s) => s.name === name);
      expect(typeof screen?.options, `${name} の options は関数`).toBe("function");
      return (
        screen!.options as (a: { route: { params?: Record<string, unknown> } }) => { title?: string }
      )({ route: { params } }).title;
    };
    expect(resolve("GoalForm", {})).toBe("新規目標作成");
    expect(resolve("GoalForm", { goalId: "g1" })).toBe("目標編集");
    expect(resolve("MilestoneForm", { goalId: "g1" })).toBe("マイルストーン作成");
    expect(resolve("MilestoneForm", { goalId: "g1", milestoneId: "m1" })).toBe("マイルストーン編集");
  });

  it("[timer-handoff] TimerResultCompetitionSelect が1つ登録され、タイトルが付いている", () => {
    const registered = stackMocks.screens.filter((s) => s.name === "TimerResultCompetitionSelect");
    expect(registered).toHaveLength(1);
    expect((registered[0]!.options as { title?: string }).title).toBe(ja.timerHandoff.select.title);
  });

  it("[account] 設定 (Settings) は無く、アカウント配下の4画面がアカウントの行と同じタイトルで登録されている", () => {
    const names = stackMocks.screens.map((s) => s.name);
    expect(names).not.toContain("Settings");
    const titles: Record<string, string> = {
      AccountPlan: "プラン",
      AccountCalendar: "カレンダー",
      AccountAiConnections: "AI と連携",
      AccountSecurity: "ログインとセキュリティ",
    };
    for (const [name, title] of Object.entries(titles)) {
      const screen = stackMocks.screens.find((s) => s.name === name);
      expect(screen, name).toBeTruthy();
      expect((screen!.options as { title?: string }).title).toBe(title);
    }
  });

  it("[mcp-pr3c] AccountAiConnections が1つだけ登録され、画面は AiConnectionsScreen、ヘッダーが出る", () => {
    const registered = stackMocks.screens.filter((s) => s.name === "AccountAiConnections");
    expect(registered).toHaveLength(1);
    expect(registered[0]!.component).toBe(AiConnectionsScreen);
    const options = registered[0]!.options as { title?: string; headerShown?: boolean };
    expect(options.title).toBe(ja.account.mobile.rows.ai);
    expect(options.headerShown).toBe(true);
  });

  it("[scanner-handoff] SwimHub Scanner の取り込み画面 ScannerHandoff が1つ登録され、タイトルが付いている (docs/specs/scanner-handoff.md A1)", () => {
    const registered = stackMocks.screens.filter((s) => s.name === "ScannerHandoff");
    expect(registered).toHaveLength(1);
    expect(registered[0]!.component).toBe(ScannerHandoffScreen);
    const title = (registered[0]!.options as { title?: string }).title;
    expect(typeof title).toBe("string");
    // i18n のキーのまま (翻訳が無い) になっていない
    expect(title).not.toMatch(/^scannerHandoff\./);
  });

  it("[scanner-handoff F2] 取り込み画面を開いている最中に別の handoffId のリンクが来たら、同じ画面の params を差し替えず別の画面として積む (§7.2 F2)", () => {
    // 登録された Screen の getId を、実物の StackRouter (@react-navigation/routers) に渡して確かめる
    const routeGetIdList = Object.fromEntries(
      stackMocks.screens
        .filter((s) => typeof s.getId === "function")
        .map((s) => [s.name, s.getId as (o: { params?: Record<string, unknown> }) => string | undefined]),
    );
    const router = StackRouter({});
    const options = { routeNames: ["MainTabs", "ScannerHandoff"], routeParamList: {}, routeGetIdList };
    let state = router.getInitialState(options);
    const navigate = (params: { handoffId: string }) => {
      state = (router.getStateForAction(state, CommonActions.navigate("ScannerHandoff", params), options) as
        | typeof state
        | null) ?? state;
    };

    navigate({ handoffId: "handoff-A" });
    navigate({ handoffId: "handoff-B" });

    const handoffRoutes = state.routes.filter((r) => r.name === "ScannerHandoff");
    expect(handoffRoutes.map((r) => (r.params as { handoffId: string }).handoffId)).toEqual(["handoff-A", "handoff-B"]);
    expect(handoffRoutes[0]!.key).not.toBe(handoffRoutes[1]!.key);

    // 同じ handoffId をもう一度開いたときは、その画面が前に出る (params は A のまま)
    navigate({ handoffId: "handoff-A" });
    expect((state.routes[state.index]!.params as { handoffId: string }).handoffId).toBe("handoff-A");
  });
});
