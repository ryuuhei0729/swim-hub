// =============================================================================
// TeamDetailView.pending.test.tsx
// =============================================================================
//
// 承認待ちのチームを開いたときの画面 (Sprint Contract「脱退した人の再参加を承認制にする」2026-12-14)。
//
//   [PD-1] 承認待ちの画面では、ヘッダーにベル (お知らせ)・歯車 (チーム設定)・管理者スイッチを出さない
//          (web の承認待ちの画面に揃える。お知らせ・設定はメンバーにしか見えない)
//   [PD-2] 脱退前のチーム・メンバー (自分が管理者) がキャッシュに残っていても、承認待ちなら
//          ベル・歯車・管理者スイッチ・タブの中身を出さない (ガードを発火させる入力)
//   [PD-3] 承認待ちの画面でもチーム名 (切替) は出し、別のチームへ切り替えられる
//   [PD-4] 「状態を更新」を押して、まだ承認されていなければ web と同じ
//          teams.mobile.pendingStillPending の文言を出す。押す前は出さない
//   [PD-5] 対照: 承認済みのチームではベル・歯車は今までどおり出る
//
// モックは teamDetailViewHarness が持つ (このファイルで vi.mock し直さない)。
// 文言は shared/messages の ja.json からキーで引く。

import { act, fireEvent, render, screen } from "@testing-library/react";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { harness } from "./teamDetailViewHarness";
import { TeamDetailView } from "../TeamDetailView";
import { useTeamViewStore } from "@/stores/teamViewStore";
import jaMessages from "@apps/shared/messages/ja.json";

const PENDING_STILL = jaMessages.teams.mobile.pendingStillPending;
const PENDING_RETRY = jaMessages.teams.mobile.pendingRetry;
const PENDING_TITLE = jaMessages.teams.mobile.statusPending;

function renderView(teamId: string, onOpenSwitcher: () => void = () => {}) {
  return render(
    <TeamDetailView teamId={teamId} teamName="一覧上のチーム名" onOpenSwitcher={onOpenSwitcher} />,
  );
}

function queryByTestId(container: HTMLElement, testId: string) {
  return container.querySelector(`[testid="${testId}"]`);
}

/** 再取得しても承認待ちのまま (useTeamsQuery の refetch の戻り値の形) */
const stillPendingResult = () => ({
  data: undefined,
  isError: true,
  isSuccess: false,
  status: "error" as const,
  error: new Error("PENDING_APPROVAL"),
});

describe("TeamDetailView — 承認待ちの画面", () => {
  beforeEach(() => {
    harness.nonAdminTeamIds.clear();
    harness.membersLoading = false;
    harness.pendingApprovalTeamIds.clear();
    harness.pendingWithStaleAdminTeamIds.clear();
    harness.navigate.mockClear();
    harness.toastSuccess.mockClear();
    harness.refetch.mockReset();
    harness.refetch.mockResolvedValue(stillPendingResult());
    useTeamViewStore.setState({ lastTeamId: null, byTeam: {} });
  });

  it("[PD-1] 承認待ちの画面では、ベル・歯車・管理者スイッチを出さない", () => {
    harness.pendingApprovalTeamIds.add("team-3");
    const { container } = renderView("team-3");

    expect(screen.getByText(PENDING_TITLE)).toBeDefined();
    expect(queryByTestId(container, "team-header-announcements")).toBeNull();
    expect(queryByTestId(container, "team-header-settings")).toBeNull();
    expect(screen.queryByRole("switch")).toBeNull();
  });

  it("[PD-2] 脱退前のメンバー (自分が管理者) がキャッシュに残っていても、承認待ちならベル・歯車・管理者スイッチ・タブの中身を出さない", () => {
    harness.pendingWithStaleAdminTeamIds.add("team-4");
    useTeamViewStore.setState({ byTeam: { "team-4": { adminView: true, tab: "members" } } });
    const { container } = renderView("team-4");

    expect(screen.getByText(PENDING_TITLE)).toBeDefined();
    expect(queryByTestId(container, "team-header-announcements")).toBeNull();
    expect(queryByTestId(container, "team-header-settings")).toBeNull();
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.queryByText("MEMBERS_MARKER")).toBeNull();
    expect(screen.queryByText("PENDING_MEMBERS_MARKER")).toBeNull();
    expect(screen.queryByText("GROUPS_MARKER")).toBeNull();
  });

  it("[PD-3] 承認待ちの画面でもチーム名 (切替) は出し、押すと切替シートを開く", () => {
    harness.pendingApprovalTeamIds.add("team-3");
    const onOpenSwitcher = vi.fn();
    const { container } = renderView("team-3", onOpenSwitcher);

    const switcher = queryByTestId(container, "team-switcher-open");
    expect(switcher).not.toBeNull();
    fireEvent.click(switcher!); // 直前で not.toBeNull を確認済み
    expect(onOpenSwitcher).toHaveBeenCalledTimes(1);
  });

  it("[PD-4] 「状態を更新」を押す前は「まだ承認されていません」を出さない", () => {
    harness.pendingApprovalTeamIds.add("team-3");
    renderView("team-3");

    expect(screen.getByText(PENDING_RETRY)).toBeDefined();
    expect(screen.queryByText(PENDING_STILL)).toBeNull();
  });

  it("[PD-4] 「状態を更新」を押してまだ承認されていなければ、web と同じ pendingStillPending の文言を出す", async () => {
    harness.pendingApprovalTeamIds.add("team-3");
    renderView("team-3");

    await act(async () => {
      fireEvent.click(screen.getByText(PENDING_RETRY));
    });

    expect(harness.refetch).toHaveBeenCalled();
    expect(await screen.findByText(PENDING_STILL)).toBeDefined();
  });

  it("[PD-5] 対照: 承認済みのチームではベル・歯車は今までどおり出る", () => {
    harness.nonAdminTeamIds.add("team-2");
    const { container } = renderView("team-2");

    expect(queryByTestId(container, "team-header-announcements")).not.toBeNull();
    expect(queryByTestId(container, "team-header-settings")).not.toBeNull();
    expect(screen.queryByText(PENDING_TITLE)).toBeNull();
  });
});
