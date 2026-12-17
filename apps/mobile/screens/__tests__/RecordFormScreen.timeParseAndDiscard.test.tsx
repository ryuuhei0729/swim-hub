// =============================================================================
// RecordFormScreen.timeParseAndDiscard.test.tsx
// =============================================================================
//
// CMP-40 (回帰テストの NG): 一括入力の記録の編集画面 (RecordFormScreen) で、
//   - タイムを大会フォームと同じパーサ (parseTimeFlexible) で解釈する
//     「1.23.45」→ 1:23.45、「31-2」→ 31.20。解釈できない形式は大会フォームと同じ形式エラーの文言
//   - 変更したまま「キャンセル」・戻ると破棄の確認 (common.discardTitle) が出る。変更なしなら出ない
//
// 戻る操作は react-navigation の usePreventRemove が止める。実物は goBack を呼んだ時点の
// preventRemove の値で止めるかどうかを決めるので、goBack のモックが呼ばれた時点で attemptLeave() を
// 呼んで再現する (クリック後の再描画を待ってから判定すると、変更なしのキャンセルで reset() した
// 後の空のフォームを「変更あり」と読んでしまう)。

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Alert } from "react-native";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useRecordStore } from "@/stores/recordStore";
import { attemptLeave, createWrapper, harness, resetRecordFormHarness } from "./recordFormScreenHarness";
import { RecordFormScreen } from "../RecordFormScreen";

const style = { id: 2, name_jp: "50m自由形", name: "50m Freestyle", style: "Fr", distance: 50 };

// 一括入力の記録 (大会に紐付かない)
const bulkRecord = {
  id: "record-1",
  user_id: "user-1",
  competition_id: null,
  style_id: 2,
  time: 30.5,
  note: null,
  is_relaying: false,
  reaction_time: null,
  pool_type: 0,
  created_at: "2026-07-01T00:00:00Z",
  updated_at: "2026-07-01T00:00:00Z",
  competition: null,
  style,
  split_times: [],
};

const DISCARD_TITLE = "入力内容が保存されていません";
const TIME_FORMAT_INVALID = "タイムの形式が正しくありません（例: 1:23.45 または 31-2）";

/** メインのタイム欄 (スプリットにも同じ placeholder があるので先頭を取る) */
const timeInput = () => screen.getAllByPlaceholderText("2.00.00")[0] as HTMLInputElement;

async function renderLoaded() {
  render(<RecordFormScreen />, { wrapper: createWrapper() });
  // 読み込み完了 (記録のタイム 30.50 が欄に入る) を待つ
  await waitFor(() => expect(timeInput().value).not.toBe(""));
}

/** goBack が呼ばれた時点で画面を外そうとした結果 (true = usePreventRemove が止めた) */
let leaveBlockedAtGoBack: boolean[] = [];

function typeTime(text: string) {
  fireEvent.change(timeInput(), { target: { value: text } });
  fireEvent.blur(timeInput());
}

describe("RecordFormScreen — タイムを大会フォームと同じパーサで解釈する (CMP-40)", () => {
  beforeEach(() => {
    vi.mocked(Alert.alert).mockClear();
    useRecordStore.getState().reset();
    resetRecordFormHarness();
    harness.records = [bulkRecord];
    harness.competitions = [];
    harness.routeParams.recordId = "record-1";
    harness.getStyles.mockResolvedValue([style]);
    harness.getAccessToken.mockResolvedValue("test-access-token");
    harness.updateMutateAsync.mockReset().mockResolvedValue({ id: "record-1" });
    harness.replaceSplitTimesMutateAsync.mockReset().mockResolvedValue([]);
    harness.goBack.mockClear();
    harness.dispatch.mockClear();
  });

  it("「1.23.45」と入れると 1:23.45 と解釈され、保存すると 83.45 秒で更新される", async () => {
    await renderLoaded();
    typeTime("1.23.45");

    await waitFor(() => expect(timeInput().value).toBe("1:23.45"));
    expect(screen.queryByText(TIME_FORMAT_INVALID)).toBeNull();

    fireEvent.click(screen.getByText("保存"));
    await waitFor(() => expect(harness.updateMutateAsync).toHaveBeenCalledTimes(1));
    expect(harness.updateMutateAsync.mock.calls[0]![0].updates.time).toBeCloseTo(83.45, 5);
  });

  it("「31-2」と入れると 31.20 と解釈され、保存すると 31.2 秒で更新される", async () => {
    await renderLoaded();
    typeTime("31-2");

    await waitFor(() => expect(timeInput().value).toBe("31.20"));
    fireEvent.click(screen.getByText("保存"));
    await waitFor(() => expect(harness.updateMutateAsync).toHaveBeenCalledTimes(1));
    expect(harness.updateMutateAsync.mock.calls[0]![0].updates.time).toBeCloseTo(31.2, 5);
  });

  it("解釈できない形式 (「1:2:3:4」) では大会フォームと同じ形式エラーの文言が出て、保存されない", async () => {
    await renderLoaded();
    typeTime("1:2:3:4");

    expect(await screen.findByText(TIME_FORMAT_INVALID)).toBeDefined();
    fireEvent.click(screen.getByText("保存"));
    // 保存は呼ばれない (少し待っても呼ばれていない)
    await new Promise((r) => setTimeout(r, 50));
    expect(harness.updateMutateAsync).not.toHaveBeenCalled();
  });
});

