/**
 * PracticeTabFormScreen — SwimHub Scanner の解析結果を取り込む (個人 A6〜A8 / チームの新規練習 A3)
 *
 * 仕様: docs/specs/scanner-handoff.md §1.6 (個人) / §2 A3・A6・A7・A8 / §3
 * 成功条件: 17 / 22 / 23 / 24 / 25
 *
 * 前提 (★ は QA が決めた名前・形):
 *   route params (MainStackParamList.PracticeTabForm に追加): scannerHandoffId, scannerSwimmerNo
 *   行は supabase.from("scanner_handoffs") から読み、parseScannerHandoffPayload を通す
 *   初期化が終わったあと 1 回だけ、scannerSwimmerNo の選手 1 人分を PracticeMenu にして入れる:
 *     style = toStyleCode、swimCategory = "Swim"、距離・本数・セット・サークル (分・秒)・メモ = menu.description、タイム
 *     (times の添字 i → setNumber = floor(i / repCount) + 1、repNumber = i % repCount + 1。null は入れない)
 *   何も触っていない既定メニューなら置き換え、既存ログがあれば末尾に追加
 *   ログ ID = handoffId (draftLogIdsRef.set(menu.id, handoffId))。createLog の id が handoffId になる
 *   Free の上限: limitHandoffTimes (★ utils/scannerHandoffImport.ts) で 18 件に切り、
 *     forms.premium.practiceTimeLimit を見出し common.notice (「お知らせ」) の Alert で知らせる
 *   保存後: consume_scanner_handoff({ p_id: handoffId, p_practice_id: 保存した練習, p_practice_log_id: handoffId })。
 *     失敗は 1 回再試行。2 回とも失敗したら「練習ログは保存されています」を Alert か toast で出して閉じる (goBack)
 *   チームの新規練習 (origin: "teamAdmin" + scannerHandoffId): 練習を保存したら goBack ではなく
 *     navigation.replace("TeamPracticeLogBulkForm", { practiceId, teamId, scannerHandoffId })。ここでは consume しない
 *   scan-timesheet (AI) は呼ばない
 */

import {
  harness,
  renderPracticeTabFormScreen,
  resetPracticeTabFormHarness,
  saveButton,
} from "./practiceTabFormScreenHarness";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { Alert } from "react-native";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ja from "@apps/shared/messages/ja.json";
import { createScannerHandoffSupabaseFake, scannerHandoffRow, type RpcResult } from "./scannerHandoffSupabaseFake";

const H = "8f5b8c2e-1a2b-4c3d-9e8f-0123456789ab";

type Fake = ReturnType<typeof createScannerHandoffSupabaseFake>;

function setup(opts: { row?: Record<string, unknown>; consume?: RpcResult | (() => RpcResult); params?: Record<string, unknown> } = {}): Fake {
  const fake = createScannerHandoffSupabaseFake({
    tables: {
      scanner_handoffs: [opts.row ?? scannerHandoffRow()],
      practices: [{ id: "p-any", image_paths: [] }],
      practice_logs: [],
    },
    rpc: {
      consume_scanner_handoff: opts.consume ?? { data: "ok", error: null },
      get_scanner_handoff_status: { data: "ok", error: null },
    },
  });
  harness.supabase = fake.supabase;
  harness.routeParams = opts.params ?? {
    date: "2026-12-06",
    initialTab: "practice",
    scannerHandoffId: H,
    scannerSwimmerNo: 2,
  };
  return fake;
}

/** 保存を押して、保存処理が落ち着くまで待つ */
async function save() {
  await act(async () => {
    fireEvent.click(saveButton());
    await new Promise((r) => setTimeout(r, 300));
  });
}

/** scannerHandoffRow の times (18 件、i % 3 === 2 が null) から、入るべきタイム (6 本 × 3 セット) */
function expectedTimes(repCount = 6) {
  const out: Array<{ set_number: number; rep_number: number; time: number }> = [];
  for (let i = 0; i < 18; i++) {
    if (i % 3 === 2) continue;
    out.push({ set_number: Math.floor(i / repCount) + 1, rep_number: (i % repCount) + 1, time: 60 + i + 0.12 });
  }
  return out;
}

