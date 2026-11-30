/**
 * TeamSubScreenView (「その他」などからタブの上に重ねて開く画面) の見出しの出し分け。
 *   - ランキング・メンバーの目標: 中のカードに大きな見出しがあるので「← 戻る 〇〇」の帯を出さず、
 *     onBack を中身に渡して見出しの左に「戻る」を置かせる (見出しの二重表示をやめた)
 *   - それ以外 (お知らせ・チーム設定・一括登録): 従来どおり帯を出す
 * 中身の画面はスタブにして、渡された onBack を押せるボタンだけを描く。
 */
import React from "react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { renderWithI18n as render, screen } from "@/__tests__/helpers/teamQueryTestUtils";
import TeamSubScreenView from "@/components/team/TeamSubScreenView";
import type { TeamWithMembers } from "@apps/shared/types";

const stub =
  (label: string) =>
  ({ onBack }: { onBack?: () => void }) => (
    <div data-testid={`stub-${label}`}>
      {onBack && (
        <button type="button" onClick={onBack}>
          {`${label}-back`}
        </button>
      )}
    </div>
  );

vi.mock("@/components/team/rankings/TeamRankings", () => ({ default: stub("rankings") }));
vi.mock("@/components/team/member-goals/TeamMemberGoals", () => ({ default: stub("goals") }));
vi.mock("@/components/team/TeamBulkRegister", () => ({ default: stub("bulkRegister") }));

const team = { id: "t1", name: "T", team_memberships: [] } as unknown as TeamWithMembers;

describe("TeamSubScreenView の見出し", () => {
  it.each(["rankings", "goals"] as const)(
    "%s: 「← 戻る」の帯を出さず、中身に onBack を渡す (押すと戻る)",
    async (screenName) => {
      const onBack = vi.fn();
      render(
        <TeamSubScreenView screen={screenName} teamId="t1" team={team} isAdminView onBack={onBack} />,
      );
      await screen.findByTestId(`stub-${screenName}`);
      expect(screen.queryByTestId("team-sub-screen-back")).toBeNull();
      expect(screen.queryByRole("heading", { level: 2 })).toBeNull();

      await userEvent.click(screen.getByRole("button", { name: `${screenName}-back` }));
      expect(onBack).toHaveBeenCalledTimes(1);
    },
  );

  it("一括登録: 従来どおり「← 戻る」の帯と見出しを出す", async () => {
    const onBack = vi.fn();
    render(
      <TeamSubScreenView screen="bulkRegister" teamId="t1" team={team} isAdminView onBack={onBack} />,
    );
    await screen.findByTestId("stub-bulkRegister");
    expect(screen.getByRole("heading", { level: 2 })).toBeInTheDocument();
    await userEvent.click(screen.getByTestId("team-sub-screen-back"));
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});
