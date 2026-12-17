/**
 * PracticeTabFormScreen — 練習タイムは「入力したタイム」だけを保存し、Free の上限 18 件も入力したタイムで数える
 * (Sprint Contract v2 D1、2026-12-14)
 *
 *   [ET-1] タイム入力画面から戻ったタイムに空欄 (time = 0) があっても、保存するのは time > 0 の行だけ
 *   [ET-2] Free で 1 メニューに入力 19 本 → 保存前に上限の文言 (forms.premium.practiceTimeLimit*) を出し、何も書き込まない
 *   [ET-3] Free で入力 18 本 + 空欄 2 マス (20 マス) は保存できる (境界)
 *   [ET-4] Premium は入力 19 本でも保存できる
 *   [ET-5] Premium の期間に入力 20 本を保存したログは、Free でもその件数までは保存し直せる (getPracticeTimeAllowance のまま)
 *
 * 既存の練習 (practiceId) を開き、5 本 × 4 セットのメニュー 1 件に、タイム入力画面 (PracticeTimeForm) から
 * 戻ったときと同じ形でタイムを渡す (usePracticeTimeStore に入れて navigation の focus を発火)。
 * モックは practiceTabFormScreenHarness が持つ。
 */
import {
  emitNavigationEvent,
  harness,
  renderPracticeTabFormScreen,
  resetPracticeTabFormHarness,
  saveButton,
} from "./practiceTabFormScreenHarness";
import { act, fireEvent, screen } from "@testing-library/react";
import { Alert } from "react-native";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { usePracticeTimeStore } from "@/stores/practiceTimeStore";
import ja from "@apps/shared/messages/ja.json";
import { formatTime, formatTimeAverage } from "@/utils/formatters";

const PRACTICE_ID = "practice-et";
const LOG_ID = "log-et-1";

/** 5 本 × 4 セット = 20 マス。entered 本だけ入力 (先頭から)、残りは空欄 (time = 0) */
function grid(entered: number): Array<{ setNumber: number; repNumber: number; time: number }> {
  return Array.from({ length: 20 }, (_, i) => ({
    setNumber: Math.floor(i / 5) + 1,
    repNumber: (i % 5) + 1,
    time: i < entered ? 30 + i : 0,
  }));
}

function existingPractice(savedTimes: Array<{ setNumber: number; repNumber: number; time: number }> = []) {
  return {
    id: PRACTICE_ID,
    user_id: "user-1",
    team_id: null,
    date: "2026-12-01",
    title: null,
    place: null,
    note: null,
    image_paths: [],
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
    practice_logs: [
      {
        id: LOG_ID,
        user_id: "user-1",
        practice_id: PRACTICE_ID,
        style: "Fr",
        swim_category: "Swim",
        distance: 50,
        rep_count: 5,
        set_count: 4,
        circle: null,
        note: "",
        video_path: null,
        video_thumbnail_path: null,
        practice_times: savedTimes.map((t, i) => ({
          id: `t-${i}`,
          set_number: t.setNumber,
          rep_number: t.repNumber,
          time: t.time,
        })),
        practice_log_tags: [],
      },
    ],
  };
}

/** タイム入力画面から戻ったときと同じ形でタイムを渡す */
function returnFromTimeForm(times: Array<{ setNumber: number; repNumber: number; time: number }>) {
  act(() => {
    usePracticeTimeStore.getState().setTimes(LOG_ID, times);
    usePracticeTimeStore.getState().setCurrentMenuId(LOG_ID);
    emitNavigationEvent("focus");
  });
}

async function save() {
  await act(async () => {
    fireEvent.click(saveButton());
    await new Promise((r) => setTimeout(r, 300));
  });
}

function savedTimes(): Array<{ time: number }> {
  expect(harness.replacePracticeTimes).toHaveBeenCalledTimes(1);
  return harness.replacePracticeTimes.mock.calls[0]![1] as Array<{ time: number }>;
}

function noticesText(): string {
  return JSON.stringify([
    ...vi.mocked(Alert.alert).mock.calls.map((c) => c.slice(0, 2)),
    ...harness.toast.error.mock.calls,
    ...harness.toast.show.mock.calls,
  ]);
}

const PREMIUM = { plan: "premium", status: "active", premiumExpiresAt: null };

