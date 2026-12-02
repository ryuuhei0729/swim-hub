// =============================================================================
// TeamMemberGoalsScreen → TeamMemberGoalDetailScreen (管理者「メンバーの目標」の一覧 → 詳細)
// =============================================================================
//   [NAV-01] 一覧の行を押すと navigate("TeamMemberGoalDetail", { teamId, memberId, memberName }) を1回呼ぶ
//            (memberName は MainStack の見出しになる。名前が空なら「名前未設定」)
//   [NAV-02] 一覧画面は管理者ビューのときだけ。そうでなければ管理者専用の案内 + 戻る (rpc を呼ばない)
//   [NAV-03] 詳細画面は route.params の teamId / memberId でそのメンバーの目標を取る
//   [NAV-04] 詳細画面も管理者ビューのときだけ (開いている間に外した場合も含む)
//   [NAV-05] チームの取得中・取得失敗は共通の表示 (一覧・詳細を出さない)
//
// 一覧・詳細の部品は実物を使い (中身は TeamMemberGoalsList / TeamMemberGoalDetail の
// テストで見る)、ナビゲーション・useTeamAdminView・supabase だけを差し替える。
// 見出し (options.title = memberName) は navigation/__tests__/MainStack.routes.test.tsx [TD-3]。
// =============================================================================
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import ja from "../../../../packages/shared/messages/ja.json";
import {
  TEAM_ID,
  makeGoalsFake,
  mem,
  setAuthWithGoalsFake,
  type GoalsFake,
} from "@/components/teams/member-goals/__tests__/memberGoalsFixtures";

const h = vi.hoisted(() => ({
  navigate: vi.fn(),
  goBack: vi.fn(),
  params: {} as Record<string, unknown>,
  adminView: {
    members: [] as unknown[],
    isLoading: false,
    error: null as Error | null,
    refetch: vi.fn(),
    effectiveIsAdminView: true,
  },
}));

vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({ navigate: h.navigate, goBack: h.goBack }),
  useRoute: () => ({ params: h.params }),
}));
vi.mock("@/hooks/useTeamAdminView", () => ({
  useTeamAdminView: (teamId: string) => {
    // 画面が route.params の teamId でチームを引いていることを確かめるため、違えば落とす
    if (teamId !== TEAM_ID) throw new Error(`useTeamAdminView に想定外の teamId: ${teamId}`);
    return h.adminView;
  },
}));
// フォーカスポイントの欄は別の RPC を呼ぶ別部品なので、受け取った値だけ出す代役にする
vi.mock("@/components/teams/member-goals/TeamMemberFocusPoints", () => ({
  TeamMemberFocusPoints: ({ memberId }: { memberId: string }) => (
    <div data-testid="member-focus-points-stub" data-member={memberId} />
  ),
}));
vi.mock("@/contexts/AuthProvider");

import { TeamMemberGoalsScreen } from "../TeamMemberGoalsScreen";
import { TeamMemberGoalDetailScreen } from "../TeamMemberGoalDetailScreen";

const MEMBERS = [mem("A", "Alice"), mem("B", "Bob"), mem("E", "")];

let fake: GoalsFake;

