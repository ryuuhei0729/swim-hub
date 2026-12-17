/**
 * TeamDetailView — オフラインの帯 (HOME-41 / X-02)
 *
 * Android のオフライン起動で、チームの画面に「前回読み込んだ内容」の帯が出なかった。
 * オフラインでは引っ張って更新も走らず、キャッシュが新鮮なあいだは取り直しも起きないため、
 * 再取得の失敗 (isError) を待つと帯がいつまでも出ない。チームの帯は showWhenOffline で、
 * オフラインなら失敗を待たずに出す。モックは teamDetailViewHarness が持つ。
 */
import { act, render, screen } from "@testing-library/react";
import { onlineManager } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import jaMessages from "@apps/shared/messages/ja.json";
import { harness } from "./teamDetailViewHarness";
import { TeamDetailView } from "../TeamDetailView";
import { useTeamViewStore } from "@/stores/teamViewStore";

const STALE_OFFLINE = jaMessages.common.staleData.offline;

describe("TeamDetailView — オフラインの帯 (HOME-41)", () => {
  beforeEach(() => {
    harness.nonAdminTeamIds.clear();
    harness.membersLoading = false;
    harness.pendingApprovalTeamIds.clear();
    harness.pendingWithStaleAdminTeamIds.clear();
    useTeamViewStore.setState({ lastTeamId: null, byTeam: {} });
  });
  afterEach(() => {
    onlineManager.setOnline(true);
  });

  it("チームを表示したままオフラインになると、帯を出す (オンラインに戻ると消える)", () => {
    render(<TeamDetailView teamId="team-1" teamName="チーム1" onOpenSwitcher={() => {}} />);
    expect(screen.queryByText(STALE_OFFLINE)).toBeNull();

    act(() => {
      onlineManager.setOnline(false);
    });
    expect(screen.getByText(STALE_OFFLINE)).toBeTruthy();

    act(() => {
      onlineManager.setOnline(true);
    });
    expect(screen.queryByText(STALE_OFFLINE)).toBeNull();
  });

  it("オフラインで開いたときも、はじめから帯を出す", () => {
    onlineManager.setOnline(false);
    render(<TeamDetailView teamId="team-1" teamName="チーム1" onOpenSwitcher={() => {}} />);
    expect(screen.getByText(STALE_OFFLINE)).toBeTruthy();
  });
});
