/**
 * CompetitionTabFormScreen — エントリーの保存で消すのは「開いた時点で読み込んだエントリー」のうち画面で外したものだけ
 * (Sprint Contract fix5 D4 / OPS-27)
 *
 * 不具合: 保存の直前にこの大会の自分のエントリーを全件取り直し、フォームに無いものを全部消していた。
 * C がフォームを開いた後に管理者が代理で 100m自由形 を足すと、C が何も変えずに保存しただけで 100m自由形 が消えた。
 *
 * ここでは EntryAPI.getEntriesByCompetition を「1回目 (開いたとき) = 50m自由形だけ、2回目以降 (保存の直前) = 50m と 100m」
 * にして、保存で deleteEntry が呼ばれる id を見る。
 */
import "./competitionTabFormScreenHarness";
import React from "react";
import { Alert } from "react-native";
import { act, configure, fireEvent, render, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createWrapper,
  harness,
  resetCompetitionTabFormHarness,
  TEST_USER_ID,
  type HarnessStyle,
} from "./competitionTabFormScreenHarness";
import { CompetitionTabFormScreen } from "@/screens/CompetitionTabFormScreen";

configure({ testIdAttribute: "testID" });

const STYLES: HarnessStyle[] = [
  { id: 2, name_jp: "50m自由形", name: "50m Freestyle", style: "Fr", distance: 50 },
  { id: 3, name_jp: "100m自由形", name: "100m Freestyle", style: "Fr", distance: 100 },
  { id: 5, name_jp: "200m自由形", name: "200m Freestyle", style: "Fr", distance: 200 },
];
const COMP_ID = "comp-ops27";
const today = new Date();
const FUTURE_DATE = `${today.getFullYear() + 1}-01-15`;

function entryRow(id: string, styleId: number, extra: Record<string, unknown> = {}) {
  return {
    id,
    competition_id: COMP_ID,
    user_id: TEST_USER_ID,
    style_id: styleId,
    entry_time: 30.5,
    note: null,
    is_relaying: false,
    team_id: "team-1",
    ...extra,
  };
}

/** 既存の大会を「エントリー」タブで開く。開いたときの entries = atOpen、保存の直前に取り直すと atSave */
async function openEntryForm(atOpen: unknown[], atSave: unknown[]) {
  harness.styles = STYLES;
  harness.competitionRow = {
    id: COMP_ID,
    date: FUTURE_DATE,
    end_date: null,
    title: "冬季記録会",
    place: "辰巳",
    pool_type: 0,
    note: "",
    team_id: "team-1",
    image_paths: [],
  };
  harness.routeParams = { competitionId: COMP_ID, date: FUTURE_DATE, initialTab: "entry" };
  harness.getEntriesByCompetition.mockReset();
  harness.getEntriesByCompetition.mockResolvedValueOnce(atOpen);
  harness.getEntriesByCompetition.mockResolvedValue(atSave);
  const utils = render(<CompetitionTabFormScreen />, { wrapper: createWrapper() });
  await utils.findByTestId("entry-item-tabs");
  await waitFor(() => expect(harness.getEntriesByCompetition).toHaveBeenCalledTimes(1));
  return utils;
}

async function pressSave(utils: ReturnType<typeof render>) {
  await act(async () => {
    fireEvent.click(utils.getByTestId("competition-tab-form-save"));
  });
}

beforeEach(() => {
  resetCompetitionTabFormHarness();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("OPS-27: 開いた後に管理者が足したエントリーを消さない", () => {
  it("C が何も変えずに保存しても、管理者が足した 100m自由形 は消えない (エントリーは2件のまま)", async () => {
    const utils = await openEntryForm(
      [entryRow("e-50", 2)],
      [entryRow("e-50", 2), entryRow("e-100", 3, { note: "管理者が代理で追加" })],
    );

    await pressSave(utils);

    await waitFor(() => expect(harness.navigation.goBack.mock.calls.length + harness.navigation.navigate.mock.calls.length + harness.navigation.popTo.mock.calls.length).toBeGreaterThan(0));
    expect(harness.deleteEntry).not.toHaveBeenCalledWith("e-100");
    expect(harness.deleteEntry).not.toHaveBeenCalled();
  });

  it("C が画面で 50m自由形 を外して保存すると、消えるのは 50m自由形 だけ (100m自由形 は残る)", async () => {
    const utils = await openEntryForm(
      [entryRow("e-50", 2), entryRow("e-200", 5)],
      [entryRow("e-50", 2), entryRow("e-200", 5), entryRow("e-100", 3, { note: "管理者が代理で追加" })],
    );

    // 1つ目のタブ (50m自由形) を × で外す。既存のエントリーなので確認が出る → 「削除」
    fireEvent.click(utils.getByTestId("item-tab-remove-1"));
    const calls = vi.mocked(Alert.alert).mock.calls;
    const buttons = (calls[calls.length - 1]?.[2] ?? []) as Array<{ style?: string; onPress?: () => void }>;
    act(() => buttons.find((b) => b.style === "destructive")?.onPress?.());

    await pressSave(utils);

    await waitFor(() => expect(harness.deleteEntry).toHaveBeenCalled());
    expect(harness.deleteEntry.mock.calls.map((c) => c[0])).toEqual(["e-50"]);
  });
});
