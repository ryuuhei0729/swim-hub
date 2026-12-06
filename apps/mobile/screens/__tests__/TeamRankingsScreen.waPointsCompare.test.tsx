// =============================================================================
// TeamRankingsScreen — 「WAポイントで比較」はヘッダーの右上 (2026-12-03 ユーザー指定)
// =============================================================================
//
// 以前はランキング本体 (TeamRankings) の最上段、絞り込みの上に置いていた。
// 絞り込みとは別の機能 (種目をまたいでメンバーを比べる) なので、画面のヘッダーの右上に移した。
//
// 検証観点
//   - ヘッダーの右上にボタンが出て、押すと比較のシートが開く
//   - ランキング本体 (styles の読み込み中・エラー) とは関係なく出る (ヘッダーに置いているため)
//   - メンバーを読み込めるまでは出さない (比べる相手がいない)
//   - シートに渡す members は useTeamAdminView の配列そのまま。users.gender が未設定の
//     メンバーが 0 (男性) に化けない (`?? 0` を書くと点数が静かに全部狂う既知障害)
// =============================================================================

import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import type { TeamMembershipWithUser } from "@swim-hub/shared/types";
import jaMessages from "@apps/shared/messages/ja.json";

const mocks = vi.hoisted(() => ({
  setOptions: vi.fn(),
  adminView: {
    members: [] as unknown[],
    isLoading: false,
    error: null as Error | null,
    refetch: vi.fn(),
  },
  modalProps: [] as Record<string, unknown>[],
}));

vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({ setOptions: mocks.setOptions }),
  useRoute: () => ({ params: { teamId: "team-1" } }),
}));
vi.mock("@/contexts/AuthProvider", () => ({
  useAuth: () => ({ supabase: {}, user: { id: "me" } }),
}));
vi.mock("@/hooks/useTeamAdminView", () => ({
  useTeamAdminView: () => mocks.adminView,
}));
// ランキング本体の中身は TeamRankings.test.tsx で見る。ここではヘッダーとシートの配線だけ
vi.mock("@/components/teams/rankings", () => ({
  TeamRankings: () => <div data-testid="team-rankings-body" />,
}));
vi.mock("@/components/teams/wa-points-compare", () => ({
  WaPointsCompareModal: (props: Record<string, unknown>) => {
    mocks.modalProps.push(props);
    return props.visible ? <div data-testid="wa-points-compare-modal" /> : null;
  },
}));

import { TeamRankingsScreen } from "../TeamRankingsScreen";

const HEADER_LABEL = jaMessages.teams.waPointsCompare.headerButtonLabel;

function makeMember(id: string, gender: number | undefined): TeamMembershipWithUser {
  return {
    id: `membership-${id}`,
    team_id: "team-1",
    user_id: id,
    role: "user",
    status: "approved",
    is_active: true,
    users: gender === undefined ? { id, name: id } : { id, name: id, gender },
  } as unknown as TeamMembershipWithUser;
}

const MEMBERS = [makeMember("u-unknown", undefined), makeMember("u-male", 0), makeMember("u-female", 1)];

/** 最後に setOptions へ渡された headerRight */
const lastHeaderRight = () => {
  const calls = mocks.setOptions.mock.calls;
  return (calls[calls.length - 1]?.[0] as { headerRight?: () => React.ReactElement })?.headerRight;
};

/** headerRight を画面の外に描く (実機ではネイティブのヘッダーに描かれる) */
function renderHeaderRight() {
  const headerRight = lastHeaderRight();
  if (!headerRight) throw new Error("headerRight が設定されていない");
  return render(headerRight());
}

beforeEach(() => {
  mocks.setOptions.mockReset();
  mocks.modalProps = [];
  mocks.adminView = { members: MEMBERS, isLoading: false, error: null, refetch: vi.fn() };
});

describe("TeamRankingsScreen —「WAポイントで比較」", () => {
  it("ヘッダーの右上に短い表記のボタンを置き、読み上げでは「WAポイントで比較」と読む", () => {
    render(<TeamRankingsScreen />);
    renderHeaderRight();
    const button = screen.getByText(HEADER_LABEL).closest("button")!;
    expect(button.getAttribute("accessibilitylabel")).toBe(
      jaMessages.teams.waPointsCompare.buttonLabel,
    );
  });

  it("ランキング本体の中にはボタンを置かない", () => {
    render(<TeamRankingsScreen />);
    expect(screen.getByTestId("team-rankings-body")).toBeTruthy();
    expect(screen.queryByText(HEADER_LABEL)).toBeNull();
    expect(screen.queryByText(jaMessages.teams.waPointsCompare.buttonLabel)).toBeNull();
  });

  it("ボタンを押すと比較のシートが開く", () => {
    render(<TeamRankingsScreen />);
    expect(screen.queryByTestId("wa-points-compare-modal")).toBeNull();
    const header = renderHeaderRight();
    act(() => {
      fireEvent.click(header.getByText(HEADER_LABEL));
    });
    expect(screen.getByTestId("wa-points-compare-modal")).toBeTruthy();
  });

  it("シートに渡す members は配列そのままで、性別未設定が 0 (男性) に化けない", () => {
    render(<TeamRankingsScreen />);
    const last = mocks.modalProps[mocks.modalProps.length - 1]!;
    const passed = last.members as TeamMembershipWithUser[];
    expect(passed).toBe(MEMBERS);
    const unknown = passed.find((m) => m.user_id === "u-unknown")!;
    expect((unknown.users as { gender?: number }).gender).toBeUndefined();
    expect(
      (passed.find((m) => m.user_id === "u-female")!.users as { gender?: number }).gender,
    ).toBe(1);
  });

  it("メンバーを読み込んでいる間は、右上のボタンを出さない", () => {
    mocks.adminView = { members: [], isLoading: true, error: null, refetch: vi.fn() };
    render(<TeamRankingsScreen />);
    expect(mocks.setOptions).toHaveBeenCalled();
    expect(lastHeaderRight()).toBeUndefined();
  });
});
