/**
 * CompetitionTabFormScreen — 本人の大会フォームの記録の保存で、開いた後に作られた同じ大会・同じ種目の自分の記録があれば
 * 2件目を作らずにその記録を更新する (Sprint Contract fix5 v2 D5 / OPS-32)
 *
 * 背景: 管理者がチームの大会記録を代理で入れた後 (または本人が別の端末で入れた後) に、本人が先に開いていた大会フォームで
 * 同じ種目の記録を保存すると、同じ人・同じ種目の記録が2件になっていた。
 *
 * harness の RecordAPI.getRecords は harness.existingRecords をその時点の値で返す。開いたときは空、保存の直前に
 * 管理者の記録がある状態にして、createRecord / updateRecord の呼び方を見る。
 */
import "./competitionTabFormScreenHarness";
import React from "react";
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
  { id: 4, name_jp: "100m背泳ぎ", name: "100m Backstroke", style: "Ba", distance: 100 },
];
const COMP_ID = "comp-own";
const PAST_DATE = "2026-11-30";

function recordRow(id: string, styleId: number, extra: Record<string, unknown> = {}) {
  return {
    id,
    user_id: TEST_USER_ID,
    competition_id: COMP_ID,
    style_id: styleId,
    time: 65.0,
    is_relaying: false,
    split_times: [],
    note: null,
    reaction_time: null,
    video_path: null,
    video_thumbnail_path: null,
    team_id: "team-1",
    created_at: "2026-12-17T09:00:00+09:00",
    ...extra,
  };
}

/** 既存の大会 (記録なし) を記録タブで開き、100m自由形 に 1:02.00 を入れて、保存の直前の DB を atSave にして保存する */
async function saveNewRecordWith(atSave: unknown[]) {
  harness.styles = STYLES;
  harness.competitionRow = {
    id: COMP_ID,
    date: PAST_DATE,
    end_date: null,
    title: "冬季記録会",
    place: "辰巳",
    pool_type: 0,
    note: "",
    team_id: "team-1",
    image_paths: [],
  };
  harness.existingRecords = [];
  harness.routeParams = { competitionId: COMP_ID, date: PAST_DATE, initialTab: "record" };
  const utils = render(<CompetitionTabFormScreen />, { wrapper: createWrapper() });
  await waitFor(() => expect(utils.getByTestId("record-time-1")).toBeTruthy());

  fireEvent.click(utils.getByTestId("record-style-1-option-3"));
  fireEvent.change(utils.getByTestId("record-time-1"), { target: { value: "1:02.00" } });
  fireEvent.blur(utils.getByTestId("record-time-1"));

  // 開いた後に、管理者の代理入力などで記録が作られた
  harness.existingRecords = atSave;
  await act(async () => {
    fireEvent.click(utils.getByTestId("competition-tab-form-save"));
  });
  return utils;
}