function noticesText(): string {
  return JSON.stringify([
    ...vi.mocked(Alert.alert).mock.calls.map((c) => c.slice(0, 2)),
    ...harness.toast.error.mock.calls,
    ...harness.toast.show.mock.calls,
    ...harness.toast.success.mock.calls,
  ]);
}

beforeEach(() => {
  resetPracticeTabFormHarness();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("個人・新しい練習に取り込む (成功条件 22 / 24 / 25)", () => {
  it("練習タブから始まる (場所・タイトルを先に入れられる)", async () => {
    setup();
    await renderPracticeTabFormScreen();
    expect(screen.getByPlaceholderText("例: Swim, AM, 16:00")).toBeTruthy();
  });

  it("保存すると、ログ ID = handoffId で選手 1 人分のメニュー (種目・距離・本数・セット・サークル・メモ・Swim) が入る", async () => {
    setup();
    await renderPracticeTabFormScreen();
    await save();

    expect(harness.createPractice).toHaveBeenCalledTimes(1);
    expect(harness.createPractice.mock.calls[0]![0]).toEqual(expect.objectContaining({ date: "2026-12-06" }));
    const practiceId = (harness.createPractice.mock.calls[0]![0] as { id: string }).id;

    // 既定メニュー (100m × 4 本) は置き換わり、取り込んだメニューのログだけが作られる
    expect(harness.createLog).toHaveBeenCalledTimes(1);
    expect(harness.createLog.mock.calls[0]![0]).toEqual(
      expect.objectContaining({
        id: H,
        practice_id: practiceId,
        style: "Fr", // 2 番の選手の style は小文字 "fr" (toStyleCode で正規化)
        swim_category: "Swim",
        distance: 100,
        rep_count: 6,
        set_count: 3,
        circle: 90,
        note: "6x3x100 Hard",
      }),
    );
  });

  it("タイムは times の並び (セット → 本) のとおりに入り、null は入れない", async () => {
    setup();
    await renderPracticeTabFormScreen();
    await save();

    expect(harness.replacePracticeTimes).toHaveBeenCalledTimes(1);
    const [logId, saved] = harness.replacePracticeTimes.mock.calls[0]! as [string, Array<Record<string, number>>];
    expect(logId).toBe(H);
    expect(saved.map((t) => ({ set_number: t.set_number, rep_number: t.rep_number, time: t.time }))).toEqual(expectedTimes());
  });

  it("保存後に consume(handoffId, 保存した練習, handoffId) を呼んで閉じる", async () => {
    const fake = setup();
    await renderPracticeTabFormScreen();
    await save();

    const practiceId = (harness.createPractice.mock.calls[0]![0] as { id: string }).id;
    await waitFor(() =>
      expect(fake.rpcCalls("consume_scanner_handoff")).toEqual([
        { p_id: H, p_practice_id: practiceId, p_practice_log_id: H },
      ]),
    );
    // consume はログ・タイムの保存より後
    const consumeOrder = fake.supabase.rpc.mock.invocationCallOrder[
      fake.supabase.rpc.mock.calls.findIndex((c) => c[0] === "consume_scanner_handoff")
    ]!;
    expect(harness.replacePracticeTimes.mock.invocationCallOrder[0]!).toBeLessThan(consumeOrder);
    await waitFor(() => expect(harness.goBack).toHaveBeenCalledTimes(1));
  });

  it("AI の読み取り (scan-timesheet) は呼ばない", async () => {
    const fake = setup();
    await renderPracticeTabFormScreen();
    await save();
    expect(fake.supabase.functions.invoke).not.toHaveBeenCalled();
  });

  it("取り込んだ直後は未保存の変更として扱う (戻ると破棄確認が出る)", async () => {
    setup();
    await renderPracticeTabFormScreen();
    await waitFor(() => expect(harness.preventRemoveArgs[harness.preventRemoveArgs.length - 1]).toBe(true));
  });
});

describe("個人・既存の練習に取り込む", () => {
  const existingPractice = {
    id: "p-own",
    user_id: "user-1",
    team_id: null,
    date: "2026-12-06",
    title: "自主練",
    place: "市民プール",
    note: null,
    image_paths: [],
    practice_logs: [
      {
        id: "log-existing",
        user_id: "user-1",
        practice_id: "p-own",
        style: "Br",
        swim_category: "Kick",
        distance: 50,
        rep_count: 4,
        set_count: 1,
        circle: 60,
        note: "既存",
        practice_times: [],
        practice_log_tags: [],
      },
    ],
  };

  it("既存ログの後ろに追加し、既存ログは消さない。consume の練習は既存の練習", async () => {
    const fake = setup({
      params: { practiceId: "p-own", date: "2026-12-06", initialTab: "log", scannerHandoffId: H, scannerSwimmerNo: 2 },
    });
    harness.getTeamScopedPracticeById.mockResolvedValue(existingPractice);
    await renderPracticeTabFormScreen();
    await save();

    expect(harness.createPractice).not.toHaveBeenCalled();
    expect(harness.deletePracticeLog).not.toHaveBeenCalled();
    expect(harness.createLog).toHaveBeenCalledTimes(1);
    expect(harness.createLog.mock.calls[0]![0]).toEqual(
      expect.objectContaining({ id: H, practice_id: "p-own", style: "Fr", distance: 100 }),
    );
    await waitFor(() =>
      expect(fake.rpcCalls("consume_scanner_handoff")).toEqual([
        { p_id: H, p_practice_id: "p-own", p_practice_log_id: H },
      ]),
    );
  });
});

describe("Free の上限 (成功条件 23)", () => {
  const row19 = () =>
    scannerHandoffRow({
      menu: { distance: 50, repCount: 5, setCount: 4, circle: 60, description: "" },
      swimmers: [{ no: 2, name: "山田", style: "Fr", times: Array.from({ length: 19 }, (_, i) => 30 + i) }],
    });

  it("Free で 19 件は 18 件に切り、practiceTimeLimit を見出し「お知らせ」で出す", async () => {
    setup({ row: row19() });
    await renderPracticeTabFormScreen();
    await waitFor(() =>
      expect(
        vi
          .mocked(Alert.alert)
          .mock.calls.some((c) => c[0] === ja.common.notice && String(c[1]) === ja.forms.premium.practiceTimeLimit.replace("{limit}", "18")),
      ).toBe(true),
    );
    await save();
    const saved = harness.replacePracticeTimes.mock.calls[0]![1] as unknown[];
    expect(saved).toHaveLength(18);
  });

  it("Premium は切らず、知らせもしない", async () => {
    setup({ row: row19() });
    harness.subscription = { plan: "premium", status: "active", premium_expires_at: null };
    await renderPracticeTabFormScreen();
    await save();
    const saved = harness.replacePracticeTimes.mock.calls[0]![1] as unknown[];
    expect(saved).toHaveLength(19);
    expect(noticesText()).not.toContain(ja.forms.premium.practiceTimeLimit.replace("{limit}", "18"));
  });
});

describe("consume の失敗 (§1.6 個人、成功条件 24)", () => {
  it("1 回失敗したら 1 回だけ再試行する", async () => {
    let n = 0;
    const fake = setup({
      consume: () => (++n === 1 ? { data: null, error: { message: "network" } } : { data: "ok", error: null }),
    });
    await renderPracticeTabFormScreen();
    await save();
    await waitFor(() => expect(fake.rpcCalls("consume_scanner_handoff")).toHaveLength(2));
    await waitFor(() => expect(harness.goBack).toHaveBeenCalledTimes(1));
  });

  it("2 回とも失敗したら「練習ログは保存されています」を出して閉じる (3 回目は呼ばない)", async () => {
    const fake = setup({ consume: { data: null, error: { message: "network" } } });
    await renderPracticeTabFormScreen();
    await save();
    await waitFor(() => expect(fake.rpcCalls("consume_scanner_handoff")).toHaveLength(2));
    await waitFor(() => expect(noticesText()).toMatch(/練習ログは保存されています/));
    await waitFor(() => expect(harness.goBack).toHaveBeenCalledTimes(1));
    expect(fake.rpcCalls("consume_scanner_handoff")).toHaveLength(2);
  });

  it("ログの保存に失敗したら consume を呼ばない", async () => {
    const fake = setup();
    harness.replacePracticeTimes.mockRejectedValue(new Error("boom"));
    await renderPracticeTabFormScreen();
    await save();
    expect(fake.rpcCalls("consume_scanner_handoff")).toEqual([]);
    expect(harness.goBack).not.toHaveBeenCalled();
  });
});

describe("解析結果の形が不正", () => {
  it("取り込まず「形式が不正」を出す (既定メニューのまま)", async () => {
    setup({ row: scannerHandoffRow({ menu: { distance: 4001, repCount: 6, setCount: 3, circle: 90, description: "" } }) });
    await renderPracticeTabFormScreen();
    await waitFor(() => expect(document.body.textContent + noticesText()).toMatch(/形式が不正/));
  });
});

describe("チームの新しい練習 (origin: teamAdmin、A3、成功条件 17)", () => {
  it("練習を保存したら TeamPracticeLogBulkForm に replace で進み、scannerHandoffId を引き継ぐ (goBack しない・consume しない)", async () => {
    const fake = setup({
      params: { teamId: "team-1", date: "2026-12-06", origin: "teamAdmin", scannerHandoffId: H },
    });
    harness.teamMembers = [{ user_id: "user-1", role: "admin" }];
    await renderPracticeTabFormScreen();
    fireEvent.change(screen.getByPlaceholderText("例: Swim, AM, 16:00"), { target: { value: "朝練" } });
    await save();

    expect(harness.createPractice).toHaveBeenCalledTimes(1);
    expect(harness.createPractice.mock.calls[0]![0]).toEqual(
      expect.objectContaining({ team_id: "team-1", date: "2026-12-06", title: "朝練" }),
    );
    const practiceId = (harness.createPractice.mock.calls[0]![0] as { id: string }).id;
    await waitFor(() =>
      expect(harness.replace).toHaveBeenCalledWith("TeamPracticeLogBulkForm", {
        practiceId,
        teamId: "team-1",
        scannerHandoffId: H,
      }),
    );
    expect(harness.goBack).not.toHaveBeenCalled();
    expect(harness.createLog).not.toHaveBeenCalled();
    expect(fake.rpcCalls("consume_scanner_handoff")).toEqual([]);
  });

  it("scannerHandoffId が無い管理者の新規作成は従来どおり goBack", async () => {
    setup({ params: { teamId: "team-1", date: "2026-12-06", origin: "teamAdmin" } });
    harness.teamMembers = [{ user_id: "user-1", role: "admin" }];
    await renderPracticeTabFormScreen();
    await save();
    await waitFor(() => expect(harness.goBack).toHaveBeenCalledTimes(1));
    expect(harness.replace).not.toHaveBeenCalled();
  });
});

describe("通常の開き方 (回帰、成功条件 39)", () => {
  it("scannerHandoffId が無ければ受け渡しを読まず、consume も呼ばない", async () => {
    const fake = setup({ params: { date: "2026-12-06", initialTab: "practice" } });
    await renderPracticeTabFormScreen();
    await save();
    expect(fake.readTables()).not.toContain("scanner_handoffs");
    expect(fake.rpcCalls("consume_scanner_handoff")).toEqual([]);
    // 既定メニューは未編集なので保存しない (従来どおり)
    expect(harness.createLog).not.toHaveBeenCalled();
    await waitFor(() => expect(harness.goBack).toHaveBeenCalledTimes(1));
  });
});
