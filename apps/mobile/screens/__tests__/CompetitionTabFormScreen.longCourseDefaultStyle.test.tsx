/**
 * CompetitionTabFormScreen — 長水路の既定の種目 (2026-12-17、ユーザーの指示)
 *
 * 回帰テストのケース外で見つかった不具合: 長水路の大会で、新しい行の既定が種目一覧の先頭 (25m 自由形) になり、
 * 長水路では行わない種目が選ばれたまま保存できた。
 *   - 新しい行の既定は 50m 自由形 (水路によらず)。50m 自由形が無ければ、その水路で選べる最初の種目
 *     (web の findDefaultStyleId と同じ規則)
 *   - 既存の長水路の大会 (種目の取得より後に長水路と決まる) では、何も入力していない新しい行だけ差し替える。
 *     保存済みの行は書き換えない
 *   - 新規の大会で何も入れずに長水路へ変えても、既定の行は長水路で行う種目なので水路の確認は出ない。
 *     25m 種目を実際に選んだ行があれば確認が出る (今の確認の動きは変えていない)
 *   - 保存時、長水路で行わない種目の新しい行があれば止めて forms.competition.longCourseStyleInvalid を出す。
 *     保存済みの既存行は止めない
 *
 * 種目の id は styles マスター・shared の isStyleValidForPool と同じ
 * (1 = 25m 自由形、2 = 50m 自由形、3 = 100m 自由形、8 = 25m 平泳ぎ、20 = 100m 個人メドレー)。
 * モックは competitionTabFormScreenHarness が持つ (StyleChipSelector は水路で候補を絞らず全部出す)。
 */
import "./competitionTabFormScreenHarness";
import React from "react";
import { act, configure, fireEvent, render, waitFor } from "@testing-library/react";
import { Alert } from "react-native";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ja from "@apps/shared/messages/ja.json";
import {
  createWrapper,
  harness,
  resetCompetitionTabFormHarness,
  TEST_USER_ID,
  wasShown,
  type HarnessStyle,
} from "./competitionTabFormScreenHarness";
import { CompetitionTabFormScreen } from "@/screens/CompetitionTabFormScreen";

configure({ testIdAttribute: "testID" });

const FR25: HarnessStyle = { id: 1, name_jp: "25m自由形", name: "25m Freestyle", style: "Fr", distance: 25 };
const FR50: HarnessStyle = { id: 2, name_jp: "50m自由形", name: "50m Freestyle", style: "Fr", distance: 50 };
const FR100: HarnessStyle = { id: 3, name_jp: "100m自由形", name: "100m Freestyle", style: "Fr", distance: 100 };
const BR25: HarnessStyle = { id: 8, name_jp: "25m平泳ぎ", name: "25m Breaststroke", style: "Br", distance: 25 };
const IM100: HarnessStyle = { id: 20, name_jp: "100m個人メドレー", name: "100m IM", style: "IM", distance: 100 };

/** いつもの一覧 (先頭は 25m 自由形、50m 自由形は 2 番目) */
const STANDARD = [FR25, FR50, FR100, IM100];
/** 50m 自由形が無い一覧 (先頭から 25m 自由形・25m 平泳ぎ・100m 個人メドレー・100m 自由形) */
const NO_FR50 = [FR25, BR25, IM100, FR100];

const COMP_ID = "comp-long";
const FUTURE_DATE = "2099-06-01";
const PAST_DATE = "2026-11-30";
const LONG_INVALID = ja.forms.competition.longCourseStyleInvalid;
const form = (ja as unknown as { competition: { form: Record<string, string> } }).competition.form;
const confirmPrefix = ja.forms.competition.poolChangeClearStylesConfirm.split("{count}")[0]!;

type Utils = ReturnType<typeof render>;
const current = (utils: Utils, prefix: "entry" | "record") =>
  utils.getByTestId(`${prefix}-style-1-current`).textContent;
const poolConfirmCalls = () =>
  vi.mocked(Alert.alert).mock.calls.filter((c) => typeof c[1] === "string" && c[1].startsWith(confirmPrefix));

function competitionRow(poolType: number, date: string) {
  return {
    id: COMP_ID,
    date,
    end_date: null,
    title: "冬季記録会",
    place: "辰巳",
    pool_type: poolType,
    note: "",
    team_id: null,
    image_paths: [],
  };
}

/** 新規の大会 (未来の日付) をエントリータブで開く */
async function renderNew(styles: HarnessStyle[]): Promise<Utils> {
  harness.styles = styles;
  harness.routeParams = { date: FUTURE_DATE, initialTab: "entry" };
  const utils = render(<CompetitionTabFormScreen />, { wrapper: createWrapper() });
  await waitFor(() => expect(current(utils, "entry")).not.toBe(""));
  return utils;
}