beforeEach(() => {
  resetCompetitionTabFormHarness();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("OPS-32 (本人の大会フォーム): 開いた後に作られた同じ種目の記録を更新する", () => {
  it("同じ大会・同じ種目の自分の記録があれば、createRecord せずにその記録を 1:02.00 に更新する", async () => {
    await saveNewRecordWith([recordRow("rec-by-admin", 3)]);

    await waitFor(() =>
      expect(harness.updateRecord).toHaveBeenCalledWith(
        expect.objectContaining({ id: "rec-by-admin", updates: expect.objectContaining({ style_id: 3, time: 62 }) }),
      ),
    );
    expect(harness.createRecord).not.toHaveBeenCalled();
    // フォームの行にスプリットが無いので、割り当てた記録 (管理者が入れた) のスプリットは置き換えない (消さない)
    expect(harness.replaceSplitTimes).not.toHaveBeenCalledWith(expect.objectContaining({ recordId: "rec-by-admin" }));
  });

  it("別の種目の記録・別の大会の記録しか無ければ、今までどおり新しく作る", async () => {
    await saveNewRecordWith([recordRow("rec-other-style", 4), recordRow("rec-other-comp", 3, { competition_id: "comp-other" })]);

    await waitFor(() => expect(harness.createRecord).toHaveBeenCalledTimes(1));
    expect(harness.createRecord).toHaveBeenCalledWith(expect.objectContaining({ style_id: 3, time: 62 }));
    const updatedIds = harness.updateRecord.mock.calls.map(([arg]) => (arg as { id: string }).id);
    expect(updatedIds).not.toContain("rec-other-style");
    expect(updatedIds).not.toContain("rec-other-comp");
  });

  it("同じ大会・同じ種目でもリレーの脚の記録 (relay_record_legs にある) は割り当てず、新しく作る (脚の記録は書き換えない)", async () => {
    harness.relayLegRecordIds = ["rec-leg"];
    await saveNewRecordWith([recordRow("rec-leg", 3, { is_relaying: true, time: 27.5 })]);

    await waitFor(() => expect(harness.createRecord).toHaveBeenCalledTimes(1));
    expect(harness.createRecord).toHaveBeenCalledWith(expect.objectContaining({ style_id: 3, time: 62 }));
    const updatedIds = harness.updateRecord.mock.calls.map(([arg]) => (arg as { id: string }).id);
    expect(updatedIds).not.toContain("rec-leg");
  });
});

// =============================================================================
// reviewer 指摘 (2026-12-17 Low): 前回の保存で応答だけ失われた行の記録 (行ごとに採番した id で DB にある) を、
// 別の行が「開いた後に作られた記録」と取り違えて割り当てない
// =============================================================================
describe("保存し直し: 応答だけ失われた行の記録を別の行に割り当てない", () => {
  const NETWORK_ERROR = Object.assign(new Error("TypeError: Network request failed"), { code: "" });
  const PK_CONFLICT = { code: "23505", message: 'duplicate key value violates unique constraint "records_pkey"' };

  it("同じ種目の新規行 A・B で、前回は B だけ送られて応答が失われた。A を埋めて保存し直すと、2行は2件の記録のまま", async () => {
    harness.styles = STYLES;
    harness.competitionRow = {
      id: COMP_ID, date: PAST_DATE, end_date: null, title: "冬季記録会", place: "辰巳",
      pool_type: 0, note: "", team_id: "team-1", image_paths: [],
    };
    harness.existingRecords = [];
    harness.routeParams = { competitionId: COMP_ID, date: PAST_DATE, initialTab: "record" };

    // DB (harness.existingRecords) を持つ createRecord: 同じ id がもうあれば主キー重複、あれば作る。
    // 1回目の保存の B だけは「サーバーには届いたが応答が失われた」
    let loseNextResponse = true;
    harness.createRecord.mockImplementation(async (data: Record<string, unknown>) => {
      if ((harness.existingRecords as Array<{ id: string }>).some((r) => r.id === data.id)) throw PK_CONFLICT;
      harness.existingRecords = [...harness.existingRecords, recordRow(String(data.id), Number(data.style_id), { time: data.time })];
      if (loseNextResponse) {
        loseNextResponse = false;
        throw NETWORK_ERROR;
      }
      return { ...data };
    });
    harness.updateRecord.mockImplementation(async ({ id, updates }: { id: string; updates: Record<string, unknown> }) => {
      harness.existingRecords = (harness.existingRecords as Array<Record<string, unknown>>).map((r) =>
        r.id === id ? { ...r, ...updates } : r,
      );
      return { id };
    });

    const utils = render(<CompetitionTabFormScreen />, { wrapper: createWrapper() });
    await waitFor(() => expect(utils.getByTestId("record-time-1")).toBeTruthy());
    // 行 A (1行目) は種目だけ選んでタイムは空のまま。行 B (2行目) を足して 100m自由形 1:03.00
    fireEvent.click(utils.getByTestId("record-style-1-option-3"));
    fireEvent.click(utils.getByTestId("item-tab-add"));
    await waitFor(() => expect(utils.getByTestId("record-time-2")).toBeTruthy());
    fireEvent.click(utils.getByTestId("record-style-2-option-3"));
    fireEvent.change(utils.getByTestId("record-time-2"), { target: { value: "1:03.00" } });
    fireEvent.blur(utils.getByTestId("record-time-2"));

    // 1回目の保存: B だけが送られ、応答が失われる (DB には B の記録がある)
    await act(async () => {
      fireEvent.click(utils.getByTestId("competition-tab-form-save"));
    });
    await waitFor(() => expect(harness.createRecord).toHaveBeenCalledTimes(1));
    const bDraftId = String((harness.createRecord.mock.calls[0]![0] as { id: string }).id);
    expect(harness.existingRecords).toHaveLength(1);

    // A を埋めて (100m自由形 1:02.00) 保存し直す
    fireEvent.click(utils.getByTestId("item-tab-1"));
    await waitFor(() => expect(utils.getByTestId("record-time-1")).toBeTruthy());
    fireEvent.change(utils.getByTestId("record-time-1"), { target: { value: "1:02.00" } });
    fireEvent.blur(utils.getByTestId("record-time-1"));
    await act(async () => {
      fireEvent.click(utils.getByTestId("competition-tab-form-save"));
    });

    await waitFor(() => expect((harness.existingRecords as unknown[]).length).toBe(2));
    const records = harness.existingRecords as Array<{ id: string; time: number }>;
    // B の記録は B のタイムのまま。A は B の記録を書き換えず、別の記録になる
    expect(records.find((r) => r.id === bDraftId)?.time).toBe(63);
    expect(records.filter((r) => r.id !== bDraftId).map((r) => r.time)).toEqual([62]);
    expect(harness.updateRecord).not.toHaveBeenCalledWith(
      expect.objectContaining({ id: bDraftId, updates: expect.objectContaining({ time: 62 }) }),
    );
  });
});