function renderWithClient(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

const row = (userId: string) =>
  document.querySelector<HTMLElement>(`[testid="member-goals-member-${userId}"]`);

beforeEach(() => {
  h.navigate.mockReset();
  h.goBack.mockReset();
  h.adminView = {
    members: MEMBERS,
    isLoading: false,
    error: null,
    refetch: vi.fn(),
    effectiveIsAdminView: true,
  };
  fake = makeGoalsFake();
  fake.rpc.mockResolvedValue({ data: [], error: null });
  setAuthWithGoalsFake(fake);
});

describe("TeamMemberGoalsScreen (一覧)", () => {
  beforeEach(() => {
    h.params = { teamId: TEAM_ID };
  });

  it("[NAV-01] 行を押すと TeamMemberGoalDetail へ teamId / memberId / memberName を渡して進む", () => {
    renderWithClient(<TeamMemberGoalsScreen />);

    fireEvent.click(row("B")!);

    expect(h.navigate).toHaveBeenCalledTimes(1);
    expect(h.navigate).toHaveBeenCalledWith("TeamMemberGoalDetail", {
      teamId: TEAM_ID,
      memberId: "B",
      memberName: "Bob",
    });
  });

  it("[NAV-01] 名前が空のメンバーは memberName が「名前未設定」(見出しが空にならない)", () => {
    renderWithClient(<TeamMemberGoalsScreen />);

    fireEvent.click(row("E")!);

    expect(h.navigate).toHaveBeenCalledWith("TeamMemberGoalDetail", {
      teamId: TEAM_ID,
      memberId: "E",
      memberName: ja.teams.mobile.unnamedMember,
    });
  });

  it("[NAV-01] memberId は membership の id ではなく user_id (CLAUDE.md: TeamMember.id = user_id)", () => {
    renderWithClient(<TeamMemberGoalsScreen />);

    fireEvent.click(row("A")!);

    const params = h.navigate.mock.calls[0]?.[1] as { memberId: string };
    expect(params.memberId).toBe("A");
    expect(params.memberId).not.toBe("m-A");
  });

  it("[NAV-02] 管理者ビューでなければ一覧を出さず、管理者専用の案内と戻るボタン (rpc は呼ばない)", () => {
    h.adminView.effectiveIsAdminView = false;
    renderWithClient(<TeamMemberGoalsScreen />);

    expect(row("A")).toBeNull();
    expect(screen.getByText(ja.teams.mobile.bulkRegisterAdminRequired)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: ja.common.back }));
    expect(h.goBack).toHaveBeenCalledTimes(1);
    expect(fake.rpc).not.toHaveBeenCalled();
    expect(h.navigate).not.toHaveBeenCalled();
  });

  it("[NAV-05] チームの取得中は読み込み表示だけで、一覧を出さない", () => {
    h.adminView = { ...h.adminView, members: [], isLoading: true };
    renderWithClient(<TeamMemberGoalsScreen />);

    expect(screen.getByText(ja.teams.mobile.loadingTeam)).toBeTruthy();
    expect(screen.queryByTestId("member-goals-search")).toBeNull();
    expect(fake.rpc).not.toHaveBeenCalled();
  });
});

describe("TeamMemberGoalDetailScreen (詳細)", () => {
  beforeEach(() => {
    h.params = { teamId: TEAM_ID, memberId: "B", memberName: "Bob" };
  });

  it("[NAV-03] route.params の teamId / memberId でそのメンバーの目標を取る", async () => {
    renderWithClient(<TeamMemberGoalDetailScreen />);

    await waitFor(() => expect(fake.rpc).toHaveBeenCalled());
    expect(fake.rpc.mock.calls).toEqual([
      ["get_team_member_goals", { p_team_id: TEAM_ID, p_member_id: "B" }],
    ]);
    expect(screen.getByTestId("member-focus-points-stub").getAttribute("data-member")).toBe("B");
    expect(await screen.findByText(ja.teamMemberGoals.empty)).toBeTruthy();
  });

  it("[NAV-04] 管理者ビューでなければ目標を出さず、管理者専用の案内 + 戻る (rpc は呼ばない)", () => {
    h.adminView.effectiveIsAdminView = false;
    renderWithClient(<TeamMemberGoalDetailScreen />);

    expect(screen.getByText(ja.teams.mobile.bulkRegisterAdminRequired)).toBeTruthy();
    expect(screen.queryByTestId("member-focus-points-stub")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: ja.common.back }));
    expect(h.goBack).toHaveBeenCalledTimes(1);
    expect(fake.rpc).not.toHaveBeenCalled();
  });

  it("[NAV-05] チームの取得に失敗して表示するものが無いときはエラー表示 (目標の rpc は呼ばない)", () => {
    h.adminView = { ...h.adminView, members: [], error: new Error("team fetch failed") };
    renderWithClient(<TeamMemberGoalDetailScreen />);

    expect(screen.queryByTestId("member-focus-points-stub")).toBeNull();
    expect(fake.rpc).not.toHaveBeenCalled();
  });
});
