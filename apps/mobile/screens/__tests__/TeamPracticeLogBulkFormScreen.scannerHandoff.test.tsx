/**
 * TeamPracticeLogBulkFormScreen — SwimHub Scanner の解析結果をチームの練習ログに取り込む
 *
 * 仕様: docs/specs/scanner-handoff.md §1.6 (チーム) / §2 A5 / §3、付録 A-3 (案 1)
 * 成功条件: 16 / 18 / 19 / 20 / 48 / 49
 *
 * 前提 (★ は QA が決めた名前・形):
 *   route params に scannerHandoffId (MainStackParamList.TeamPracticeLogBulkForm に追加)
 *   行は supabase.from("scanner_handoffs") から読み (useScannerHandoffQuery。フックの置き場所は問わない)、
 *   parseScannerHandoffPayload を通して TimesheetScanModal の initialResult に渡す。読み込み完了後に visible=true
 *   取り込みの間だけバナー「SwimHub Scanner から読み込みました」と「解析結果を開く」を出す
 *   handleScanApply の上限 Alert の見出しは取り込み時だけ common.notice (「お知らせ」)
 *   保存成功 (save_team_practice_logs の成功直後) に AsyncStorage へ scannerHandoffSaved:{userId}:{handoffId} = practiceId を書き、
 *   その後 consume_scanner_handoff({ p_id, p_practice_id }) を呼ぶ。失敗は 1 回だけ再試行。成功したらマーカーを消す。
 *   2 回とも失敗したらマーカーを残し、「練習ログは保存されています」を Alert か toast で出す
 *   保存後の戻りは goBack のまま
 *
 * TimesheetScanModal は stub (props を記録する)。モーダル自体の initialResult の挙動は
 * components/teams/__tests__/TimesheetScanModal.test.tsx で見る。
 */

import { harness, latestScanModalProps, renderTeamPracticeLogBulkScreen, resetTeamPracticeLogBulkHarness } from "./teamPracticeLogBulkScreenHarness";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Alert } from "react-native";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ja from "@apps/shared/messages/ja.json";
import { createScannerHandoffSupabaseFake, scannerHandoffRow, type RpcResult } from "./scannerHandoffSupabaseFake";

const H = "8f5b8c2e-1a2b-4c3d-9e8f-0123456789ab";
const MARKER_KEY = `scannerHandoffSaved:admin-1:${H}`;

type Fake = ReturnType<typeof createScannerHandoffSupabaseFake>;

function times(n: number) {
  return Array.from({ length: n }, (_, i) => ({ setNumber: Math.floor(i / 6) + 1, repNumber: (i % 6) + 1, time: 60 + i }));
}

/** 1 人目 18 件、2 人目 19 件 (Free の上限 18 を 1 件超える) */
const DRAFTS = [
  {
    style: "Fr",
    distance: 100,
    reps: 6,
    sets: 4,
    circle: 90,
    note: "6x3x100 Hard",
    members: [
      { userId: "member-1", times: times(18) },
      { userId: "member-2", times: times(19) },
    ],
  },
];

const EXISTING_LOG = {
  id: "log-a",
  user_id: "member-1",
  style: "Fr",
  swim_category: "Swim",
  distance: 100,
  rep_count: 4,
  set_count: 1,
  circle: 90,
  note: "既存",
  practice_log_tags: [],
  practice_times: [],
};

function setup(opts: { logs?: unknown[]; consume?: RpcResult | (() => RpcResult); withHandoff?: boolean } = {}): Fake {
  const fake = createScannerHandoffSupabaseFake({
    userId: "admin-1",
    tables: {
      practices: [{ id: "practice-1", date: "2026-12-06", place: "市民プール" }],
      practice_logs: opts.logs ?? [],
      team_attendance: [],
      scanner_handoffs: [scannerHandoffRow()],
    },
    rpc: {
      save_team_practice_logs: { data: { success: true, log_ids: ["log-1", "log-2"] }, error: null },
      consume_scanner_handoff: opts.consume ?? { data: "ok", error: null },
      get_scanner_handoff_status: { data: "ok", error: null },
    },
  });
  harness.supabase = fake.supabase;
  if (opts.withHandoff !== false) harness.routeParams = { practiceId: "practice-1", teamId: "team-1", scannerHandoffId: H };
  harness.scanDraftsToApply = DRAFTS;
  return fake;
}

