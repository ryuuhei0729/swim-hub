// =============================================================================
// GuardianTeamScreen.multiTeam.test.tsx
// =============================================================================
//
// 保護者アカウントが2つ以上のチームに保護者として登録されているとき (兄弟が別のチームなど)、
// チーム名から切替シートを開いて2つ目のチームを開けること。
// 以前は onOpenSwitcher が NOOP で、常に1つ目 (または最後に開いた) チームしか見られなかった。

import { fireEvent, render, screen } from "@testing-library/react";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  teams: [] as Array<Record<string, unknown>>,
}));

vi.mock("@/contexts/AuthProvider", () => ({
  useAuth: () => ({ supabase: {} }),
}));
vi.mock("@apps/shared/hooks/queries/teams", () => ({
  useTeamsQuery: () => ({
    teams: state.teams,
    isLoading: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  }),
}));
vi.mock("@/hooks/useRefreshOnFocus", () => ({ useRefreshOnFocus: () => {} }));
vi.mock("@/hooks/useTeamViewHydrated", () => ({ useTeamViewHydrated: () => true }));
vi.mock("@/components/teams/GuardianLogoutButton", () => ({ GuardianLogoutButton: () => null }));
// チーム画面の中身は重いので、表示中のチームと切替の入口だけを出す
vi.mock("@/components/teams/TeamDetailView", () => ({
  TeamDetailView: ({
    teamId,
    onOpenSwitcher,
  }: {
    teamId: string;
    onOpenSwitcher?: () => void;
  }) => (
    <div>
      <span>{`showing:${teamId}`}</span>
      {onOpenSwitcher && (
        <button type="button" onClick={onOpenSwitcher}>
          open-switcher
        </button>
      )}
    </div>
  ),
}));

import { GuardianTeamScreen } from "../GuardianTeamScreen";
import { useTeamViewStore } from "@/stores/teamViewStore";

function guardianMembership(teamId: string, name: string) {
  return {
    id: `m-${teamId}`,
    team_id: teamId,
    role: "guardian",
    status: "approved",
    is_active: true,
    teams: { name },
  };
}

describe("GuardianTeamScreen — 複数のチームの保護者", () => {
  beforeEach(() => {
    useTeamViewStore.setState({ lastTeamId: null, byTeam: {} });
  });

  it("保護者のチームが2つあると、切替シートから2つ目のチームを開ける", () => {
    state.teams = [guardianMembership("team-a", "チームA"), guardianMembership("team-b", "チームB")];
    const { container } = render(<GuardianTeamScreen />);

    expect(screen.getByText("showing:team-a")).toBeTruthy();
    fireEvent.click(screen.getByText("open-switcher"));
    // 保護者はチームを作れない・参加できないので、作成・参加のボタンは出さない
    expect(container.querySelector('[testid="team-switcher-create"]')).toBeNull();
    expect(container.querySelector('[testid="team-switcher-join"]')).toBeNull();

    fireEvent.click(container.querySelector('[testid="team-switcher-option-team-b"]')!);

    expect(screen.getByText("showing:team-b")).toBeTruthy();
    expect(useTeamViewStore.getState().lastTeamId).toBe("team-b");
  });

  it("保護者のチームが1つなら、切替の入口を出さない", () => {
    state.teams = [guardianMembership("team-a", "チームA")];
    render(<GuardianTeamScreen />);

    expect(screen.getByText("showing:team-a")).toBeTruthy();
    expect(screen.queryByText("open-switcher")).toBeNull();
  });
});
