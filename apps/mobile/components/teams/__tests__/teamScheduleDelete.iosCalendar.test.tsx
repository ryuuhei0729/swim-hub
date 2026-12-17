/**
 * チームの予定画面 (練習・大会の一覧) から削除したとき、iOS カレンダーの予定も消す (ACC-17)
 *
 * 回帰テストの NG: iOS カレンダーの予定は日付詳細からの削除でしか消えず、チームの予定画面から
 * 練習・大会を消すとカレンダーに予定が残った。削除が成功したあと、iOS で、行に予定の ID
 * (ios_calendar_event_id) があるときだけ deleteCalendarEvent を呼ぶ。
 * 予定の ID が無いとき・iOS 以外・削除が失敗したときは呼ばない。カレンダー側の失敗で削除の結果は変えない。
 *
 * useTeamPracticeActions / useTeamCompetitionActions の handleDelete を呼び、確認の Alert の「削除」を押す。
 */
import { act, renderHook } from "@testing-library/react";
import { Alert, Platform, type AlertButton } from "react-native";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Competition, Practice } from "@swim-hub/shared/types";

const h = vi.hoisted(() => ({
  deletePractice: vi.fn(),
  deleteCompetition: vi.fn(),
  deleteCalendarEvent: vi.fn(),
}));

vi.mock("@/contexts/AuthProvider");
vi.mock("@react-navigation/native", () => ({ useNavigation: () => ({ navigate: vi.fn() }) }));
vi.mock("@tanstack/react-query", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));
vi.mock("@apps/shared/hooks/queries/teams", () => ({
  useTeamPracticesQuery: vi.fn(),
  useDeleteTeamPracticeMutation: () => ({ mutateAsync: h.deletePractice, isPending: false }),
  useTeamCompetitionsQuery: vi.fn(),
  useDeleteTeamCompetitionMutation: () => ({ mutateAsync: h.deleteCompetition, isPending: false }),
}));
vi.mock("@apps/shared/hooks/queries/records", () => ({
  useUpdateCompetitionMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock("@/services/iosCalendarSync", () => ({ deleteCalendarEvent: h.deleteCalendarEvent }));

import { useTeamPracticeActions } from "../TeamPracticeList";
import { useTeamCompetitionActions } from "../TeamCompetitionList";

const mutablePlatform = Platform as unknown as { OS: string };
const originalOS = mutablePlatform.OS;

const practice = (extra: Partial<Practice> = {}) =>
  ({ id: "p-1", team_id: "team-1", date: "2026-12-20", title: "朝練", ios_calendar_event_id: "ev-p", ...extra }) as Practice;
const competition = (extra: Partial<Competition> = {}) =>
  ({
    id: "c-1",
    team_id: "team-1",
    date: "2026-12-20",
    title: "冬季記録会",
    ios_calendar_event_id: "ev-c",
    ...extra,
  }) as Competition;

/** 確認の Alert で「削除」(destructive) を押し、削除の処理が終わるまで待つ */
async function confirmDelete() {
  const buttons = (vi.mocked(Alert.alert).mock.calls.at(-1)?.[2] ?? []) as AlertButton[];
  await act(async () => {
    buttons.find((b) => b.style === "destructive")?.onPress?.();
    await new Promise((r) => setTimeout(r, 20));
  });
}

beforeEach(() => {
  mutablePlatform.OS = "ios";
  vi.mocked(Alert.alert).mockReset();
  h.deletePractice.mockReset().mockResolvedValue(undefined);
  h.deleteCompetition.mockReset().mockResolvedValue(undefined);
  h.deleteCalendarEvent.mockReset().mockResolvedValue({ success: true });
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  mutablePlatform.OS = originalOS;
});

describe.each([
  {
    kind: "練習",
    useActions: () => useTeamPracticeActions("team-1", true),
    item: (extra: Record<string, unknown> = {}) => practice(extra),
    remove: () => h.deletePractice,
    eventId: "ev-p",
  },
  {
    kind: "大会",
    useActions: () => useTeamCompetitionActions("team-1", true),
    item: (extra: Record<string, unknown> = {}) => competition(extra),
    remove: () => h.deleteCompetition,
    eventId: "ev-c",
  },
])("チームの$kindを一覧から削除したときの iOS カレンダー (ACC-17)", ({ useActions, item, remove, eventId }) => {
  async function deleteItem(extra: Record<string, unknown> = {}) {
    const { result } = renderHook(() => useActions());
    const onDeleted = vi.fn();
    act(() => {
      (result.current.handleDelete as (x: unknown, o?: { onDeleted?: () => void }) => void)(item(extra), {
        onDeleted,
      });
    });
    await confirmDelete();
    return { onDeleted };
  }

  it("削除に成功し、iOS で予定の ID があれば、その予定を消す", async () => {
    const { onDeleted } = await deleteItem();
    expect(remove()).toHaveBeenCalledTimes(1);
    expect(h.deleteCalendarEvent).toHaveBeenCalledWith(eventId);
    expect(onDeleted).toHaveBeenCalledTimes(1);
  });

  it("予定の ID が無い (連携していない) ときは何もしない", async () => {
    await deleteItem({ ios_calendar_event_id: null });
    expect(remove()).toHaveBeenCalledTimes(1);
    expect(h.deleteCalendarEvent).not.toHaveBeenCalled();
  });

  it("iOS 以外 (Android) では呼ばない", async () => {
    mutablePlatform.OS = "android";
    await deleteItem();
    expect(remove()).toHaveBeenCalledTimes(1);
    expect(h.deleteCalendarEvent).not.toHaveBeenCalled();
  });

  it("削除に失敗したときは予定を消さない", async () => {
    remove().mockRejectedValue(new Error("network"));
    const { onDeleted } = await deleteItem();
    expect(h.deleteCalendarEvent).not.toHaveBeenCalled();
    expect(onDeleted).not.toHaveBeenCalled();
  });

  it("カレンダー側の削除が失敗しても、削除は成功として扱う (onDeleted を呼び、エラーを出さない)", async () => {
    h.deleteCalendarEvent.mockRejectedValue(new Error("EKErrorDomain"));
    const { onDeleted } = await deleteItem();
    expect(onDeleted).toHaveBeenCalledTimes(1);
    // 確認の Alert (1 回目) の後に、エラーの Alert は出ていない
    expect(vi.mocked(Alert.alert)).toHaveBeenCalledTimes(1);
  });
});