/** 表示中のメニューのメモを直す (差分保存で RPC を呼ばせるため) */
function editMemo() {
  fireEvent.change(screen.getByPlaceholderText(ja.teamsAdmin.practiceLog.memoPlaceholder), { target: { value: "直したメモ" } });
}

/** Alert と toast に出た文言をまとめる */
function noticesText(): string {
  return JSON.stringify([
    ...vi.mocked(Alert.alert).mock.calls.map((c) => c.slice(0, 2)),
    ...harness.toast.error.mock.calls,
    ...harness.toast.show.mock.calls,
    ...harness.toast.success.mock.calls,
  ]);
}

beforeEach(() => {
  resetTeamPracticeLogBulkHarness();
  vi.mocked(AsyncStorage.setItem).mockImplementation(() => Promise.resolve());
  vi.mocked(AsyncStorage.removeItem).mockImplementation(() => Promise.resolve());
  vi.mocked(AsyncStorage.getItem).mockImplementation(() => Promise.resolve(null));
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("解析結果を開く (成功条件 16 / 48)", () => {
  it("読み込みが終わると TimesheetScanModal が解析結果 (initialResult) 付きで開く", async () => {
    setup();
    await renderTeamPracticeLogBulkScreen();

    await waitFor(() => expect(latestScanModalProps()?.visible).toBe(true));
    const initial = latestScanModalProps()!.initialResult as {
      menu: Record<string, unknown>;
      swimmers: Array<{ no: number; style: string }>;
    };
    expect(initial.menu).toEqual({ distance: 100, repCount: 6, setCount: 3, circle: 90, description: "6x3x100 Hard" });
    // parseScannerHandoffPayload を通している (小文字の "fr" が "Fr" になる)
    expect(initial.swimmers.map((s) => [s.no, s.style])).toEqual([
      [1, "Fr"],
      [2, "Fr"],
      [3, "IM"],
    ]);
  });

  it("バナー「SwimHub Scanner から読み込みました」を出し、閉じたモーダルを「解析結果を開く」で開き直せる", async () => {
    setup();
    await renderTeamPracticeLogBulkScreen();
    await waitFor(() => expect(latestScanModalProps()?.visible).toBe(true));
    expect(document.body.textContent).toMatch(/SwimHub Scanner から読み込みました/);

    fireEvent.click(screen.getByText("stub-scan-close"));
    await waitFor(() => expect(latestScanModalProps()?.visible).toBe(false));

    fireEvent.click(screen.getByText(/解析結果を開く/));
    await waitFor(() => expect(latestScanModalProps()?.visible).toBe(true));
    expect(latestScanModalProps()!.initialResult).toBeTruthy();
  });

  it("解析結果の形が不正なら開かず「形式が不正」を出す", async () => {
    const fake = setup();
    fake.state.tables.scanner_handoffs = [scannerHandoffRow({ menu: { distance: 4001, repCount: 6, setCount: 3, circle: 90, description: "" } })];
    await renderTeamPracticeLogBulkScreen();
    await waitFor(() => expect(document.body.textContent + noticesText()).toMatch(/形式が不正/));
    expect(harness.scanModalProps.some((p) => p.visible)).toBe(false);
  });
});

describe("通常の開き方 (成功条件 19 / 39)", () => {
  it("scannerHandoffId が無ければ、受け渡しを読まず、モーダルもバナーも読み取りの入口も出さない", async () => {
    const fake = setup({ withHandoff: false });
    await renderTeamPracticeLogBulkScreen();
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(fake.readTables()).not.toContain("scanner_handoffs");
    expect(harness.scanModalProps.some((p) => p.visible)).toBe(false);
    expect(document.body.textContent).not.toMatch(/SwimHub Scanner から読み込みました|解析結果を開く/);
    expect(screen.queryByText(ja.teamsAdmin.practiceLog.ocrButton)).toBeNull();
    expect(document.querySelector('[testid="team-practice-log-ocr-scan-button"]')).toBeNull();
  });

  it("取り込み中も読み取りの入口 (AI で読み取る) は出さない", async () => {
    setup();
    await renderTeamPracticeLogBulkScreen();
    await waitFor(() => expect(latestScanModalProps()?.visible).toBe(true));
    expect(screen.queryByText(ja.teamsAdmin.practiceLog.ocrButton)).toBeNull();
  });
});

describe("反映 (handleScanApply。成功条件 18 / 49)", () => {
  it("Free で 1 人 1 メニュー 18 件を超えた分は落とし、practiceTimeLimit を見出し「お知らせ」で出す", async () => {
    setup();
    await renderTeamPracticeLogBulkScreen();
    await waitFor(() => expect(latestScanModalProps()?.visible).toBe(true));

    act(() => latestScanModalProps()!.onApply(DRAFTS));

    const limitCall = vi
      .mocked(Alert.alert)
      .mock.calls.find((c) => String(c[1]).includes(ja.forms.premium.practiceTimeLimit.replace("{limit}", "18")));
    expect(limitCall, "practiceTimeLimit の Alert が出ていない").toBeDefined();
    expect(limitCall![0]).toBe(ja.common.notice);
  });

  it("何も入力していない新規の練習では確認なしで置き換える (上書きの確認を出さない)", async () => {
    setup({ logs: [] });
    harness.scanDraftsToApply = [{ ...DRAFTS[0], members: [{ userId: "member-1", times: times(3) }] }];
    await renderTeamPracticeLogBulkScreen();
    await waitFor(() => expect(latestScanModalProps()?.visible).toBe(true));

    act(() => latestScanModalProps()!.onApply(harness.scanDraftsToApply as never));
    expect(vi.mocked(Alert.alert).mock.calls.map((c) => c[0])).not.toContain(
      ja.teamsAdmin.practiceLog.overwriteConfirm.title,
    );
  });

  it("既存ログがある練習では「上書き / 後ろに追加」の確認を出す", async () => {
    setup({ logs: [EXISTING_LOG] });
    await renderTeamPracticeLogBulkScreen();
    await waitFor(() => expect(latestScanModalProps()?.visible).toBe(true));

    act(() => latestScanModalProps()!.onApply([{ ...DRAFTS[0], members: [{ userId: "member-1", times: times(3) }] }] as never));
    expect(vi.mocked(Alert.alert).mock.calls.map((c) => c[0])).toContain(ja.teamsAdmin.practiceLog.overwriteConfirm.title);
  });
});

describe("保存と consume (§1.6 チーム、成功条件 20)", () => {
  async function applyAndSave(fake: Fake) {
    await renderTeamPracticeLogBulkScreen();
    await waitFor(() => expect(latestScanModalProps()?.visible).toBe(true));
    act(() => latestScanModalProps()!.onApply([{ ...DRAFTS[0], members: [{ userId: "member-1", times: times(3) }] }] as never));
    fireEvent.click(screen.getByText("チーム練習ログを保存"));
    await waitFor(() => expect(fake.rpcCalls("save_team_practice_logs")).toHaveLength(1));
  }

  it("保存に成功したら、マーカーを書いてから consume(handoffId, practiceId) を呼び、成功したらマーカーを消して戻る", async () => {
    const fake = setup();
    await applyAndSave(fake);

    await waitFor(() => expect(fake.rpcCalls("consume_scanner_handoff")).toHaveLength(1));
    const args = fake.rpcCalls("consume_scanner_handoff")[0]!;
    expect(args.p_id).toBe(H);
    expect(args.p_practice_id).toBe("practice-1");
    expect(args.p_practice_log_id ?? null).toBeNull();

    // マーカーは save_team_practice_logs の成功後・consume より前に書く
    const setCall = vi.mocked(AsyncStorage.setItem).mock.calls.findIndex((c) => c[0] === MARKER_KEY);
    expect(setCall, "マーカーが書かれていない").toBeGreaterThanOrEqual(0);
    expect(vi.mocked(AsyncStorage.setItem).mock.calls[setCall]![1]).toBe("practice-1");
    const setOrder = vi.mocked(AsyncStorage.setItem).mock.invocationCallOrder[setCall]!;
    const consumeOrder = fake.supabase.rpc.mock.invocationCallOrder[
      fake.supabase.rpc.mock.calls.findIndex((c) => c[0] === "consume_scanner_handoff")
    ]!;
    const replaceOrder = fake.supabase.rpc.mock.invocationCallOrder[
      fake.supabase.rpc.mock.calls.findIndex((c) => c[0] === "save_team_practice_logs")
    ]!;
    expect(replaceOrder).toBeLessThan(setOrder);
    expect(setOrder).toBeLessThan(consumeOrder);

    await waitFor(() => expect(AsyncStorage.removeItem).toHaveBeenCalledWith(MARKER_KEY));
    await waitFor(() => expect(harness.goBack).toHaveBeenCalledTimes(1));
    expect(harness.replace).not.toHaveBeenCalled();
  });

  it("consume が 1 回失敗したら 1 回だけ再試行し、成功したらマーカーを消す", async () => {
    let n = 0;
    const fake = setup({
      consume: () => (++n === 1 ? { data: null, error: { message: "network" } } : { data: "ok", error: null }),
    });
    await applyAndSave(fake);

    await waitFor(() => expect(fake.rpcCalls("consume_scanner_handoff")).toHaveLength(2));
    await waitFor(() => expect(AsyncStorage.removeItem).toHaveBeenCalledWith(MARKER_KEY));
  });

  it("consume が 2 回とも失敗したらマーカーを残し、「練習ログは保存されています」を出す (3 回目は呼ばない)", async () => {
    const fake = setup({ consume: { data: null, error: { message: "network" } } });
    await applyAndSave(fake);

    await waitFor(() => expect(fake.rpcCalls("consume_scanner_handoff")).toHaveLength(2));
    await waitFor(() => expect(noticesText()).toMatch(/練習ログは保存されています/));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(fake.rpcCalls("consume_scanner_handoff")).toHaveLength(2);
    expect(AsyncStorage.removeItem).not.toHaveBeenCalledWith(MARKER_KEY);
  });

  it("consume が already (同じ練習で使用済み) を返したら成功扱いでマーカーを消す", async () => {
    const fake = setup({ consume: { data: "already", error: null } });
    await applyAndSave(fake);
    await waitFor(() => expect(AsyncStorage.removeItem).toHaveBeenCalledWith(MARKER_KEY));
    expect(fake.rpcCalls("consume_scanner_handoff")).toHaveLength(1);
  });

  it("保存 (save_team_practice_logs) が失敗したらマーカーを書かず consume も呼ばない", async () => {
    const fake = setup();
    fake.state.rpcHandlers.save_team_practice_logs = { data: null, error: { message: "boom" } };
    await applyAndSave(fake);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(fake.rpcCalls("consume_scanner_handoff")).toEqual([]);
    expect(vi.mocked(AsyncStorage.setItem).mock.calls.some((c) => c[0] === MARKER_KEY)).toBe(false);
    expect(harness.goBack).not.toHaveBeenCalled();
  });

  it("scannerHandoffId が無い通常の保存では consume もマーカーも使わない", async () => {
    const fake = setup({ withHandoff: false, logs: [EXISTING_LOG] });
    await renderTeamPracticeLogBulkScreen();
    // fix5 D3: 変更 0 件の保存は RPC を呼ばないので、メモを直してから保存する
    editMemo();
    fireEvent.click(screen.getByText("チーム練習ログを保存"));
    await waitFor(() => expect(fake.rpcCalls("save_team_practice_logs")).toHaveLength(1));
    await waitFor(() => expect(harness.goBack).toHaveBeenCalledTimes(1));
    expect(fake.rpcCalls("consume_scanner_handoff")).toEqual([]);
    expect(vi.mocked(AsyncStorage.setItem).mock.calls.some((c) => String(c[0]).startsWith("scannerHandoffSaved:"))).toBe(false);
  });
});

// =============================================================================
// 解析結果を反映しなかった保存では使用済みにしない (docs/specs/scanner-handoff.md §7.2 B1)
// scannerHandoffId で開いても、モーダルを閉じて (反映せずに) 保存したら consume もマーカーも使わない。
// 反映してから保存したときは今までどおり consume する (上の「保存と consume」)
// =============================================================================
describe("解析結果を反映しなかった保存 (§7.2 B1)", () => {
  it("モーダルを閉じて反映せずに保存すると、保存はするが consume もマーカーも使わない", async () => {
    const fake = setup({ logs: [EXISTING_LOG] });
    await renderTeamPracticeLogBulkScreen();
    await waitFor(() => expect(latestScanModalProps()?.visible).toBe(true));

    fireEvent.click(screen.getByText("stub-scan-close"));
    await waitFor(() => expect(latestScanModalProps()?.visible).toBe(false));

    // fix5 D3: 変更 0 件の保存は RPC を呼ばないので、メモを直してから保存する
    editMemo();
    fireEvent.click(screen.getByText("チーム練習ログを保存"));
    await waitFor(() => expect(fake.rpcCalls("save_team_practice_logs")).toHaveLength(1));
    await waitFor(() => expect(harness.goBack).toHaveBeenCalledTimes(1));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });

    expect(fake.rpcCalls("consume_scanner_handoff")).toEqual([]);
    expect(vi.mocked(AsyncStorage.setItem).mock.calls.some((c) => c[0] === MARKER_KEY)).toBe(false);
  });

  it("一度閉じてもバナーから開き直して反映すれば、保存で consume する (対照)", async () => {
    const fake = setup({ logs: [] });
    await renderTeamPracticeLogBulkScreen();
    await waitFor(() => expect(latestScanModalProps()?.visible).toBe(true));
    fireEvent.click(screen.getByText("stub-scan-close"));
    fireEvent.click(screen.getByText(/解析結果を開く/));
    await waitFor(() => expect(latestScanModalProps()?.visible).toBe(true));

    act(() => latestScanModalProps()!.onApply([{ ...DRAFTS[0], members: [{ userId: "member-1", times: times(3) }] }] as never));
    fireEvent.click(screen.getByText("チーム練習ログを保存"));
    await waitFor(() => expect(fake.rpcCalls("consume_scanner_handoff")).toHaveLength(1));
  });

  it("既存ログの上書き / 追加の確認で「キャンセル」したら反映していないので、保存しても consume もマーカーも使わない", async () => {
    const fake = setup({ logs: [EXISTING_LOG] });
    await renderTeamPracticeLogBulkScreen();
    await waitFor(() => expect(latestScanModalProps()?.visible).toBe(true));

    act(() => latestScanModalProps()!.onApply([{ ...DRAFTS[0], members: [{ userId: "member-1", times: times(3) }] }] as never));
    const confirm = vi
      .mocked(Alert.alert)
      .mock.calls.find((c) => c[0] === ja.teamsAdmin.practiceLog.overwriteConfirm.title);
    expect(confirm, "上書き / 追加の確認が出ていない").toBeDefined();
    const buttons = confirm![2] as Array<{ style?: string; onPress?: () => void }>;
    act(() => buttons.find((b) => b.style === "cancel")?.onPress?.());

    // fix5 D3: 変更 0 件の保存は RPC を呼ばないので、メモを直してから保存する
    editMemo();
    fireEvent.click(screen.getByText("チーム練習ログを保存"));
    await waitFor(() => expect(fake.rpcCalls("save_team_practice_logs")).toHaveLength(1));
    await waitFor(() => expect(harness.goBack).toHaveBeenCalledTimes(1));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(fake.rpcCalls("consume_scanner_handoff")).toEqual([]);
    expect(vi.mocked(AsyncStorage.setItem).mock.calls.some((c) => c[0] === MARKER_KEY)).toBe(false);
  });
});
