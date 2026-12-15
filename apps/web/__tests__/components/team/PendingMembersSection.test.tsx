/**
 * PendingMembersSection (管理者ビューの承認待ちメンバー) — swimhub-tasks #71
 *
 * mobile と同じく、承認・拒否とも確認してから実行し、失敗時は文言を画面に出す。
 * 0 件のときは「承認待ちのメンバーはいません」を出す。
 */
import React from "react";
import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider, type AbstractIntlMessages } from "next-intl";
import jaMessages from "@apps/shared/messages/ja.json";
import { renderWithI18n } from "@/__tests__/helpers/teamQueryTestUtils";
import { PendingMembersSection } from "@/components/team/member-management/components/PendingMembersSection";
import type { TeamMember } from "@/components/team/member-management/hooks/useMembers";
import { formatDate } from "@apps/shared/utils/date";

const member: TeamMember = {
  id: "membership-1",
  user_id: "user-1",
  role: "user",
  is_active: true,
  joined_at: "2026-11-01T00:00:00Z",
  users: { id: "user-1", name: "申請太郎", gender: 0 },
};

describe("PendingMembersSection", () => {
  it("承認は確認ダイアログで承認したときだけ実行する", async () => {
    const onApprove = vi.fn().mockResolvedValue(true);
    renderWithI18n(
      <PendingMembersSection
        pendingMembers={[member]}
        isLoading={false}
        onApprove={onApprove}
        onReject={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId("pending-member-approve-membership-1"));
    expect(onApprove).not.toHaveBeenCalled();
    expect(screen.getByText("申請太郎を承認しますか？")).toBeInTheDocument();

    // ダイアログの「承認」(一覧の承認ボタンとは別) を押す
    const approveButtons = screen.getAllByRole("button", { name: "承認" });
    fireEvent.click(approveButtons[approveButtons.length - 1]!);
    await waitFor(() => expect(onApprove).toHaveBeenCalledWith("membership-1"));
  });

  it("拒否も確認ダイアログでキャンセルしたら実行しない", () => {
    const onReject = vi.fn().mockResolvedValue(true);
    renderWithI18n(
      <PendingMembersSection
        pendingMembers={[member]}
        isLoading={false}
        onApprove={vi.fn()}
        onReject={onReject}
      />,
    );

    fireEvent.click(screen.getByTestId("pending-member-reject-membership-1"));
    expect(screen.getByText("申請太郎を拒否しますか？")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "キャンセル" }));
    expect(onReject).not.toHaveBeenCalled();
  });

  it("失敗の文言を画面に出す", () => {
    renderWithI18n(
      <PendingMembersSection
        pendingMembers={[member]}
        isLoading={false}
        onApprove={vi.fn()}
        onReject={vi.fn()}
        actionError="承認に失敗しました"
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("承認に失敗しました");
  });

  it("0 件のときは「承認待ちのメンバーはいません」を出す", () => {
    renderWithI18n(
      <PendingMembersSection
        pendingMembers={[]}
        isLoading={false}
        onApprove={vi.fn()}
        onReject={vi.fn()}
      />,
    );
    expect(screen.getByTestId("pending-members-empty")).toHaveTextContent(
      "承認待ちのメンバーはいません",
    );
  });

  it("一覧の取得に失敗したら「いません」ではなくエラーと再試行を出す", () => {
    const onRetry = vi.fn();
    renderWithI18n(
      <PendingMembersSection
        pendingMembers={[]}
        isLoading={false}
        onApprove={vi.fn()}
        onReject={vi.fn()}
        loadError="承認待ちメンバー情報の取得に失敗しました"
        onRetry={onRetry}
      />,
    );
    expect(screen.queryByTestId("pending-members-empty")).toBeNull();
    expect(screen.getByTestId("pending-members-load-error")).toHaveTextContent(
      "承認待ちメンバー情報の取得に失敗しました",
    );
    fireEvent.click(screen.getByTestId("pending-members-retry"));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("申請日は表示言語の書式で出す (de は dd.MM.yyyy)", () => {
    render(
      <NextIntlClientProvider locale="de" messages={jaMessages as unknown as AbstractIntlMessages}>
        <PendingMembersSection
          pendingMembers={[{ ...member, joined_at: "2026-11-01T12:00:00" }]}
          isLoading={false}
          onApprove={vi.fn()}
          onReject={vi.fn()}
        />
      </NextIntlClientProvider>,
    );
    expect(screen.getByText(/01\.11\.2026/)).toBeInTheDocument();
  });

  // 再参加の承認制 (Sprint Contract 2026-12-14 Deliverable 5)。
  // 脱退・除名・却下から再申請した人は、行の created_at が最初の参加時のまま古く、
  // joined_at だけが申請日 (今日) に更新される。申請日は joined_at で出し、並びも joined_at の新しい順にする
  describe("申請日と並び順は joined_at (再申請した人も申請日で扱う)", () => {
    const reapplicant: TeamMember = {
      ...member,
      id: "membership-reapply",
      user_id: "user-reapply",
      created_at: "2025-04-01T00:00:00Z",
      joined_at: "2026-12-14",
      users: { id: "user-reapply", name: "山田花子", gender: 1 },
    };
    const newcomer: TeamMember = {
      ...member,
      id: "membership-new",
      user_id: "user-new",
      created_at: "2026-12-10T00:00:00Z",
      joined_at: "2026-12-10",
      users: { id: "user-new", name: "新規次郎", gender: 0 },
    };
    const older: TeamMember = {
      ...member,
      id: "membership-old",
      user_id: "user-old",
      created_at: "2026-12-01T00:00:00Z",
      joined_at: "2026-12-01",
      users: { id: "user-old", name: "先着三郎", gender: 0 },
    };

    const approveButtonIds = () =>
      screen
        .getAllByTestId(/^pending-member-approve-/)
        .map((el) => el.getAttribute("data-testid"));

    it("再申請した人の申請日は joined_at (再申請の日) で、最初に参加した日 (created_at) ではない", () => {
      renderWithI18n(
        <PendingMembersSection
          pendingMembers={[reapplicant]}
          isLoading={false}
          onApprove={vi.fn()}
          onReject={vi.fn()}
        />,
      );
      expect(screen.getByText(new RegExp(formatDate("2026-12-14", "numeric", "ja")))).toBeInTheDocument();
      expect(screen.queryByText(new RegExp(formatDate("2025-04-01T00:00:00Z", "numeric", "ja")))).toBeNull();
    });

    it("created_at の新しい順で渡されても、joined_at の新しい順に並べる (再申請した人が上に来る)", () => {
      // DB が created_at の新しい順で返したときの並び: 新規次郎 (12-10) → 先着三郎 (12-01) → 山田花子 (再申請。created 2025-04)
      renderWithI18n(
        <PendingMembersSection
          pendingMembers={[newcomer, older, reapplicant]}
          isLoading={false}
          onApprove={vi.fn()}
          onReject={vi.fn()}
        />,
      );
      expect(approveButtonIds()).toEqual([
        "pending-member-approve-membership-reapply",
        "pending-member-approve-membership-new",
        "pending-member-approve-membership-old",
      ]);
    });

    it("joined_at の新しい順で渡されたときは、その順のまま出す", () => {
      renderWithI18n(
        <PendingMembersSection
          pendingMembers={[reapplicant, newcomer, older]}
          isLoading={false}
          onApprove={vi.fn()}
          onReject={vi.fn()}
        />,
      );
      expect(approveButtonIds()).toEqual([
        "pending-member-approve-membership-reapply",
        "pending-member-approve-membership-new",
        "pending-member-approve-membership-old",
      ]);
    });

    it("再申請した人にも、新規の申請と同じ見た目 (再申請の印などは出さない) で承認・拒否のボタンだけを出す", () => {
      renderWithI18n(
        <PendingMembersSection
          pendingMembers={[reapplicant]}
          isLoading={false}
          onApprove={vi.fn()}
          onReject={vi.fn()}
        />,
      );
      expect(screen.getByTestId("pending-member-approve-membership-reapply")).toBeInTheDocument();
      expect(screen.getByTestId("pending-member-reject-membership-reapply")).toBeInTheDocument();
      expect(screen.queryByText(/再申請|再参加|rejoin|reapply/i)).toBeNull();
    });
  });
});
