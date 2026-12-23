/**
 * TeamAnnouncementsScreen — お知らせの管理 (管理者ビューの「その他」タブから開く)
 *
 *   - 作成・編集・削除に成功したら、共通ヘッダーの 🔔 が読むお知らせのキャッシュを取り直させる
 *     (この画面の一覧とは別のキャッシュなので、放っておくと消したお知らせが 🔔 に残る)
 *   - 削除に失敗したときは取り直させない
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { Alert, type AlertButton } from "react-native";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { announcementKeys } from "@apps/shared/hooks/queries/keys";

const mocks = vi.hoisted(() => ({ deleteAsync: vi.fn(), refetch: vi.fn() }));

vi.mock("@/contexts/AuthProvider");
vi.mock("@react-navigation/native", () => ({ useRoute: () => ({ params: { teamId: "team-1" } }) }));
vi.mock("@apps/shared/hooks/queries/teams", () => ({
  useDeleteAnnouncementMutation: () => ({ mutateAsync: mocks.deleteAsync }),
}));
vi.mock("@/hooks/useTeamAdminView", () => ({
  useTeamAdminView: () => ({
    announcements: [],
    isLoading: false,
    isError: false,
    error: null,
    refetch: mocks.refetch,
    effectiveIsAdminView: true,
  }),
}));
vi.mock("@/components/teams/TeamAnnouncementList", () => ({
  TeamAnnouncementList: ({ onDelete }: { onDelete: (id: string) => void }) => (
    <button onClick={() => onDelete("a1")}>DELETE</button>
  ),
}));
vi.mock("@/components/teams/TeamAnnouncementForm", () => ({
  TeamAnnouncementForm: ({ onSuccess }: { onSuccess: () => void }) => (
    <button onClick={onSuccess}>SAVED</button>
  ),
}));

import { TeamAnnouncementsScreen } from "../TeamAnnouncementsScreen";

const FEED_KEY = announcementKeys.list("team-1", true);

function renderScreen() {
  const client = new QueryClient();
  client.setQueryData(FEED_KEY, []);
  render(
    <QueryClientProvider client={client}>
      <TeamAnnouncementsScreen />
    </QueryClientProvider>,
  );
  return () => client.getQueryState(FEED_KEY)?.isInvalidated;
}

/** 確認ダイアログで「削除」を選ぶ */
async function confirmDelete(alertSpy: { mock: { calls: unknown[][] } }) {
  fireEvent.click(screen.getByText("DELETE"));
  const buttons = alertSpy.mock.calls[0]?.[2] as AlertButton[];
  await act(async () => {
    buttons.find((b) => b.style === "destructive")?.onPress?.();
  });
}

describe("TeamAnnouncementsScreen", () => {
  beforeEach(() => {
    mocks.deleteAsync.mockResolvedValue(undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("作成・編集に成功すると、一覧と 🔔 のお知らせを取り直させる", () => {
    const isFeedInvalidated = renderScreen();
    expect(isFeedInvalidated()).toBe(false);
    fireEvent.click(screen.getByText("SAVED"));
    expect(mocks.refetch).toHaveBeenCalledTimes(1);
    expect(isFeedInvalidated()).toBe(true);
  });

  it("削除に成功すると、🔔 のお知らせを取り直させる", async () => {
    const alertSpy = vi.spyOn(Alert, "alert").mockImplementation(() => {});
    const isFeedInvalidated = renderScreen();
    await confirmDelete(alertSpy);
    expect(mocks.deleteAsync).toHaveBeenCalledWith("a1");
    await waitFor(() => expect(isFeedInvalidated()).toBe(true));
  });

  it("削除に失敗したときは、エラーを出して 🔔 はそのままにする", async () => {
    mocks.deleteAsync.mockRejectedValue(new Error("network"));
    const alertSpy = vi.spyOn(Alert, "alert").mockImplementation(() => {});
    const isFeedInvalidated = renderScreen();
    await confirmDelete(alertSpy);
    await waitFor(() => expect(alertSpy).toHaveBeenCalledTimes(2));
    expect(isFeedInvalidated()).toBe(false);
  });
});
