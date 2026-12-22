/**
 * CompetitionTabFormScreen × SwimHub Timer の受け渡し
 * Sprint Contract timer-handoff §2 A3・A5・A6・A7・A8 / 成功条件 12・14・15・16・17・19・20・21・23
 *
 * 画面に渡す route params (A2 の大会選択画面・A7 の着地から):
 *   timerHandoffId       反映する受け渡しの id (状態 ok を確認済み)
 *   timerDraftRequestId  この requestId の下書き (#53) からフォームを復元する
 *
 * 受け渡しデータの取得と consume は @/lib/timerHandoff/api をハーネスで差し替える。
 * 純関数 (変換・上限・下書きの寿命) の境界は lib/timerHandoff/__tests__ と utils/__tests__ が持つので、
 * ここでは「画面に入る・保存で正しい経路に乗る・#53 で入力が残る」だけを見る。
 */

import "./competitionTabFormScreenHarness";
import AsyncStorage from "@react-native-async-storage/async-storage";
import React from "react";
import { Platform } from "react-native";
import { act, configure, fireEvent, render, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ja from "@apps/shared/messages/ja.json";
import {
  PREMIUM_SUBSCRIPTION,
  createWrapper,
  harness,
  resetCompetitionTabFormHarness,
  closeWithoutSaving,
  setAuth,
  simulateAppKill,
  updateAuth,
  wasShown,
  type HarnessStyle,
} from "./competitionTabFormScreenHarness";
import { CompetitionTabFormScreen } from "@/screens/CompetitionTabFormScreen";
import { COMPETITION_FORM_DRAFT_KEY } from "@/lib/timerHandoff/competitionFormDraft";
import type { TimerHandoff } from "@/lib/timerHandoff/applyTimerHandoff";

configure({ testIdAttribute: "testID" });

// ---------------------------------------------------------------------------
// フィクスチャ
// ---------------------------------------------------------------------------
const STYLES: HarnessStyle[] = [
  { id: 2, name_jp: "50m自由形", name: "50m Freestyle", style: "Fr", distance: 50 },
  { id: 3, name_jp: "100m自由形", name: "100m Freestyle", style: "Fr", distance: 100 },
  { id: 4, name_jp: "100m背泳ぎ", name: "100m Backstroke", style: "Ba", distance: 100 },
  { id: 5, name_jp: "200m自由形", name: "200m Freestyle", style: "Fr", distance: 200 },
];
const HANDOFF_ID = "3f2b8c1e-5d4a-4e6f-9a7b-1c2d3e4f5a6b";
const COMP_ID = "comp-1";
const PAST_DATE = "2026-11-30";

function handoff(over: Partial<TimerHandoff> = {}): TimerHandoff {
  return {
    id: HANDOFF_ID,
    race_distance: 100,
    finish_time: 83.45,
    splits: [
      { distance: 25, split_time: 18.01, memo: "浮き上がり良" },
      { distance: 50, split_time: 39.12, memo: "" },
      { distance: 75, split_time: 61.3, memo: "" },
    ],
    finish_memo: "ラスト失速",
    video_path: `videos/user-1/timer-handoff/${HANDOFF_ID}.mp4`,
    video_thumbnail_path: `thumbnails/user-1/timer-handoff/${HANDOFF_ID}.jpg`,
    ...over,
  };
}

const EXISTING_RECORD = {
  id: "r1",
  competition_id: COMP_ID,
  style_id: 2,
  time: 29,
  is_relaying: false,
  split_times: [],
  note: null,
  reaction_time: null,
  video_path: null,
  video_thumbnail_path: null,
};

function jaText(key: string, vars: Record<string, string | number> = {}): string {
  let cur: unknown = ja;
  for (const part of key.split(".")) cur = (cur as Record<string, unknown> | undefined)?.[part];
  if (typeof cur !== "string") throw new Error(`ja.json に ${key} がありません (実装が足す文言)`);
  return cur.replace(/\{(\w+)\}/g, (m, name: string) => (name in vars ? String(vars[name]) : m));
}

const memoPlaceholder = () => jaText("recordMobile.form.memoPlaceholder");

type Utils = ReturnType<typeof render>;

function renderScreen(): Utils {
  return render(<CompetitionTabFormScreen />, { wrapper: createWrapper() });
}

/** 新しい大会として入力 (#51): 受け渡しが反映されるまで待つ */
async function renderNewCompetitionWithHandoff(h: TimerHandoff = handoff()): Promise<Utils> {
  harness.fetchTimerHandoff.mockResolvedValue(h);
  harness.competitionRow = { pool_type: 0 };
  harness.routeParams = { date: PAST_DATE, initialTab: "record", timerHandoffId: h.id };
  const utils = renderScreen();
  await waitFor(() => expect((utils.getByTestId("record-time-1") as HTMLInputElement).value).not.toBe(""));
  return utils;
}

/** 既存の大会 (記録 r1 あり) を開く */
function existingCompetitionParams(extra: Record<string, unknown> = {}) {
  harness.competitionRow = {
    id: COMP_ID,
    date: PAST_DATE,
    end_date: null,
    title: "冬季記録会",
    place: "辰巳",
    pool_type: 0,
    note: "",
    team_id: null,
    image_paths: [],
  };
  harness.existingRecords = [EXISTING_RECORD];
  harness.routeParams = { competitionId: COMP_ID, date: PAST_DATE, initialTab: "record", ...extra };
}

/** 画面にある入力欄の値 (スプリットの入力欄には testID が無いので値で引く) */
const inputValues = (utils: Utils) => Array.from(utils.container.querySelectorAll("input")).map((i) => i.value);

async function pressSave(utils: Utils) {
  await act(async () => {
    fireEvent.click(utils.getByTestId("competition-tab-form-save"));
  });
}

beforeEach(() => {
  resetCompetitionTabFormHarness();
  harness.styles = STYLES;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

// ---------------------------------------------------------------------------
// 反映 (成功条件 12・19)
// ---------------------------------------------------------------------------
describe("CompetitionTabFormScreen × timer — 新しい大会として入力 (#51)", () => {
  beforeEach(() => setAuth({ subscription: PREMIUM_SUBSCRIPTION }));

  it("受け渡しを取得し、記録タブの新しい行にタイム・スプリット・メモ・動画プレビューが入る", async () => {
    const utils = await renderNewCompetitionWithHandoff();

    expect(harness.fetchTimerHandoff).toHaveBeenCalledWith(expect.anything(), HANDOFF_ID);
    expect((utils.getByTestId("record-time-1") as HTMLInputElement).value).toBe("1:23.45");
    const values = inputValues(utils);
    expect(values).toEqual(expect.arrayContaining(["25", "18.01", "50", "39.12", "75", "1:01.30"]));
    expect((utils.getByPlaceholderText(memoPlaceholder()) as HTMLInputElement).value).toBe(
      "ラスト失速\n25m: 浮き上がり良",
    );
    expect(utils.getByTestId("video-uploader").getAttribute("data-existing-video-path")).toBe(
      `videos/user-1/timer-handoff/${HANDOFF_ID}.mp4`,
    );
    expect(utils.getByText(jaText("timerHandoff.form.loadedBanner"))).toBeTruthy();
  });

  it("種目は自動で選ばず、race_distance と同じ距離の候補に絞る", async () => {
    const utils = await renderNewCompetitionWithHandoff();
    expect(utils.getByTestId("record-style-1-current").textContent).toBe("");
    expect(utils.queryByTestId("record-style-1-option-3")).not.toBeNull();
    expect(utils.queryByTestId("record-style-1-option-4")).not.toBeNull();
    expect(utils.queryByTestId("record-style-1-option-2")).toBeNull();
    expect(utils.queryByTestId("record-style-1-option-5")).toBeNull();
  });

  it("本体の種目に無い距離 (75m) なら候補を絞らずに案内を出す", async () => {
    const utils = await renderNewCompetitionWithHandoff(
      handoff({ race_distance: 75, finish_time: 50.0, splits: [{ distance: 25, split_time: 15.0, memo: "" }] }),
    );
    for (const s of STYLES) expect(utils.queryByTestId(`record-style-1-option-${s.id}`)).not.toBeNull();
    expect(wasShown(jaText("timerHandoff.form.noMatchingStyle"))).toBe(true);
  });
});

describe("CompetitionTabFormScreen × timer — Premium でなくなっていたとき (Contract v1.1 §7)", () => {
  it("受け渡しに動画があっても、プレビューは出さず (VideoUploader は非 Premium 表示)、「動画は添付されません」を出す", async () => {
    setAuth({ subscription: null });
    const utils = await renderNewCompetitionWithHandoff();
    const uploader = utils.getByTestId("video-uploader");
    expect(uploader.getAttribute("data-existing-video-path")).toBe("");
    expect(uploader.getAttribute("data-is-premium")).toBe("false");
    expect(utils.getByText(jaText("timerHandoff.form.videoNotAttached"))).toBeTruthy();
  });

  it("Premium のときは「動画は添付されません」を出さない (上のテストの対)", async () => {
    setAuth({ subscription: PREMIUM_SUBSCRIPTION });
    const utils = await renderNewCompetitionWithHandoff();
    expect(utils.queryByText(jaText("timerHandoff.form.videoNotAttached"))).toBeNull();
  });
});

describe("CompetitionTabFormScreen × timer — 既存の大会を選んだとき (#51)", () => {
  it("既存の記録は残したまま行を追加し、追加した行をアクティブにして反映する", async () => {
    setAuth({ subscription: PREMIUM_SUBSCRIPTION });
    harness.fetchTimerHandoff.mockResolvedValue(handoff());
    existingCompetitionParams({ timerHandoffId: HANDOFF_ID });
    const utils = renderScreen();

    await waitFor(() => expect((utils.getByTestId("record-time-2") as HTMLInputElement).value).toBe("1:23.45"));
    expect(utils.queryByTestId("record-time-1")).toBeNull(); // アクティブでない行 (r1) は描画されない
  });
});

// ---------------------------------------------------------------------------
// 保存 (成功条件 14・15・16)
// ---------------------------------------------------------------------------
describe("CompetitionTabFormScreen × timer — 保存", () => {
  beforeEach(() => setAuth({ subscription: PREMIUM_SUBSCRIPTION }));

  async function selectStyleAndSave(utils: Utils) {
    fireEvent.click(utils.getByTestId("record-style-1-option-3"));
    await pressSave(utils);
  }

  it("通常の保存経路 (useCreateRecordMutation) で、記録 ID = handoff ID として作り、スプリットも保存する", async () => {
    const utils = await renderNewCompetitionWithHandoff();
    await selectStyleAndSave(utils);

    await waitFor(() => expect(harness.createRecord).toHaveBeenCalledTimes(1));
    expect(harness.createRecord.mock.calls[0]![0]).toMatchObject({ id: HANDOFF_ID, style_id: 3, time: 83.45 });
    expect(harness.createRecord.mock.calls[0]![0].note).toBe("ラスト失速\n25m: 浮き上がり良");
    await waitFor(() => expect(harness.replaceSplitTimes).toHaveBeenCalled());
    const splitCall = harness.replaceSplitTimes.mock.calls.find(([arg]) => arg.recordId === HANDOFF_ID)!;
    const saved = (splitCall[0].splitTimes as Array<{ distance: number; split_time: number }>).map((s) => [
      s.distance,
      s.split_time,
    ]);
    expect(saved).toEqual(expect.arrayContaining([[25, 18.01], [50, 39.12], [75, 61.3]]));
  });

  it("保存に成功してから consume を { handoffId, recordId: handoffId } で呼ぶ", async () => {
    const utils = await renderNewCompetitionWithHandoff();
    await selectStyleAndSave(utils);

    await waitFor(() => expect(harness.consumeTimerHandoff).toHaveBeenCalledTimes(1));
    expect(harness.consumeTimerHandoff.mock.calls[0]![0]).toMatchObject({
      handoffId: HANDOFF_ID,
      recordId: HANDOFF_ID,
    });
    expect(harness.createRecord.mock.invocationCallOrder[0]!).toBeLessThan(
      harness.consumeTimerHandoff.mock.invocationCallOrder[0]!,
    );
  });

  it("記録の保存に失敗したら consume を呼ばない", async () => {
    harness.createRecord.mockRejectedValue(new Error("insert failed"));
    const utils = await renderNewCompetitionWithHandoff();
    await selectStyleAndSave(utils);
    await waitFor(() => expect(harness.createRecord).toHaveBeenCalled());
    await act(async () => {});
    expect(harness.consumeTimerHandoff).not.toHaveBeenCalled();
  });

  it("consume が (再試行の後も) 失敗したら「記録は保存されています」を出す", async () => {
    harness.consumeTimerHandoff.mockResolvedValue(null);
    const utils = await renderNewCompetitionWithHandoff();
    await selectStyleAndSave(utils);
    await waitFor(() => expect(wasShown(jaText("timerHandoff.save.consumeFailed"))).toBe(true));
  });

  it("保存済みで consume だけ失敗した後の再保存は、同じ記録 (handoff ID) の更新になる", async () => {
    // 前回の保存で records に handoff ID の行がある → 作成は主キー重複で失敗する
    harness.createRecord.mockRejectedValue({
      code: "23505",
      message: 'duplicate key value violates unique constraint "records_pkey"',
    });
    const utils = await renderNewCompetitionWithHandoff();
    await selectStyleAndSave(utils);

    await waitFor(() =>
      expect(harness.updateRecord).toHaveBeenCalledWith(expect.objectContaining({ id: HANDOFF_ID })),
    );
    await waitFor(() =>
      expect(harness.consumeTimerHandoff).toHaveBeenCalledWith(
        expect.objectContaining({ handoffId: HANDOFF_ID, recordId: HANDOFF_ID }),
      ),
    );
  });

  it("Premium が切れていて動画を落としたら (videoDropped: premium_required) §3 の文言を出す", async () => {
    harness.consumeTimerHandoff.mockResolvedValue({
      consumed: true,
      alreadyConsumed: false,
      videoAttached: false,
      videoDropped: "premium_required",
    });
    const utils = await renderNewCompetitionWithHandoff();
    await selectStyleAndSave(utils);
    await waitFor(() => expect(wasShown(jaText("timerHandoff.save.videoDroppedPremium"))).toBe(true));
  });
});

// ---------------------------------------------------------------------------
// Free のスプリット上限 (成功条件 17)
// ---------------------------------------------------------------------------
describe("CompetitionTabFormScreen × timer — Free のスプリット上限", () => {
  beforeEach(() => setAuth({ subscription: null }));

  it("4 件届いたら 3 件に切り、splitTimeLimit の文言で知らせる", async () => {
    const utils = await renderNewCompetitionWithHandoff(
      handoff({
        race_distance: 200,
        finish_time: 125.0,
        splits: [
          { distance: 25, split_time: 13.45, memo: "" },
          { distance: 50, split_time: 29.87, memo: "" },
          { distance: 75, split_time: 45.6, memo: "" },
          { distance: 100, split_time: 61.0, memo: "" },
        ],
      }),
    );
    const values = inputValues(utils);
    expect(values).toEqual(expect.arrayContaining(["13.45", "29.87", "45.60"]));
    expect(values).not.toContain("1:01.00");
    expect(wasShown(jaText("forms.premium.splitTimeLimit", { limit: 3 }))).toBe(true);
  });

  it("ラップ 3 (100m) は種目を選ぶ前も選んだ後も 3 件とも残る", async () => {
    const utils = await renderNewCompetitionWithHandoff();
    expect(inputValues(utils)).toEqual(expect.arrayContaining(["18.01", "39.12", "1:01.30"]));

    fireEvent.click(utils.getByTestId("record-style-1-option-3"));
    await act(async () => {});
    expect(inputValues(utils)).toEqual(expect.arrayContaining(["18.01", "39.12", "1:01.30"]));
    expect(wasShown(jaText("forms.premium.splitTimeLimit", { limit: 3 }))).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// #53 SwimHub Timer で計測 → 戻る (成功条件 20・21・23)
// ---------------------------------------------------------------------------
describe("CompetitionTabFormScreen × timer — #53 計測に行って戻る", () => {
  beforeEach(() => setAuth({ subscription: PREMIUM_SUBSCRIPTION }));

  /** 既存の大会で r1 のメモを書き、計測ボタンを押す。開いた URL の requestId を返す */
  async function goMeasure(): Promise<string> {
    existingCompetitionParams();
    const first = renderScreen();
    await waitFor(() => expect((first.getByTestId("record-time-1") as HTMLInputElement).value).toBe("29.00"));
    fireEvent.change(first.getByPlaceholderText(memoPlaceholder()), { target: { value: "予選メモ" } });

    await act(async () => {
      fireEvent.click(first.getByTestId("record-timer-measure-1"));
    });
    await waitFor(() => expect(harness.openURL).toHaveBeenCalled());
    const opened = String(harness.openURL.mock.calls[0]![0]);
    expect(opened.startsWith("swimhubtimer://measure?")).toBe(true);
    const requestId = new URL(opened).searchParams.get("requestId")!;
    expect(new URL(opened).searchParams.get("returnUrl")).toBe(`swimhub://timer-result/${requestId}`);
    simulateAppKill(first); // アプリが終了された想定: 画面の状態は残らず、AsyncStorage だけが残る
    return requestId;
  }

  it("計測ボタンで、下書きを requestId・userId 付きで AsyncStorage に保存してから timer を開く", async () => {
    const requestId = await goMeasure();
    const stored = JSON.parse(harness.asyncStorage.get(COMPETITION_FORM_DRAFT_KEY) ?? "null") as {
      requestId: string;
      userId: string;
      savedAt: string;
    } | null;
    expect(stored).not.toBeNull();
    expect(stored!.requestId).toBe(requestId);
    expect(stored!.userId).toBe("user-1");
    expect(Number.isNaN(Date.parse(stored!.savedAt))).toBe(false);
    const setItemOrder = vi.mocked(AsyncStorage.setItem).mock.invocationCallOrder.at(-1)!;
    expect(setItemOrder).toBeLessThan(harness.openURL.mock.invocationCallOrder[0]!);
  });

  it("戻ると入力 (種目・メモ) が残ったまま、対象行のタイム・スプリットが上書きされ、メモは追記される", async () => {
    const requestId = await goMeasure();
    harness.fetchTimerHandoff.mockResolvedValue(handoff({ id: requestId }));
    existingCompetitionParams({ timerHandoffId: requestId, timerDraftRequestId: requestId });
    const back = renderScreen();

    await waitFor(() => expect((back.getByTestId("record-time-1") as HTMLInputElement).value).toBe("1:23.45"));
    expect(back.getByTestId("record-style-1-current").textContent).toBe("2");
    const memo = (back.getByPlaceholderText(memoPlaceholder()) as HTMLInputElement).value;
    expect(memo.startsWith("予選メモ")).toBe(true);
    expect(memo).toContain("ラスト失速");
    expect(inputValues(back)).toEqual(expect.arrayContaining(["18.01", "39.12", "1:01.30"]));
    expect(back.getByTestId("video-uploader").getAttribute("data-existing-video-path")).toBe(
      `videos/user-1/timer-handoff/${HANDOFF_ID}.mp4`,
    );
  });

  it("戻った後に保存すると対象の記録 (r1) を更新して consume し、下書きを消す", async () => {
    const requestId = await goMeasure();
    harness.fetchTimerHandoff.mockResolvedValue(handoff({ id: requestId }));
    existingCompetitionParams({ timerHandoffId: requestId, timerDraftRequestId: requestId });
    const back = renderScreen();
    await waitFor(() => expect((back.getByTestId("record-time-1") as HTMLInputElement).value).toBe("1:23.45"));

    await pressSave(back);
    await waitFor(() =>
      expect(harness.updateRecord).toHaveBeenCalledWith(
        expect.objectContaining({ id: "r1", updates: expect.objectContaining({ time: 83.45 }) }),
      ),
    );
    await waitFor(() =>
      expect(harness.consumeTimerHandoff).toHaveBeenCalledWith(
        expect.objectContaining({ handoffId: requestId, recordId: "r1" }),
      ),
    );
    await waitFor(() => expect(harness.asyncStorage.has(COMPETITION_FORM_DRAFT_KEY)).toBe(false));
  });

  it("状態が ok 以外 (timerHandoffId なし) なら、下書きの復元だけ行い、タイムは元のまま", async () => {
    const requestId = await goMeasure();
    existingCompetitionParams({ timerDraftRequestId: requestId });
    const back = renderScreen();

    await waitFor(() =>
      expect((back.getByPlaceholderText(memoPlaceholder()) as HTMLInputElement).value).toBe("予選メモ"),
    );
    expect((back.getByTestId("record-time-1") as HTMLInputElement).value).toBe("29.00");
    expect(harness.fetchTimerHandoff).not.toHaveBeenCalled();
    expect(harness.asyncStorage.has(COMPETITION_FORM_DRAFT_KEY)).toBe(true); // 復元しただけでは消さない
  });
});

// ---------------------------------------------------------------------------
// #53 計測に出た元のフォームへ戻ってきたとき (PM 追加: フォームが 2 つ重なる問題)
//   アプリが終了されていなければ、新しいフォームは作られず、元のフォームの params だけが
//   変わる (TimerResultCompetitionSelectScreen.returnToForm.test.tsx がスタックの側を見る)。
//   ここではフォームの側で「今の入力のまま、計測に出た行にだけ反映する」ことを見る。
// ---------------------------------------------------------------------------
describe("CompetitionTabFormScreen × timer — #53 元のフォームに戻ってきたとき", () => {
  const SECOND_RECORD = { ...EXISTING_RECORD, id: "r2", style_id: 3, time: 31, note: "決勝" };

  beforeEach(() => setAuth({ subscription: PREMIUM_SUBSCRIPTION }));

  /** 既存の大会 (r1・r2) で r1 のメモを書いて計測に出る。画面は閉じない (アプリは終了されていない) */
  async function measureAndStay(): Promise<{ utils: Utils; requestId: string }> {
    existingCompetitionParams();
    harness.existingRecords = [EXISTING_RECORD, SECOND_RECORD];
    const utils = renderScreen();
    await waitFor(() => expect((utils.getByTestId("record-time-1") as HTMLInputElement).value).toBe("29.00"));
    fireEvent.change(utils.getByPlaceholderText(memoPlaceholder()), { target: { value: "予選メモ" } });
    await act(async () => {
      fireEvent.click(utils.getByTestId("record-timer-measure-1"));
    });
    await waitFor(() => expect(harness.openURL).toHaveBeenCalled());
    const requestId = new URL(String(harness.openURL.mock.calls[0]![0])).searchParams.get("requestId")!;
    return { utils, requestId };
  }

  /** 戻りのリンクで、同じ画面の params だけが変わる */
  function comeBack(utils: Utils, extra: Record<string, unknown>) {
    harness.routeParams = { ...harness.routeParams, ...extra };
    utils.rerender(<CompetitionTabFormScreen />);
  }

  it("ok: 今の入力を残したまま、計測に出た行にだけタイム・スプリットを上書きし、メモを追記する", async () => {
    const { utils, requestId } = await measureAndStay();
    harness.fetchTimerHandoff.mockResolvedValue(handoff({ id: requestId }));
    comeBack(utils, { timerHandoffId: requestId, timerDraftRequestId: requestId });

    await waitFor(() => expect((utils.getByTestId("record-time-1") as HTMLInputElement).value).toBe("1:23.45"));
    expect(utils.getByTestId("record-style-1-current").textContent).toBe("2");
    const memo = (utils.getByPlaceholderText(memoPlaceholder()) as HTMLInputElement).value;
    expect(memo.startsWith("予選メモ")).toBe(true);
    expect(memo).toContain("ラスト失速");
    expect(inputValues(utils)).toEqual(expect.arrayContaining(["18.01", "39.12", "1:01.30"]));
  });

  it("ok: 保存すると計測に出た記録 (r1) だけが計測結果になり、行は増えず、consume は r1 で呼ぶ", async () => {
    const { utils, requestId } = await measureAndStay();
    harness.fetchTimerHandoff.mockResolvedValue(handoff({ id: requestId }));
    comeBack(utils, { timerHandoffId: requestId, timerDraftRequestId: requestId });
    await waitFor(() => expect((utils.getByTestId("record-time-1") as HTMLInputElement).value).toBe("1:23.45"));

    await pressSave(utils);
    await waitFor(() =>
      expect(harness.updateRecord).toHaveBeenCalledWith(
        expect.objectContaining({ id: "r1", updates: expect.objectContaining({ time: 83.45 }) }),
      ),
    );
    const r2Updates = harness.updateRecord.mock.calls.filter(([arg]) => arg.id === "r2");
    for (const [arg] of r2Updates) expect(arg.updates.time).toBe(31);
    expect(harness.createRecord).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(harness.consumeTimerHandoff).toHaveBeenCalledWith(
        expect.objectContaining({ handoffId: requestId, recordId: "r1" }),
      ),
    );
  });

  it("ok 以外 (反映を頼まれない): 入力はそのままで、計測結果を取りにも行かない", async () => {
    const { utils, requestId } = await measureAndStay();
    comeBack(utils, { timerDraftRequestId: requestId });
    await act(async () => {});

    expect((utils.getByTestId("record-time-1") as HTMLInputElement).value).toBe("29.00");
    expect((utils.getByPlaceholderText(memoPlaceholder()) as HTMLInputElement).value).toBe("予選メモ");
    expect(harness.fetchTimerHandoff).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// #53 対象が未保存の新しい行 (Contract v1.1 §7: 記録 ID = requestId)
// ---------------------------------------------------------------------------
describe("CompetitionTabFormScreen × timer — #53 対象が未保存の新しい行", () => {
  beforeEach(() => setAuth({ subscription: PREMIUM_SUBSCRIPTION }));

  /** 新しい大会で 1 行目に種目とメモを入れて計測に出る */
  async function measureOnNewRow(): Promise<{ utils: Utils; requestId: string }> {
    harness.competitionRow = { pool_type: 0 };
    harness.routeParams = { date: PAST_DATE, initialTab: "record" };
    const utils = renderScreen();
    await waitFor(() => expect(utils.getByTestId("record-time-1")).toBeTruthy());
    fireEvent.click(utils.getByTestId("record-style-1-option-3"));
    fireEvent.change(utils.getByPlaceholderText(memoPlaceholder()), { target: { value: "予選メモ" } });
    await act(async () => {
      fireEvent.click(utils.getByTestId("record-timer-measure-1"));
    });
    await waitFor(() => expect(harness.openURL).toHaveBeenCalled());
    const requestId = new URL(String(harness.openURL.mock.calls[0]![0])).searchParams.get("requestId")!;
    return { utils, requestId };
  }

  async function saveAndExpectRecordIdIsRequestId(utils: Utils, requestId: string) {
    await pressSave(utils);
    await waitFor(() => expect(harness.createRecord).toHaveBeenCalledTimes(1));
    expect(harness.createRecord.mock.calls[0]![0]).toMatchObject({ id: requestId, time: 83.45, style_id: 3 });
    await waitFor(() =>
      expect(harness.consumeTimerHandoff).toHaveBeenCalledWith(
        expect.objectContaining({ handoffId: requestId, recordId: requestId }),
      ),
    );
  }

  it("元のフォームに戻ってきた: 保存すると記録 ID = requestId で作り、consume も requestId で呼ぶ", async () => {
    const { utils, requestId } = await measureOnNewRow();
    harness.fetchTimerHandoff.mockResolvedValue(handoff({ id: requestId }));
    harness.routeParams = { ...harness.routeParams, timerHandoffId: requestId, timerDraftRequestId: requestId };
    utils.rerender(<CompetitionTabFormScreen />);
    await waitFor(() => expect((utils.getByTestId("record-time-1") as HTMLInputElement).value).toBe("1:23.45"));
    await saveAndExpectRecordIdIsRequestId(utils, requestId);
  });

  it("アプリが終了されていた (下書きから復元): 保存すると記録 ID = requestId で作る", async () => {
    const { utils, requestId } = await measureOnNewRow();
    simulateAppKill(utils);
    harness.fetchTimerHandoff.mockResolvedValue(handoff({ id: requestId }));
    harness.routeParams = {
      date: PAST_DATE,
      initialTab: "record",
      timerHandoffId: requestId,
      timerDraftRequestId: requestId,
    };
    const back = renderScreen();
    await waitFor(() => expect((back.getByTestId("record-time-1") as HTMLInputElement).value).toBe("1:23.45"));
    expect((back.getByPlaceholderText(memoPlaceholder()) as HTMLInputElement).value).toBe(
      "予選メモ\nラスト失速\n25m: 浮き上がり良",
    );
    await saveAndExpectRecordIdIsRequestId(back, requestId);
  });
});

// =============================================================================
// Reviewer 指摘への対応 (2026-12-06)
// =============================================================================

/** 最後に開いた swimhubtimer://measure の requestId */
const lastRequestId = () =>
  new URL(String(harness.openURL.mock.calls[harness.openURL.mock.calls.length - 1]![0])).searchParams.get(
    "requestId",
  )!;

async function pressMeasure(utils: Utils, rowNumber: number): Promise<string> {
  const before = harness.openURL.mock.calls.length;
  await act(async () => {
    fireEvent.click(utils.getByTestId(`record-timer-measure-${rowNumber}`));
  });
  await waitFor(() => expect(harness.openURL.mock.calls.length).toBe(before + 1));
  return lastRequestId();
}

/** 戻りのリンクで、元のフォームの params だけが変わる (選択画面が元のフォームへ戻したとき) */
function returnToSameForm(utils: Utils, requestId: string) {
  harness.routeParams = { ...harness.routeParams, timerHandoffId: requestId, timerDraftRequestId: requestId };
  utils.rerender(<CompetitionTabFormScreen />);
}

const timeOf = (utils: Utils, rowNumber: number) =>
  (utils.getByTestId(`record-time-${rowNumber}`) as HTMLInputElement).value;

const consumeCalls = () =>
  harness.consumeTimerHandoff.mock.calls.map(([arg]) => ({ handoffId: arg.handoffId, recordId: arg.recordId }));

/** handoff の id ごとにタイムを変える (どの行にどれが入ったかを見分ける) */
const HANDOFF_TIMES: Record<string, { finish: number; shown: string }> = {};
function serveHandoffs(entries: Array<[string, number, string]>) {
  for (const [id, finish, shown] of entries) HANDOFF_TIMES[id] = { finish, shown };
  harness.fetchTimerHandoff.mockImplementation(async (_supabase: unknown, id: string) =>
    handoff({ id, finish_time: HANDOFF_TIMES[id]?.finish ?? 83.45 }),
  );
}

describe("指摘 1: 1 つのフォームで受け渡しを 2 回以上反映して保存すると、全部をそれぞれの行の記録 ID で consume する", () => {
  beforeEach(() => setAuth({ subscription: PREMIUM_SUBSCRIPTION }));

  it("既存の大会で行 A (r1) と行 B (r2) を続けて計測すると、両方を consume する", async () => {
    existingCompetitionParams();
    harness.existingRecords = [EXISTING_RECORD, { ...EXISTING_RECORD, id: "r2", style_id: 3, time: 31 }];
    const utils = renderScreen();
    await waitFor(() => expect(timeOf(utils, 1)).toBe("29.00"));

    const r1 = await pressMeasure(utils, 1);
    serveHandoffs([[r1, 83.45, "1:23.45"]]);
    returnToSameForm(utils, r1);
    await waitFor(() => expect(timeOf(utils, 1)).toBe("1:23.45"));

    fireEvent.click(utils.getByTestId("item-tab-2"));
    await waitFor(() => expect(timeOf(utils, 2)).toBe("31.00"));
    const r2 = await pressMeasure(utils, 2);
    serveHandoffs([[r2, 70.12, "1:10.12"]]);
    returnToSameForm(utils, r2);
    await waitFor(() => expect(timeOf(utils, 2)).toBe("1:10.12"));

    await pressSave(utils);
    await waitFor(() => expect(harness.consumeTimerHandoff).toHaveBeenCalledTimes(2));
    expect(consumeCalls()).toEqual(
      expect.arrayContaining([
        { handoffId: r1, recordId: "r1" },
        { handoffId: r2, recordId: "r2" },
      ]),
    );
  });

  it("#51 で開いたフォームで別の行を #53 で計測すると、#51 の分も #53 の分も consume する", async () => {
    harness.competitionRow = { pool_type: 0 };
    serveHandoffs([[HANDOFF_ID, 83.45, "1:23.45"]]);
    harness.routeParams = { date: PAST_DATE, initialTab: "record", timerHandoffId: HANDOFF_ID };
    const utils = renderScreen();
    await waitFor(() => expect(timeOf(utils, 1)).toBe("1:23.45"));
    fireEvent.click(utils.getByTestId("record-style-1-option-3"));

    fireEvent.click(utils.getByTestId("item-tab-add"));
    await waitFor(() => expect(utils.getByTestId("record-time-2")).toBeTruthy());
    fireEvent.click(utils.getByTestId("record-style-2-option-3"));
    const r2 = await pressMeasure(utils, 2);
    serveHandoffs([[r2, 70.12, "1:10.12"]]);
    returnToSameForm(utils, r2);
    await waitFor(() => expect(timeOf(utils, 2)).toBe("1:10.12"));

    await pressSave(utils);
    await waitFor(() => expect(harness.consumeTimerHandoff).toHaveBeenCalledTimes(2));
    expect(consumeCalls()).toEqual(
      expect.arrayContaining([
        { handoffId: HANDOFF_ID, recordId: HANDOFF_ID },
        { handoffId: r2, recordId: r2 },
      ]),
    );
    const createdIds = harness.createRecord.mock.calls.map(([arg]) => arg.id);
    expect(createdIds).toEqual(expect.arrayContaining([HANDOFF_ID, r2]));
  });

  it("同じ行に 2 回反映したときは、最後の受け渡しをその行の記録 ID で consume する", async () => {
    existingCompetitionParams();
    const utils = renderScreen();
    await waitFor(() => expect(timeOf(utils, 1)).toBe("29.00"));

    const first = await pressMeasure(utils, 1);
    serveHandoffs([[first, 83.45, "1:23.45"]]);
    returnToSameForm(utils, first);
    await waitFor(() => expect(timeOf(utils, 1)).toBe("1:23.45"));

    const second = await pressMeasure(utils, 1);
    serveHandoffs([[second, 70.12, "1:10.12"]]);
    returnToSameForm(utils, second);
    await waitFor(() => expect(timeOf(utils, 1)).toBe("1:10.12"));

    await pressSave(utils);
    await waitFor(() =>
      expect(harness.consumeTimerHandoff).toHaveBeenCalledWith(
        expect.objectContaining({ handoffId: second, recordId: "r1" }),
      ),
    );
  });
});

describe("指摘 3: 元のフォームに戻って反映した行に、受け渡し動画のプレビューが出る", () => {
  it("Premium: 描画済みの行に反映しても、動画のプレビューが受け渡しの動画になる", async () => {
    setAuth({ subscription: PREMIUM_SUBSCRIPTION });
    existingCompetitionParams();
    const utils = renderScreen();
    await waitFor(() => expect(timeOf(utils, 1)).toBe("29.00"));
    expect(utils.getByTestId("video-uploader").getAttribute("data-existing-video-path")).toBe("");

    const requestId = await pressMeasure(utils, 1);
    serveHandoffs([[requestId, 83.45, "1:23.45"]]);
    returnToSameForm(utils, requestId);
    await waitFor(() => expect(timeOf(utils, 1)).toBe("1:23.45"));
    await waitFor(() =>
      expect(utils.getByTestId("video-uploader").getAttribute("data-existing-video-path")).toBe(
        `videos/user-1/timer-handoff/${HANDOFF_ID}.mp4`,
      ),
    );
  });
});

describe("指摘 4: サブスクの取得が済む前は反映しない", () => {
  // 本体の AuthProvider はログイン直後、subscription を null のまま描画してから取得する。
  // 画面は null の間 refreshSubscription() で取り直し、その結果を待ってから反映する
  const sevenLaps = handoff({
    race_distance: 200,
    finish_time: 125.0,
    splits: [25, 50, 75, 100, 125, 150, 175].map((distance, i) => ({
      distance,
      split_time: 15 + i * 15,
      memo: "",
    })),
  });
  const ALL_LAPS = ["15.00", "30.00", "45.00", "1:00.00", "1:15.00", "1:30.00", "1:45.00"];

  /** subscription が null のまま開く。refreshSubscription はテストが終わらせるまで返らない */
  async function openBeforeSubscription(): Promise<{ utils: Utils; finishRefresh: (sub: unknown) => Promise<void> }> {
    let resolveRefresh: () => void = () => {};
    harness.refreshSubscription.mockImplementation(
      () => new Promise<void>((resolve) => {
        resolveRefresh = resolve;
      }),
    );
    setAuth({ subscription: null });
    harness.fetchTimerHandoff.mockResolvedValue(sevenLaps);
    harness.competitionRow = { pool_type: 0 };
    harness.routeParams = { date: PAST_DATE, initialTab: "record", timerHandoffId: HANDOFF_ID };
    const utils = renderScreen();
    await waitFor(() => expect(harness.fetchTimerHandoff).toHaveBeenCalled());
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(utils.queryByDisplayValue("2:05.00")).toBeNull(); // まだ反映しない
    const finishRefresh = async (sub: unknown) => {
      updateAuth({ subscription: sub });
      await act(async () => {
        resolveRefresh();
      });
      utils.rerender(<CompetitionTabFormScreen />);
    };
    return { utils, finishRefresh };
  }

  it("Premium: 取り直しで Premium と分かってから反映し、スプリットは切られず (7 件)、動画のプレビューも出る", async () => {
    const { utils, finishRefresh } = await openBeforeSubscription();
    await finishRefresh(PREMIUM_SUBSCRIPTION);

    await waitFor(() => expect(timeOf(utils, 1)).toBe("2:05.00"));
    expect(inputValues(utils)).toEqual(expect.arrayContaining(ALL_LAPS));
    expect(wasShown(jaText("forms.premium.splitTimeLimit", { limit: 3 }))).toBe(false);
    expect(utils.getByTestId("video-uploader").getAttribute("data-existing-video-path")).toBe(
      `videos/user-1/timer-handoff/${HANDOFF_ID}.mp4`,
    );
  });

  it("Premium: 取り直しの途中に AuthProvider 側の取得で Premium が届いても、切られずに反映する", async () => {
    const { utils } = await openBeforeSubscription();
    updateAuth({ subscription: PREMIUM_SUBSCRIPTION });
    utils.rerender(<CompetitionTabFormScreen />);

    await waitFor(() => expect(timeOf(utils, 1)).toBe("2:05.00"));
    expect(inputValues(utils)).toEqual(expect.arrayContaining(ALL_LAPS));
  });

  it("Free: 取り直しても null なら Free として反映し、3 件に切って知らせる (上のテストの対)", async () => {
    const { utils, finishRefresh } = await openBeforeSubscription();
    await finishRefresh(null);

    await waitFor(() => expect(timeOf(utils, 1)).toBe("2:05.00"));
    expect(inputValues(utils)).not.toContain("1:00.00");
    expect(wasShown(jaText("forms.premium.splitTimeLimit", { limit: 3 }))).toBe(true);
  });
});

describe("指摘 5: 再起動時の問いかけから復元したフォームに、timer から戻りのリンクが来たとき", () => {
  it("そのフォームのまま、計測に出た行に反映する", async () => {
    setAuth({ subscription: PREMIUM_SUBSCRIPTION });
    existingCompetitionParams();
    const first = renderScreen();
    await waitFor(() => expect(timeOf(first, 1)).toBe("29.00"));
    fireEvent.change(first.getByPlaceholderText(memoPlaceholder()), { target: { value: "予選メモ" } });
    const requestId = await pressMeasure(first, 1);
    simulateAppKill(first);

    // 再起動 →「続きから入力」(CompetitionDraftResumePrompt) で開いたフォーム
    existingCompetitionParams({ timerDraftRequestId: requestId });
    harness.routeKey = "CompetitionTabForm-restored";
    const restored = renderScreen();
    await waitFor(() =>
      expect((restored.getByPlaceholderText(memoPlaceholder()) as HTMLInputElement).value).toBe("予選メモ"),
    );
    expect(timeOf(restored, 1)).toBe("29.00");

    // timer で計測を終えて戻る → 選択画面がこのフォームへ戻す
    serveHandoffs([[requestId, 83.45, "1:23.45"]]);
    returnToSameForm(restored, requestId);
    await waitFor(() => expect(timeOf(restored, 1)).toBe("1:23.45"));
    expect((restored.getByPlaceholderText(memoPlaceholder()) as HTMLInputElement).value).toBe(
      "予選メモ\nラスト失速\n25m: 浮き上がり良",
    );
  });
});

describe("Android では計測ボタンを出さない (timer が未公開)", () => {
  beforeEach(() => setAuth({ subscription: PREMIUM_SUBSCRIPTION }));

  it("Android: 記録の行に計測ボタンが無い", async () => {
    const replaced = vi.spyOn(Platform, "OS", "get").mockReturnValue("android");
    try {
      existingCompetitionParams();
      const utils = renderScreen();
      await waitFor(() => expect((utils.getByTestId("record-time-1") as HTMLInputElement).value).toBe("29.00"));
      expect(utils.queryByTestId("record-timer-measure-1")).toBeNull();
    } finally {
      replaced.mockRestore();
    }
  });

  it("iOS: 記録の行に計測ボタンがある (上のテストの対)", async () => {
    const replaced = vi.spyOn(Platform, "OS", "get").mockReturnValue("ios");
    try {
      existingCompetitionParams();
      const utils = renderScreen();
      await waitFor(() => expect((utils.getByTestId("record-time-1") as HTMLInputElement).value).toBe("29.00"));
      expect(utils.getByTestId("record-timer-measure-1")).toBeTruthy();
    } finally {
      replaced.mockRestore();
    }
  });
});

describe("指摘 7: 下書きの寿命 (フォームの側)", () => {
  beforeEach(() => setAuth({ subscription: PREMIUM_SUBSCRIPTION }));

  async function openExisting(): Promise<Utils> {
    existingCompetitionParams();
    const utils = renderScreen();
    await waitFor(() => expect(timeOf(utils, 1)).toBe("29.00"));
    return utils;
  }

  it("timer を開けなかったとき (opened 以外) は、保存した下書きを消す", async () => {
    harness.openURL.mockRejectedValue(new Error("No app to handle swimhubtimer://"));
    const utils = await openExisting();
    await act(async () => {
      fireEvent.click(utils.getByTestId("record-timer-measure-1"));
    });
    await waitFor(() => expect(harness.openURL).toHaveBeenCalled());
    await waitFor(() => expect(harness.asyncStorage.has(COMPETITION_FORM_DRAFT_KEY)).toBe(false));
  });

  it("計測に出ている間 (timer を開けた後) は、下書きを消さない", async () => {
    const utils = await openExisting();
    await pressMeasure(utils, 1);
    utils.rerender(<CompetitionTabFormScreen />);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(harness.asyncStorage.has(COMPETITION_FORM_DRAFT_KEY)).toBe(true);
  });

  it("計測から戻って反映したフォームを、保存せずに閉じると下書きを消す", async () => {
    const utils = await openExisting();
    const requestId = await pressMeasure(utils, 1);
    serveHandoffs([[requestId, 83.45, "1:23.45"]]);
    returnToSameForm(utils, requestId);
    await waitFor(() => expect(timeOf(utils, 1)).toBe("1:23.45"));

    closeWithoutSaving(utils, jaText("common.discard"));
    await waitFor(() => expect(harness.asyncStorage.has(COMPETITION_FORM_DRAFT_KEY)).toBe(false));
  });

  it("下書きから復元しただけのフォームを、保存せずに閉じると下書きを消す", async () => {
    const first = await openExisting();
    const requestId = await pressMeasure(first, 1);
    simulateAppKill(first);

    existingCompetitionParams({ timerDraftRequestId: requestId });
    const restored = renderScreen();
    await waitFor(() => expect(timeOf(restored, 1)).toBe("29.00"));
    await act(async () => {});
    expect(harness.asyncStorage.has(COMPETITION_FORM_DRAFT_KEY)).toBe(true); // 復元しただけでは消さない

    closeWithoutSaving(restored, jaText("common.discard"));
    await waitFor(() => expect(harness.asyncStorage.has(COMPETITION_FORM_DRAFT_KEY)).toBe(false));
  });
});

// =============================================================================
// 再レビューの指摘への対応 (2026-12-06)
// =============================================================================

describe("指摘 D: 計測をやめて戻り、何も変えずに閉じたときは beforeRemove で下書きを消す", () => {
  it("その場で戻って not_found (timerHandoffId なし) → 何も変えずに閉じると、下書きが消える", async () => {
    setAuth({ subscription: PREMIUM_SUBSCRIPTION });
    existingCompetitionParams();
    const utils = renderScreen();
    await waitFor(() => expect(timeOf(utils, 1)).toBe("29.00"));
    const requestId = await pressMeasure(utils, 1);
    expect(harness.asyncStorage.has(COMPETITION_FORM_DRAFT_KEY)).toBe(true);

    // 選択画面が状態 not_found で元のフォームへ戻す (反映は頼まない)
    harness.routeParams = { ...harness.routeParams, timerDraftRequestId: requestId };
    utils.rerender(<CompetitionTabFormScreen />);
    await act(async () => {});
    expect(timeOf(utils, 1)).toBe("29.00");
    // 何も変えていないので、閉じるのを止めない (破棄の確認は出ない)。消すのは beforeRemove の listener
    expect(harness.preventRemove?.prevent).toBe(false);

    closeWithoutSaving(utils, jaText("common.discard"));
    await waitFor(() => expect(harness.asyncStorage.has(COMPETITION_FORM_DRAFT_KEY)).toBe(false));
  });
});

describe("指摘 A: その場で反映した受け渡しは、後で別の行を計測しに出てアプリが終了されても失われない", () => {
  beforeEach(() => setAuth({ subscription: PREMIUM_SUBSCRIPTION }));

  /** アプリが終了された後、戻りのリンクで下書きから復元したフォームを開く (選択画面の replace と同じ params) */
  async function reopenFromDraft(params: Record<string, unknown>, requestId: string, shownTime: string, row: number) {
    harness.routeParams = { ...params, initialTab: "record", timerHandoffId: requestId, timerDraftRequestId: requestId };
    const back = renderScreen();
    await waitFor(() => expect(timeOf(back, row)).toBe(shownTime));
    return back;
  }

  it("既存の大会: 行 A (r1) を R1 で反映 → 行 B (r2) を計測中に終了 → R2 で復元して保存すると、R1 と R2 の両方を consume する", async () => {
    existingCompetitionParams();
    harness.existingRecords = [EXISTING_RECORD, { ...EXISTING_RECORD, id: "r2", style_id: 3, time: 31 }];
    const utils = renderScreen();
    await waitFor(() => expect(timeOf(utils, 1)).toBe("29.00"));

    const r1 = await pressMeasure(utils, 1);
    serveHandoffs([[r1, 83.45, "1:23.45"]]);
    returnToSameForm(utils, r1);
    await waitFor(() => expect(timeOf(utils, 1)).toBe("1:23.45"));

    fireEvent.click(utils.getByTestId("item-tab-2"));
    await waitFor(() => expect(timeOf(utils, 2)).toBe("31.00"));
    const r2 = await pressMeasure(utils, 2);
    simulateAppKill(utils);

    serveHandoffs([[r2, 70.12, "1:10.12"]]);
    existingCompetitionParams();
    const back = await reopenFromDraft({ competitionId: COMP_ID, date: PAST_DATE }, r2, "1:10.12", 2);

    await pressSave(back);
    await waitFor(() => expect(harness.consumeTimerHandoff).toHaveBeenCalledTimes(2));
    expect(consumeCalls()).toEqual(
      expect.arrayContaining([
        { handoffId: r1, recordId: "r1" },
        { handoffId: r2, recordId: "r2" },
      ]),
    );
  });

  it("行 A が新しい行なら、復元して保存したときの行 A の記録 ID は R1 (R1 と R2 の両方を consume する)", async () => {
    harness.competitionRow = { pool_type: 0 };
    harness.routeParams = { date: PAST_DATE, initialTab: "record" };
    const utils = renderScreen();
    await waitFor(() => expect(utils.getByTestId("record-time-1")).toBeTruthy());
    fireEvent.click(utils.getByTestId("record-style-1-option-3"));

    const r1 = await pressMeasure(utils, 1);
    serveHandoffs([[r1, 83.45, "1:23.45"]]);
    returnToSameForm(utils, r1);
    await waitFor(() => expect(timeOf(utils, 1)).toBe("1:23.45"));

    fireEvent.click(utils.getByTestId("item-tab-add"));
    await waitFor(() => expect(utils.getByTestId("record-time-2")).toBeTruthy());
    fireEvent.click(utils.getByTestId("record-style-2-option-3"));
    const r2 = await pressMeasure(utils, 2);
    simulateAppKill(utils);

    serveHandoffs([[r2, 70.12, "1:10.12"]]);
    harness.competitionRow = { pool_type: 0 };
    const back = await reopenFromDraft({ date: PAST_DATE }, r2, "1:10.12", 2);

    await pressSave(back);
    await waitFor(() => expect(harness.consumeTimerHandoff).toHaveBeenCalledTimes(2));
    const created = harness.createRecord.mock.calls.map(([arg]) => ({ id: arg.id, time: arg.time }));
    expect(created).toEqual(
      expect.arrayContaining([
        { id: r1, time: 83.45 },
        { id: r2, time: 70.12 },
      ]),
    );
    expect(consumeCalls()).toEqual(
      expect.arrayContaining([
        { handoffId: r1, recordId: r1 },
        { handoffId: r2, recordId: r2 },
      ]),
    );
  });

  it("#51 で開いたフォーム (H0) から別の行を #53 で計測中に終了 → 復元して保存すると、H0 と R2 の両方を consume する", async () => {
    harness.competitionRow = { pool_type: 0 };
    serveHandoffs([[HANDOFF_ID, 83.45, "1:23.45"]]);
    harness.routeParams = { date: PAST_DATE, initialTab: "record", timerHandoffId: HANDOFF_ID };
    const utils = renderScreen();
    await waitFor(() => expect(timeOf(utils, 1)).toBe("1:23.45"));
    fireEvent.click(utils.getByTestId("record-style-1-option-3"));

    fireEvent.click(utils.getByTestId("item-tab-add"));
    await waitFor(() => expect(utils.getByTestId("record-time-2")).toBeTruthy());
    fireEvent.click(utils.getByTestId("record-style-2-option-3"));
    const r2 = await pressMeasure(utils, 2);
    simulateAppKill(utils);

    serveHandoffs([[r2, 70.12, "1:10.12"]]);
    harness.competitionRow = { pool_type: 0 };
    const back = await reopenFromDraft({ date: PAST_DATE }, r2, "1:10.12", 2);

    await pressSave(back);
    await waitFor(() => expect(harness.consumeTimerHandoff).toHaveBeenCalledTimes(2));
    expect(harness.createRecord.mock.calls.map(([arg]) => arg.id)).toEqual(
      expect.arrayContaining([HANDOFF_ID, r2]),
    );
    expect(consumeCalls()).toEqual(
      expect.arrayContaining([
        { handoffId: HANDOFF_ID, recordId: HANDOFF_ID },
        { handoffId: r2, recordId: r2 },
      ]),
    );
  });
});

describe("指摘 C: 端末の動画を選んだ未保存の行に、動画の無い受け渡しを反映したとき", () => {
  it("保存しても、選んでいた端末の動画はアップロードしない (計測結果で置き換わる)", async () => {
    setAuth({ subscription: PREMIUM_SUBSCRIPTION });
    harness.competitionRow = { pool_type: 0 };
    harness.routeParams = { date: PAST_DATE, initialTab: "record" };
    const utils = renderScreen();
    await waitFor(() => expect(utils.getByTestId("record-time-1")).toBeTruthy());
    fireEvent.click(utils.getByTestId("record-style-1-option-3"));
    fireEvent.click(utils.getByTestId("video-uploader-pick"));

    const requestId = await pressMeasure(utils, 1);
    harness.fetchTimerHandoff.mockResolvedValue(
      handoff({ id: requestId, video_path: null, video_thumbnail_path: null }),
    );
    returnToSameForm(utils, requestId);
    await waitFor(() => expect(timeOf(utils, 1)).toBe("1:23.45"));

    await pressSave(utils);
    await waitFor(() => expect(harness.createRecord).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(harness.consumeTimerHandoff).toHaveBeenCalled());
    expect(harness.uploadVideo).not.toHaveBeenCalled();
  });

  it("反映しなければ、選んでいた端末の動画は保存の後にアップロードする (上のテストの対)", async () => {
    setAuth({ subscription: PREMIUM_SUBSCRIPTION });
    harness.competitionRow = { pool_type: 0 };
    harness.routeParams = { date: PAST_DATE, initialTab: "record" };
    const utils = renderScreen();
    await waitFor(() => expect(utils.getByTestId("record-time-1")).toBeTruthy());
    fireEvent.click(utils.getByTestId("record-style-1-option-3"));
    fireEvent.change(utils.getByTestId("record-time-1"), { target: { value: "1:23.45" } });
    fireEvent.blur(utils.getByTestId("record-time-1"));
    fireEvent.click(utils.getByTestId("video-uploader-pick"));

    await pressSave(utils);
    await waitFor(() => expect(harness.uploadVideo).toHaveBeenCalledTimes(1));
  });
});