describe("RecordFormScreen — 未保存の変更の破棄確認 (CMP-40)", () => {
  beforeEach(() => {
    vi.mocked(Alert.alert).mockClear();
    useRecordStore.getState().reset();
    resetRecordFormHarness();
    harness.records = [bulkRecord];
    harness.competitions = [];
    harness.routeParams.recordId = "record-1";
    harness.getStyles.mockResolvedValue([style]);
    harness.getAccessToken.mockResolvedValue("test-access-token");
    harness.updateMutateAsync.mockReset().mockResolvedValue({ id: "record-1" });
    harness.replaceSplitTimesMutateAsync.mockReset().mockResolvedValue([]);
    harness.goBack.mockReset().mockImplementation(() => {
      leaveBlockedAtGoBack.push(attemptLeave());
    });
    harness.dispatch.mockClear();
    leaveBlockedAtGoBack = [];
  });

  it("タイムを変えたまま「キャンセル」で戻ろうとすると、破棄の確認が出る。「破棄」を押すと戻る", async () => {
    await renderLoaded();
    typeTime("29.99");
    await waitFor(() => expect(timeInput().value).toBe("29.99"));

    fireEvent.click(screen.getByText("キャンセル"));
    // goBack は usePreventRemove に止められ、確認が出る
    expect(leaveBlockedAtGoBack).toEqual([true]);
    const calls = vi.mocked(Alert.alert).mock.calls;
    expect(calls).toHaveLength(1);
    expect(calls[0]![0]).toBe(DISCARD_TITLE);
    expect(harness.dispatch).not.toHaveBeenCalled();

    // 「破棄」を押すと止めていた戻る操作をそのまま実行する
    const buttons = (calls[0]![2] ?? []) as Array<{ text?: string; onPress?: () => void }>;
    buttons.find((b) => b.text === "破棄")?.onPress?.();
    expect(harness.dispatch).toHaveBeenCalledWith({ type: "GO_BACK" });
    expect(harness.updateMutateAsync).not.toHaveBeenCalled();
  });

  it("確認で「キャンセル」を押すと画面に残り、入力したタイムもそのまま", async () => {
    await renderLoaded();
    typeTime("29.99");
    await waitFor(() => expect(timeInput().value).toBe("29.99"));

    expect(attemptLeave()).toBe(true);
    const buttons = (vi.mocked(Alert.alert).mock.calls[0]![2] ?? []) as Array<{
      text?: string;
      style?: string;
      onPress?: () => void;
    }>;
    buttons.find((b) => b.style === "cancel")?.onPress?.();
    expect(harness.dispatch).not.toHaveBeenCalled();
    expect(timeInput().value).toBe("29.99");
  });

  it("何も変えずに「キャンセル」・戻るでは確認が出ない", async () => {
    await renderLoaded();

    fireEvent.click(screen.getByText("キャンセル"));
    expect(leaveBlockedAtGoBack).toEqual([false]);
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  it("変更して保存したあとは確認が出ずに戻る", async () => {
    await renderLoaded();
    typeTime("29.99");
    await waitFor(() => expect(timeInput().value).toBe("29.99"));

    fireEvent.click(screen.getByText("保存"));
    await waitFor(() => expect(harness.goBack).toHaveBeenCalledTimes(1));
    expect(leaveBlockedAtGoBack).toEqual([false]);
    expect(Alert.alert).not.toHaveBeenCalled();
  });
});
