// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { useTeamViewStore } from "@/stores/team/teamViewStore";
import {
  emptyCalendarBulkRegisterDraft,
  useBulkRegisterDraftStore,
} from "@/stores/team/bulkRegisterDraftStore";
import * as stores from "@/stores";

// =============================================================================
// チーム画面のストア: ログアウトで前のユーザーの状態を持ち越さない (F20)・
// ビューを指定せずに開いたときはビューの好みを書き換えない (F18)
// =============================================================================

beforeEach(() => {
  useTeamViewStore.setState({ lastTeamId: null, byTeam: {} });
  useBulkRegisterDraftStore.getState().reset();
});

describe("teamViewStore", () => {
  it("reset で最後に開いたチーム・チームごとのビューとタブを消す", () => {
    useTeamViewStore.getState().recordVisit("team-a", true);
    useTeamViewStore.getState().setTab("team-a", "attendance");

    useTeamViewStore.getState().reset();

    expect(useTeamViewStore.getState().lastTeamId).toBeNull();
    expect(useTeamViewStore.getState().byTeam).toEqual({});
  });

  it("recordVisit でビューを省略すると、最後に開いたチームだけ記録して好みは残す", () => {
    useTeamViewStore.getState().recordVisit("team-a", true);
    useTeamViewStore.getState().recordVisit("team-b", false);

    useTeamViewStore.getState().recordVisit("team-a");

    expect(useTeamViewStore.getState().lastTeamId).toBe("team-a");
    expect(useTeamViewStore.getState().byTeam["team-a"]?.adminView).toBe(true);
  });
});

describe("bulkRegisterDraftStore", () => {
  it("reset で全チームの入力中の内容を消す", () => {
    useBulkRegisterDraftStore.getState().update("team-a", () => ({ selectedDates: ["2026-12-01"] }));
    expect(useBulkRegisterDraftStore.getState().byTeam["team-a"]?.selectedDates).toEqual([
      "2026-12-01",
    ]);

    useBulkRegisterDraftStore.getState().reset();

    expect(useBulkRegisterDraftStore.getState().byTeam).toEqual({});
    expect(emptyCalendarBulkRegisterDraft().selectedDates).toEqual([]);
  });
});

it("ログアウトでリセットするストアとして @/stores から読める (AuthProvider の clearAllClientState が使う)", () => {
  expect(stores.useTeamViewStore).toBe(useTeamViewStore);
  expect(stores.useBulkRegisterDraftStore).toBe(useBulkRegisterDraftStore);
});