/** 既存の大会を開く (未来ならエントリータブ、過去なら記録タブ) */
async function renderExisting(styles: HarnessStyle[], poolType: number, tab: "entry" | "record"): Promise<Utils> {
  harness.styles = styles;
  const date = tab === "entry" ? FUTURE_DATE : PAST_DATE;
  harness.competitionRow = competitionRow(poolType, date);
  harness.routeParams = { competitionId: COMP_ID, date, initialTab: tab };
  const utils = render(<CompetitionTabFormScreen />, { wrapper: createWrapper() });
  await waitFor(() => expect(utils.getByTestId(`${tab}-style-1-option-${styles[0]!.id}`)).toBeTruthy());
  return utils;
}

async function save(utils: Utils) {
  await act(async () => {
    fireEvent.click(utils.getByTestId("competition-tab-form-save"));
  });
}

beforeEach(() => {
  resetCompetitionTabFormHarness();
  vi.mocked(Alert.alert).mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("新しい行の既定の種目", () => {
  it("50m 自由形があれば、一覧の先頭 (25m 自由形) ではなく 50m 自由形が既定 (短水路の新規の大会)", async () => {
    const utils = await renderNew(STANDARD);
    expect(current(utils, "entry")).toBe(String(FR50.id));
  });

  it("50m 自由形が無い短水路では、短水路で選べる最初の種目 (25m 自由形)", async () => {
    const utils = await renderNew(NO_FR50);
    expect(current(utils, "entry")).toBe(String(FR25.id));
  });

  // 既存の大会を開いたときの 1 行目は未選択 (既存データが正) のまま。行を足すと新しい行に既定が入る
  async function addRow(utils: Utils, prefix: "entry" | "record") {
    fireEvent.click(utils.getByTestId("item-tab-add"));
    await waitFor(() => expect(utils.getByTestId("item-tab-2")).toBeTruthy());
    fireEvent.click(utils.getByTestId("item-tab-2"));
    await waitFor(() => expect(utils.getByTestId(`${prefix}-style-2-current`)).toBeTruthy());
    return utils.getByTestId(`${prefix}-style-2-current`).textContent;
  }

  it("既存の長水路の大会: 足したエントリー行の既定は 50m 自由形", async () => {
    const utils = await renderExisting(STANDARD, 1, "entry");
    expect(await addRow(utils, "entry")).toBe(String(FR50.id));
  });

  it("既存の長水路の大会: 50m 自由形が無ければ、足した行の既定は長水路で選べる最初の種目 (100m 自由形)。25m・100m 個人メドレーにはならない", async () => {
    const utils = await renderExisting(NO_FR50, 1, "entry");
    expect(await addRow(utils, "entry")).toBe(String(FR100.id));
  });

  it("既存の長水路の大会の記録行も同じ (50m 自由形が無ければ 100m 自由形)", async () => {
    const utils = await renderExisting(NO_FR50, 1, "record");
    expect(await addRow(utils, "record")).toBe(String(FR100.id));
  });

  it("対照: 既存の短水路の大会で 50m 自由形が無ければ、足した行の既定は短水路で選べる最初の種目 (25m 自由形)", async () => {
    const utils = await renderExisting(NO_FR50, 0, "entry");
    expect(await addRow(utils, "entry")).toBe(String(FR25.id));
  });

  it("保存済みの行 (長水路の大会に古いデータで 25m 自由形のエントリー) は書き換えない", async () => {
    harness.getEntriesByCompetition.mockResolvedValue([
      {
        id: "entry-saved",
        competition_id: COMP_ID,
        user_id: TEST_USER_ID,
        style_id: FR25.id,
        entry_time: 15.2,
        note: null,
        is_relaying: false,
        team_id: null,
      },
    ]);
    const utils = await renderExisting(NO_FR50, 1, "entry");
    await waitFor(() => expect(utils.getAllByDisplayValue("15.20").length).toBeGreaterThan(0));
    expect(current(utils, "entry")).toBe(String(FR25.id));
  });
});

describe("長水路へ変えるときの確認 (今の動きは変えていない)", () => {
  it("新規の大会で何も入れずに長水路へ変えても、既定の行 (50m 自由形) は長水路で行う種目なので確認は出ない", async () => {
    const utils = await renderNew(STANDARD);
    fireEvent.click(utils.getByText(form.tabCompetition!));
    await waitFor(() => expect(utils.getByText(form.poolTypeLong!)).toBeTruthy());
    fireEvent.click(utils.getByText(form.poolTypeLong!));
    expect(poolConfirmCalls()).toHaveLength(0);
  });

  it("25m 自由形を実際に選んだ行があれば、長水路へ変えるときに確認が出る", async () => {
    const utils = await renderNew(STANDARD);
    fireEvent.click(utils.getByTestId(`entry-style-1-option-${FR25.id}`));
    await waitFor(() => expect(current(utils, "entry")).toBe(String(FR25.id)));
    fireEvent.click(utils.getByText(form.tabCompetition!));
    await waitFor(() => expect(utils.getByText(form.poolTypeLong!)).toBeTruthy());
    fireEvent.click(utils.getByText(form.poolTypeLong!));
    expect(poolConfirmCalls()).toHaveLength(1);
  });
});

describe("保存時の長水路の種目の確認", () => {
  it("長水路の大会で、新しいエントリー行に 25m 自由形を選んで保存すると止めて案内を出す", async () => {
    const utils = await renderExisting(STANDARD, 1, "entry");
    fireEvent.click(utils.getByTestId(`entry-style-1-option-${FR25.id}`));
    await waitFor(() => expect(current(utils, "entry")).toBe(String(FR25.id)));
    await save(utils);
    await waitFor(() => expect(wasShown(LONG_INVALID)).toBe(true));
    expect(harness.createPersonalEntry).not.toHaveBeenCalled();
  });

  it("長水路の大会で、新しいエントリー行に 100m 個人メドレーを選んで保存しても止める", async () => {
    const utils = await renderExisting(STANDARD, 1, "entry");
    fireEvent.click(utils.getByTestId(`entry-style-1-option-${IM100.id}`));
    await waitFor(() => expect(current(utils, "entry")).toBe(String(IM100.id)));
    await save(utils);
    await waitFor(() => expect(wasShown(LONG_INVALID)).toBe(true));
    expect(harness.createPersonalEntry).not.toHaveBeenCalled();
  });

  it("対照: 短水路の大会なら 25m 自由形のエントリーは保存できる", async () => {
    const utils = await renderExisting(STANDARD, 0, "entry");
    fireEvent.click(utils.getByTestId(`entry-style-1-option-${FR25.id}`));
    await waitFor(() => expect(current(utils, "entry")).toBe(String(FR25.id)));
    await save(utils);
    await waitFor(() => expect(harness.createPersonalEntry).toHaveBeenCalledTimes(1));
    expect(wasShown(LONG_INVALID)).toBe(false);
  });

  it("保存済みのエントリー行 (古いデータで長水路の 25m 自由形) は止めない", async () => {
    harness.getEntriesByCompetition.mockResolvedValue([
      {
        id: "entry-saved",
        competition_id: COMP_ID,
        user_id: TEST_USER_ID,
        style_id: FR25.id,
        entry_time: 15.2,
        note: null,
        is_relaying: false,
        team_id: null,
      },
    ]);
    const utils = await renderExisting(STANDARD, 1, "entry");
    await waitFor(() => expect(utils.getAllByDisplayValue("15.20").length).toBeGreaterThan(0));
    await save(utils);
    await waitFor(() => expect(harness.navigation.goBack.mock.calls.length + harness.updateEntry.mock.calls.length).toBeGreaterThan(0));
    expect(wasShown(LONG_INVALID)).toBe(false);
  });

  it("長水路の大会で、新しい記録行に 25m 自由形を選んで保存すると止めて案内を出す", async () => {
    const utils = await renderExisting(STANDARD, 1, "record");
    fireEvent.click(utils.getByTestId(`record-style-1-option-${FR25.id}`));
    await waitFor(() => expect(current(utils, "record")).toBe(String(FR25.id)));
    fireEvent.change(utils.getByTestId("record-time-1"), { target: { value: "13.50" } });
    fireEvent.blur(utils.getByTestId("record-time-1"));
    await save(utils);
    await waitFor(() => expect(wasShown(LONG_INVALID)).toBe(true));
    expect(harness.createRecord).not.toHaveBeenCalled();
  });

  it("保存済みの記録行 (古いデータで長水路の 25m 自由形) は止めない", async () => {
    harness.existingRecords = [
      {
        id: "rec-saved",
        user_id: TEST_USER_ID,
        competition_id: COMP_ID,
        style_id: FR25.id,
        time: 13.5,
        is_relaying: false,
        split_times: [],
        note: null,
        reaction_time: null,
        video_path: null,
        video_thumbnail_path: null,
        team_id: null,
      },
    ];
    const utils = await renderExisting(STANDARD, 1, "record");
    await waitFor(() => expect(utils.getAllByDisplayValue("13.50").length).toBeGreaterThan(0));
    expect(current(utils, "record")).toBe(String(FR25.id));
    await save(utils);
    await waitFor(() => expect(harness.updateRecord).toHaveBeenCalled());
    expect(wasShown(LONG_INVALID)).toBe(false);
  });
});