beforeEach(() => {
  resetPracticeTabFormHarness();
  usePracticeTimeStore.getState().reset();
  vi.mocked(Alert.alert).mockReset();
  harness.routeParams = { practiceId: PRACTICE_ID, initialTab: "practice" };
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("練習タイムは入力したタイムだけを保存する (v2 D1)", () => {
  it("[ET-1] 20 マス中 3 本だけ入力したら、保存するのは time > 0 の 3 行だけ", async () => {
    harness.getTeamScopedPracticeById.mockResolvedValue(existingPractice());
    await renderPracticeTabFormScreen();
    returnFromTimeForm(grid(3));
    await save();

    const times = savedTimes();
    expect(times).toHaveLength(3);
    expect(times.every((t) => t.time > 0)).toBe(true);
  });

  it("[ET-2] Free で入力 19 本は、保存前に上限の文言を出し、何も書き込まない", async () => {
    harness.getTeamScopedPracticeById.mockResolvedValue(existingPractice());
    await renderPracticeTabFormScreen();
    returnFromTimeForm(grid(19));
    await save();

    expect(noticesText()).toContain("1メニューあたり18個まで");
    expect(harness.replacePracticeTimes).not.toHaveBeenCalled();
    expect(harness.updateLog).not.toHaveBeenCalled();
    expect(harness.updatePractice).not.toHaveBeenCalled();
  });

  it("[ET-3] Free で入力 18 本 + 空欄 2 マスは保存でき、18 行だけを保存する (境界)", async () => {
    harness.getTeamScopedPracticeById.mockResolvedValue(existingPractice());
    await renderPracticeTabFormScreen();
    returnFromTimeForm(grid(18));
    await save();

    expect(savedTimes()).toHaveLength(18);
    expect(noticesText()).not.toContain("1メニューあたり18個まで");
  });

  it("[ET-4] Premium は入力 19 本でも保存できる", async () => {
    harness.subscription = PREMIUM;
    harness.getTeamScopedPracticeById.mockResolvedValue(existingPractice());
    await renderPracticeTabFormScreen();
    returnFromTimeForm(grid(19));
    await save();

    expect(savedTimes()).toHaveLength(19);
  });

  it("[ET-5] Premium の期間に入力 20 本を保存したログは、Free でも 20 本のまま保存し直せる", async () => {
    harness.getTeamScopedPracticeById.mockResolvedValue(existingPractice(grid(20)));
    await renderPracticeTabFormScreen();
    // 1 本だけ値を直して戻る (件数は 20 のまま)
    returnFromTimeForm(grid(20).map((t, i) => (i === 0 ? { ...t, time: 29.5 } : t)));
    await save();

    expect(savedTimes()).toHaveLength(20);
    expect(noticesText()).not.toContain("1メニューあたり18個まで");
  });
});

// =============================================================================
// QA 指摘 [Low] (2026-12-15 の iOS 実機確認): ボタンの「タイムを編集 (N件登録済み)」の N は、
// マスの数 (本数 × セット数) ではなく入力したタイムの件数。3 本だけ入れて「20件登録済み」と出ていた
// =============================================================================
describe("「タイムを編集 (N件登録済み)」は入力したタイムの件数を出す", () => {
  const editTimesTemplate = (ja as unknown as { practice: { form: { editTimes: string } } }).practice.form.editTimes;
  const editTimes = (n: number) => editTimesTemplate.replace("{count}", String(n));
  const bodyText = () => document.body.textContent ?? "";

  beforeEach(() => {
    harness.routeParams = { practiceId: PRACTICE_ID, initialTab: "log" };
  });

  it("[ET-6] 20 マス中 3 本だけ入力して戻ると「3件登録済み」(20件ではない)", async () => {
    harness.getTeamScopedPracticeById.mockResolvedValue(existingPractice());
    await renderPracticeTabFormScreen();
    returnFromTimeForm(grid(3));

    expect(bodyText()).toContain(editTimes(3));
    expect(bodyText()).not.toContain(editTimes(20));
  });

  it("[ET-7] 古いアプリが空欄 (time = 0) も保存していたログを開いても、入力済みの件数だけを出す", async () => {
    harness.getTeamScopedPracticeById.mockResolvedValue(existingPractice(grid(5)));
    await renderPracticeTabFormScreen();
    await vi.waitFor(() => expect(bodyText()).toContain(editTimes(5)));
    expect(bodyText()).not.toContain(editTimes(20));
  });

  it("[ET-8] 境界: 18 本入力 + 空欄 2 マスは「18件登録済み」", async () => {
    harness.getTeamScopedPracticeById.mockResolvedValue(existingPractice());
    await renderPracticeTabFormScreen();
    returnFromTimeForm(grid(18));

    expect(bodyText()).toContain(editTimes(18));
    expect(bodyText()).not.toContain(editTimes(20));
  });
});

// =============================================================================
// PRA-32 (回帰テストの NG): 本数・セットを減らして保存したとき、範囲外 (表示されないマス) のタイムは保存しない
// (replacePracticeTimes が置き換えるので DB からも消える)。「N件登録済み」・セット平均・全体平均・最速も
// 表示中 (セット数 × 本数の範囲内) のタイムだけで数える
// =============================================================================
describe("本数・セットを減らしたら範囲外のタイムは保存も集計もしない (PRA-32)", () => {
  const editTimesTemplate = (ja as unknown as { practice: { form: { editTimes: string } } }).practice.form.editTimes;
  const editTimes = (n: number) => editTimesTemplate.replace("{count}", String(n));
  const bodyText = () => document.body.textContent ?? "";

  /** 5 本 × 4 セットの全 20 マスに 30.00, 31.00, … 49.00 */
  const full = () => grid(20);

  function stepperInput(testId: string): HTMLInputElement {
    const el = document.querySelector(`input[testid="${testId}"]`);
    if (!el) throw new Error(`${testId} の入力欄が見つからない`);
    return el as HTMLInputElement;
  }

  async function shrinkTo(reps: number, sets: number) {
    await act(async () => {
      fireEvent.change(stepperInput("practice-rep-count"), { target: { value: String(reps) } });
      fireEvent.change(stepperInput("practice-set-count"), { target: { value: String(sets) } });
    });
  }

  beforeEach(() => {
    harness.routeParams = { practiceId: PRACTICE_ID, initialTab: "log" };
  });

  it("5本×4セット (20件) を 2本×1セットに減らすと「2件登録済み」になる", async () => {
    harness.getTeamScopedPracticeById.mockResolvedValue(existingPractice(full()));
    await renderPracticeTabFormScreen();
    await vi.waitFor(() => expect(bodyText()).toContain(editTimes(20)));

    await shrinkTo(2, 1);
    expect(bodyText()).toContain(editTimes(2));
    expect(bodyText()).not.toContain(editTimes(20));
  });

  it("減らしたあとの全体平均・最速・セット平均は範囲内のタイム (30.00 と 31.00) だけで計算する", async () => {
    harness.getTeamScopedPracticeById.mockResolvedValue(existingPractice(full()));
    await renderPracticeTabFormScreen();
    await vi.waitFor(() => expect(bodyText()).toContain(editTimes(20)));
    // 減らす前の全体平均 (30〜49 の平均 = 39.5)
    expect(bodyText()).toContain(formatTimeAverage(39.5));

    await shrinkTo(2, 1);
    // 全体平均・セット平均とも (30 + 31) / 2 = 30.5。範囲外の 32〜49 を含めた 39.5 は出ない
    expect(screen.getAllByText(formatTimeAverage(30.5)).length).toBeGreaterThanOrEqual(2);
    expect(bodyText()).not.toContain(formatTimeAverage(39.5));
    // 範囲外のタイム (例: 2セット目 1本目の 35.00、最後の 49.00) は表に出ない
    expect(bodyText()).not.toContain(formatTime(35));
    expect(bodyText()).not.toContain(formatTime(49));
  });

  it("減らして保存すると、範囲内の 2 件だけを replacePracticeTimes に渡す (範囲外は DB からも消える)", async () => {
    harness.subscription = PREMIUM; // 20 件の保存済みログを Free の上限と関係なく扱う
    harness.getTeamScopedPracticeById.mockResolvedValue(existingPractice(full()));
    await renderPracticeTabFormScreen();
    await vi.waitFor(() => expect(bodyText()).toContain(editTimes(20)));

    await shrinkTo(2, 1);
    await save();

    const times = harness.replacePracticeTimes.mock.calls[0]![1] as Array<{
      set_number: number;
      rep_number: number;
      time: number;
    }>;
    expect(harness.replacePracticeTimes.mock.calls[0]![0]).toBe(LOG_ID);
    expect(times.map((t) => [t.set_number, t.rep_number, t.time])).toEqual([
      [1, 1, 30],
      [1, 2, 31],
    ]);
  });

  it("減らしてから「タイムを編集」で開くタイム入力にも、範囲内のタイムだけを渡す", async () => {
    harness.getTeamScopedPracticeById.mockResolvedValue(existingPractice(full()));
    await renderPracticeTabFormScreen();
    await vi.waitFor(() => expect(bodyText()).toContain(editTimes(20)));

    await shrinkTo(2, 1);
    fireEvent.click(screen.getByText(editTimes(2)));
    const [route, params] = harness.navigate.mock.calls.at(-1)! as [
      string,
      { setCount: number; repCount: number; initialTimes: Array<{ setNumber: number; repNumber: number }> },
    ];
    expect(route).toBe("PracticeTimeForm");
    expect(params.setCount).toBe(1);
    expect(params.repCount).toBe(2);
    expect(params.initialTimes.map((t) => [t.setNumber, t.repNumber])).toEqual([
      [1, 1],
      [1, 2],
    ]);
  });

  it("増やした (2本×1セット → 5本×4セット) 場合は、元のタイムが範囲に戻ってそのまま数える", async () => {
    harness.getTeamScopedPracticeById.mockResolvedValue(existingPractice(full()));
    await renderPracticeTabFormScreen();
    await vi.waitFor(() => expect(bodyText()).toContain(editTimes(20)));

    await shrinkTo(2, 1);
    await shrinkTo(5, 4);
    expect(bodyText()).toContain(editTimes(20));
  });
});

// =============================================================================
// PRA-31 (回帰テストの NG): タイム画面で変えた値をフォームごと破棄したあと、同じ練習を開き直して
// 「タイムを編集」→「キャンセル」しても、破棄した値がフォームに戻らない。
// 実装の作り: タイム画面を開く前にその練習記録のストアの値を空にし、戻ってフォームに反映したあとも空にする
// =============================================================================
describe("破棄したタイムがキャンセルで戻らない (PRA-31)", () => {
  const editTimesTemplate = (ja as unknown as { practice: { form: { editTimes: string } } }).practice.form.editTimes;
  const editTimes = (n: number) => editTimesTemplate.replace("{count}", String(n));
  const bodyText = () => document.body.textContent ?? "";
  /** DB に保存済み: 3 本 (30.00 / 31.00 / 32.00) */
  const saved = () => grid(3);
  /** タイム画面で変えた値 (1本目を 1:39.00 に) */
  const changed = () => grid(3).map((t, i) => (i === 0 ? { ...t, time: 99 } : t));

  beforeEach(() => {
    harness.routeParams = { practiceId: PRACTICE_ID, initialTab: "log" };
  });

  async function openTimeForm(count: number) {
    await vi.waitFor(() => expect(bodyText()).toContain(editTimes(count)));
    fireEvent.click(screen.getByText(editTimes(count)));
    expect(harness.navigate).toHaveBeenLastCalledWith("PracticeTimeForm", expect.anything());
  }

  /** タイム画面で「保存」して戻る (ストアに値を入れて focus) */
  function saveOnTimeFormAndReturn(times: Array<{ setNumber: number; repNumber: number; time: number }>) {
    act(() => {
      usePracticeTimeStore.getState().setTimes(LOG_ID, times);
      emitNavigationEvent("focus");
    });
  }

  /** タイム画面で「キャンセル」して戻る (ストアには何も書かずに focus) */
  function cancelOnTimeFormAndReturn() {
    act(() => {
      emitNavigationEvent("focus");
    });
  }

  it("タイム画面で変えた値をフォームに反映したら、ストアのその練習記録の値は空になる", async () => {
    harness.getTeamScopedPracticeById.mockResolvedValue(existingPractice(saved()));
    await renderPracticeTabFormScreen();
    await openTimeForm(3);
    saveOnTimeFormAndReturn(changed());

    expect(bodyText()).toContain(formatTime(99));
    expect(usePracticeTimeStore.getState().getTimes(LOG_ID)).toEqual([]);
    expect(usePracticeTimeStore.getState().currentMenuId).toBeNull();
  });

  it("変えた値をフォームごと破棄 → 開き直して「タイムを編集」→「キャンセル」: 保存済みの値のまま (破棄した 1:39.00 は戻らない)", async () => {
    harness.getTeamScopedPracticeById.mockResolvedValue(existingPractice(saved()));
    const first = await renderPracticeTabFormScreen();
    await openTimeForm(3);
    saveOnTimeFormAndReturn(changed());
    expect(bodyText()).toContain(formatTime(99));
    // フォームごと破棄 (保存せずに閉じる)
    first.unmount();
    harness.navigationListeners.clear();

    await renderPracticeTabFormScreen();
    await openTimeForm(3);
    cancelOnTimeFormAndReturn();

    expect(bodyText()).toContain(formatTime(30));
    expect(bodyText()).not.toContain(formatTime(99));
  });

  it("ストアに前の値が残っていても、「タイムを編集」→「キャンセル」でフォームに戻らない (開く前に空にする)", async () => {
    harness.getTeamScopedPracticeById.mockResolvedValue(existingPractice(saved()));
    await renderPracticeTabFormScreen();
    // 前に開いたタイム画面で保存した値が、何らかの理由でストアに残っている
    act(() => {
      usePracticeTimeStore.getState().setTimes(LOG_ID, changed());
    });

    await openTimeForm(3);
    cancelOnTimeFormAndReturn();

    expect(bodyText()).toContain(formatTime(30));
    expect(bodyText()).not.toContain(formatTime(99));
  });
});
