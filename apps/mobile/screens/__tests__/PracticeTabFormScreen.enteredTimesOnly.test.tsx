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
import { act, fireEvent } from "@testing-library/react";
import { Alert } from "react-native";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { usePracticeTimeStore } from "@/stores/practiceTimeStore";
import ja from "@apps/shared/messages/ja.json";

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
