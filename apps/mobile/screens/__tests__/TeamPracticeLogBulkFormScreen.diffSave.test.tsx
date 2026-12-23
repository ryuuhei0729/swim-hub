/**
 * TeamPracticeLogBulkFormScreen — 練習ログの代理入力を差分で保存する (Sprint Contract fix5 D3、mobile)
 *
 * 回帰テストで見つかった不具合 (群1・OPS-17) の画面側:
 *   TEAM-50  メモ・タグが違うログ (E と H) が1つのメニューにまとめられ、先頭の値が全員に書かれていた → 別メニューに分ける
 *   OPS-11   A のメモ・タグが、B を直しただけの保存で消えていた → 変えていないログは送らない
 *   OPS-12   サークル 0 / null のログを開くと「1分30秒」になり、そのまま保存すると 90 になっていた → 空欄で読み、値を変えない
 *   OPS-15   対象から外した E のログが確認なしに消え、B が E のメモを引き継いでいた → 名前を挙げて確認し、了承したら E だけ消す
 *   OPS-43   除名した F のログが消えていた → 編集の範囲外として触らず、「変更されないログ」の件数を出す
 *   OPS-47   非泳者のログが「全選択」の付け直しで消えていた → 同上
 *   TEAM-10  出席した非泳者が既定の対象に入っていた → 既定の対象は active な泳者だけ
 *   境界     変更 0 件なら RPC を呼ばない / 通信エラーのあと保存し直しても新しいログを二重に作らない / 同じ人の同じメニュー2件 (#n)
 *
 * 保存は save_team_practice_logs({ p_practice_id, p_logs, p_delete_log_ids }) (RPC の契約は fix5-checklist.md)。
 * 旧 replace_practice_logs は呼ばない。
 * 対象選択モーダル (MemberSelectModal) は harness の stub。「stub-member-confirm」で harness.memberIdsToConfirm を決定する。
 */
import { harness, latestMemberSelectProps, renderTeamPracticeLogBulkScreen, resetTeamPracticeLogBulkHarness } from "./teamPracticeLogBulkScreenHarness";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { Alert } from "react-native";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ja from "@apps/shared/messages/ja.json";
import { createScannerHandoffSupabaseFake, type RpcResult } from "./scannerHandoffSupabaseFake";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MEMO_PLACEHOLDER = ja.teamsAdmin.practiceLog.memoPlaceholder;
const TIME_PLACEHOLDER = ja.teams.record.timePlaceholder;

interface SavedLog {
  id: string;
  user_id: string;
  note: string | null;
  circle: number | null;
  tag_ids: string[];
  practice_times: Array<{ set_number: number; rep_number: number; time: number }>;
}

const MEMBERS = {
  admin: { user_id: "admin-1", role: "admin", is_swimmer: true, users: { name: "管理者太郎" } },
  A: { user_id: "user-a", role: "user", is_swimmer: true, users: { name: "Aさん" } },
  B: { user_id: "user-b", role: "user", is_swimmer: true, users: { name: "Bさん" } },
  K: { user_id: "user-k", role: "user", is_swimmer: true, users: { name: "主将Kさん" } },
  E: { user_id: "user-e", role: "user", is_swimmer: true, users: { name: "Eさん" } },
  H: { user_id: "user-h", role: "user", is_swimmer: true, users: { name: "Hさん" } },
  G: { user_id: "user-g", role: "user", is_swimmer: true, users: { name: "Gさん" } },
  N: { user_id: "user-n", role: "user", is_swimmer: false, users: { name: "非泳者Nさん" } },
};

function tag(id: string, name: string, userId: string) {
  return { id, name, color: "#111111", user_id: userId, created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T00:00:00Z" };
}

function logRow(
  id: string,
  userId: string,
  opts: { note?: string | null; circle?: number | null; tags?: ReturnType<typeof tag>[]; times?: number[] } = {},
) {
  return {
    id,
    user_id: userId,
    style: "Fr",
    swim_category: "Swim",
    distance: 100,
    rep_count: 4,
    set_count: 1,
    circle: opts.circle === undefined ? 90 : opts.circle,
    note: opts.note === undefined ? null : opts.note,
    practice_log_tags: (opts.tags ?? []).map((t) => ({ practice_tags: t })),
    practice_times: (opts.times ?? []).map((time, i) => ({ id: `${id}-t${i + 1}`, set_number: 1, rep_number: i + 1, time })),
  };
}

const TAG_E = tag("tag-e", "Eタグ", "user-e");
const TAG_H = tag("tag-h", "Hタグ", "user-h");
const TAG_A = tag("tag-a", "Aタグ", "user-a");

const saveOk = (args: Record<string, unknown>): RpcResult => ({
  data: { success: true, log_ids: ((args.p_logs as SavedLog[] | undefined) ?? []).map((l) => l.id) },
  error: null,
});

function setup(opts: {
  logs: unknown[];
  members: Array<(typeof MEMBERS)[keyof typeof MEMBERS]>;
  attendance?: Array<{ user_id: string; status: string }>;
  save?: (args: Record<string, unknown>) => RpcResult;
}) {
  const fake = createScannerHandoffSupabaseFake({
    userId: "admin-1",
    tables: {
      practices: [{ id: "practice-1", date: "2026-12-10", place: "市民プール" }],
      practice_logs: opts.logs,
      team_attendance: opts.attendance ?? [],
    },
    rpc: {
      save_team_practice_logs: opts.save ?? saveOk,
      replace_practice_logs: { data: { success: true, log_ids: [] }, error: null },
    },
  });
  harness.supabase = fake.supabase;
  harness.members = [MEMBERS.admin, ...opts.members];
  return fake;
}

/** 保存の RPC に渡った引数 (呼ばれた順) */
function saveCalls(fake: ReturnType<typeof setup>) {
  return fake.rpcCalls("save_team_practice_logs") as Array<{ p_practice_id: string; p_logs: SavedLog[]; p_delete_log_ids?: string[] }>;
}

function tabCount(): number {
  return document.querySelectorAll('[testid^="item-tab-"]:not([testid^="item-tab-remove"]):not([testid="item-tab-add"])').length;
}

async function selectTab(n: number) {
  const tab = document.querySelector(`[testid="item-tab-${n}"]`);
  if (!tab) throw new Error(`タブ ${n} がありません`);
  await act(async () => {
    fireEvent.click(tab);
  });
}

function memoValue(): string {
  return (screen.getByPlaceholderText(MEMO_PLACEHOLDER) as HTMLInputElement).value;
}

/** 表示中のメニューで、名前の付いたメンバーのカードのタイム入力欄 */
function timeInputsOf(name: string): HTMLInputElement[] {
  const label = screen.getByText(name);
  const card = label.parentElement;
  if (!card) throw new Error(`${name} のカードがありません`);
  return Array.from(card.querySelectorAll(`input[placeholder="${TIME_PLACEHOLDER}"]`));
}

async function typeTime(name: string, index: number, value: string) {
  const input = timeInputsOf(name)[index];
  if (!input) throw new Error(`${name} の ${index + 1} 本目の入力欄がありません`);
  await act(async () => {
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value } });
  });
}

/** 表示中のメニューの対象を選び直す (stub の決定) */
async function chooseMembers(userIds: string[]) {
  await act(async () => {
    fireEvent.click(screen.getByText(ja.teamsAdmin.practiceLog.selectUsersButton));
  });
  harness.memberIdsToConfirm = userIds;
  await act(async () => {
    fireEvent.click(screen.getByText("stub-member-confirm"));
  });
}

async function pressSave() {
  await act(async () => {
    fireEvent.click(screen.getByText(ja.teamsAdmin.practiceLog.saveButton));
  });
}

function alertTexts(): string[] {
  return vi.mocked(Alert.alert).mock.calls.map((c) => `${String(c[0] ?? "")}\n${String(c[1] ?? "")}`);
}

/** 最後の Alert のボタン */
function lastAlertButtons() {
  const calls = vi.mocked(Alert.alert).mock.calls;
  return (calls[calls.length - 1]?.[2] ?? []) as Array<{ text?: string; style?: string; onPress?: () => void }>;
}

beforeEach(() => {
  resetTeamPracticeLogBulkHarness();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("TEAM-50: メモ・タグが違うログは別のメニューに分ける", () => {
  it("E (Eのメモ・Eタグ) と H (Hの秘密メモ・Hタグ) は別のタブになり、それぞれ自分のメモで表示される", async () => {
    setup({
      members: [MEMBERS.E, MEMBERS.H, MEMBERS.G],
      logs: [
        logRow("log-e", "user-e", { note: "Eのメモ", tags: [TAG_E], times: [75] }),
        logRow("log-h", "user-h", { note: "Hの秘密メモ", tags: [TAG_H], times: [76] }),
      ],
    });
    await renderTeamPracticeLogBulkScreen();

    expect(tabCount()).toBe(2);
    expect(memoValue()).toBe("Eのメモ");
    expect(screen.getByText("Eさん")).toBeTruthy();
    expect(screen.queryByText("Hさん")).toBeNull();
    await selectTab(2);
    expect(memoValue()).toBe("Hの秘密メモ");
    expect(screen.getByText("Hさん")).toBeTruthy();
  });

  it("E のメニューに G を足して G のタイムだけ入れて保存すると、送るのは G の新しいログだけ (E のメニューの値)", async () => {
    const fake = setup({
      members: [MEMBERS.E, MEMBERS.H, MEMBERS.G],
      logs: [
        logRow("log-e", "user-e", { note: "Eのメモ", tags: [TAG_E], times: [75] }),
        logRow("log-h", "user-h", { note: "Hの秘密メモ", tags: [TAG_H], times: [76] }),
      ],
    });
    await renderTeamPracticeLogBulkScreen();

    await chooseMembers(["user-e", "user-g"]);
    await typeTime("Gさん", 0, "80.00");
    await pressSave();

    await waitFor(() => expect(saveCalls(fake)).toHaveLength(1));
    const call = saveCalls(fake)[0]!;
    expect(call.p_practice_id).toBe("practice-1");
    expect(call.p_logs).toHaveLength(1);
    const g = call.p_logs[0]!;
    expect(g.user_id).toBe("user-g");
    expect(g.id).toMatch(UUID_RE);
    expect(["log-e", "log-h"]).not.toContain(g.id);
    expect(g.note).toBe("Eのメモ");
    expect(g.tag_ids).toEqual(["tag-e"]);
    expect(g.practice_times).toEqual([{ set_number: 1, rep_number: 1, time: 80 }]);
    expect(call.p_delete_log_ids ?? []).toEqual([]);
    expect(fake.rpcCalls("replace_practice_logs")).toHaveLength(0);
  });
});

describe("OPS-11: 変えていない人のログは送らない", () => {
  it("A (メモ・タグあり) と、主将 K・B (メモなし) のログがある練習で、B のタイムだけ直すと B のログだけを同じ id で送る", async () => {
    const fake = setup({
      members: [MEMBERS.A, MEMBERS.K, MEMBERS.B],
      logs: [
        logRow("log-k", "user-k", { times: [65] }),
        logRow("log-a", "user-a", { note: "Aのメモ", tags: [TAG_A], times: [60.5] }),
        logRow("log-b", "user-b", { times: [70] }),
      ],
    });
    await renderTeamPracticeLogBulkScreen();

    // K と B は同じメニュー (1つ目のタブ)、A はメモ・タグが違うので別のタブ
    expect(tabCount()).toBe(2);
    expect(screen.getByText("Bさん")).toBeTruthy();
    await typeTime("Bさん", 0, "69.00");
    await pressSave();

    await waitFor(() => expect(saveCalls(fake)).toHaveLength(1));
    const { p_logs, p_delete_log_ids } = saveCalls(fake)[0]!;
    expect(p_logs.map((l) => [l.id, l.user_id])).toEqual([["log-b", "user-b"]]);
    expect(p_logs[0]!.practice_times).toEqual([{ set_number: 1, rep_number: 1, time: 69 }]);
    expect(p_logs[0]!.note ?? "").toBe("");
    expect(p_logs[0]!.tag_ids).toEqual([]);
    expect(p_delete_log_ids ?? []).toEqual([]);
  });
});

describe("OPS-12: サークル 0 / null は空欄で読み、触らなければ値を変えない", () => {
  it.each([
    ["0", 0],
    ["null", null],
  ] as const)("サークル %s のログを開くとサークル欄は空で、タイムだけ直して保存しても circle は %s のまま送る", async (_label, circle) => {
    const fake = setup({ members: [MEMBERS.B], logs: [logRow("log-b", "user-b", { circle, times: [70] })] });
    await renderTeamPracticeLogBulkScreen();

    expect((document.querySelector('[data-testid="practice-circle-min"]') as HTMLInputElement).value).toBe("");
    expect((document.querySelector('[data-testid="practice-circle-sec"]') as HTMLInputElement).value).toBe("");

    await typeTime("Bさん", 0, "69.00");
    await pressSave();

    await waitFor(() => expect(saveCalls(fake)).toHaveLength(1));
    expect(saveCalls(fake)[0]!.p_logs.map((l) => [l.id, l.circle])).toEqual([["log-b", circle]]);
  });

  it("サークル 0 のログを開いて何も変えずに保存すると、RPC を呼ばない (DB の circle は 0 のまま)", async () => {
    const fake = setup({ members: [MEMBERS.B], logs: [logRow("log-b", "user-b", { circle: 0, times: [70] })] });
    await renderTeamPracticeLogBulkScreen();
    await pressSave();

    await waitFor(() => expect(harness.goBack.mock.calls.length + harness.toast.success.mock.calls.length + vi.mocked(Alert.alert).mock.calls.length).toBeGreaterThan(0));
    expect(saveCalls(fake)).toHaveLength(0);
    expect(fake.rpcCalls("replace_practice_logs")).toHaveLength(0);
  });
});

describe("OPS-15: 対象から外した人のログは、名前を挙げて確認してから削除する", () => {
  async function renderEAndB() {
    const fake = setup({
      members: [MEMBERS.E, MEMBERS.B],
      logs: [
        logRow("log-e", "user-e", { note: "共通メモ", times: [75] }),
        logRow("log-b", "user-b", { note: "共通メモ", times: [70] }),
      ],
    });
    await renderTeamPracticeLogBulkScreen();
    await chooseMembers(["user-b"]);
    return fake;
  }

  it("E を外して保存すると、E の名前と「削除」を含む確認が出て、まだ何も送らない", async () => {
    const fake = await renderEAndB();
    await pressSave();

    const texts = alertTexts();
    expect(texts.some((t) => t.includes("Eさん") && t.includes("削除"))).toBe(true);
    expect(saveCalls(fake)).toHaveLength(0);
  });

  it("確認でキャンセルすると何も送らない", async () => {
    const fake = await renderEAndB();
    await pressSave();
    const cancel = lastAlertButtons().find((b) => b.style === "cancel");
    expect(cancel).toBeDefined();
    await act(async () => {
      cancel!.onPress?.();
    });

    expect(saveCalls(fake)).toHaveLength(0);
    expect(fake.rpcCalls("replace_practice_logs")).toHaveLength(0);
  });

  it("了承すると E のログだけを削除に挙げて送り、B のログ (メモ) は送らない", async () => {
    const fake = await renderEAndB();
    await pressSave();
    const confirm = lastAlertButtons().find((b) => b.style !== "cancel");
    expect(confirm).toBeDefined();
    await act(async () => {
      confirm!.onPress?.();
    });

    await waitFor(() => expect(saveCalls(fake)).toHaveLength(1));
    const { p_logs, p_delete_log_ids } = saveCalls(fake)[0]!;
    expect(p_delete_log_ids).toEqual(["log-e"]);
    expect(p_logs).toEqual([]);
  });
});

describe("OPS-43 / OPS-47: 除名した人・非泳者のログは編集の範囲外 (触らない・件数を出す)", () => {
  it("除名した F のログはメニューに出ず、「変更されない」ログ 1 件の注記が出る。B を直して保存しても F のログは送らない", async () => {
    const fake = setup({
      members: [MEMBERS.B],
      logs: [logRow("log-f", "user-f", { times: [77] }), logRow("log-b", "user-b", { times: [70] })],
    });
    await renderTeamPracticeLogBulkScreen();

    expect(screen.queryByText(ja.teams.mobile.unnamedMember)).toBeNull();
    const note = Array.from(document.querySelectorAll("span, div")).find(
      (el) => /変更され/.test(el.textContent ?? "") && /1/.test(el.textContent ?? "") && el.children.length === 0,
    );
    expect(note, "「変更されないログ 1 件」の注記が無い").toBeDefined();

    await typeTime("Bさん", 0, "69.00");
    await pressSave();

    await waitFor(() => expect(saveCalls(fake)).toHaveLength(1));
    const { p_logs, p_delete_log_ids } = saveCalls(fake)[0]!;
    expect(p_logs.map((l) => l.id)).toEqual(["log-b"]);
    expect(p_delete_log_ids ?? []).not.toContain("log-f");
    expect(alertTexts().some((t) => t.includes("削除"))).toBe(false);
  });

  it("非泳者 N のログは候補にもメニューにも出ず、対象を選び直して保存しても N のログは削除しない", async () => {
    const fake = setup({
      members: [MEMBERS.N, MEMBERS.B, MEMBERS.G],
      logs: [logRow("log-n", "user-n", { note: "Nのメモ", times: [80] }), logRow("log-b", "user-b", { note: "Nのメモ", times: [70] })],
    });
    await renderTeamPracticeLogBulkScreen();

    expect(screen.queryByText("非泳者Nさん")).toBeNull();
    await chooseMembers(["user-b", "user-g"]);
    expect(latestMemberSelectProps()?.members.map((m) => m.user_id)).not.toContain("user-n");
    await pressSave();

    await waitFor(() => expect(saveCalls(fake)).toHaveLength(1));
    const { p_logs, p_delete_log_ids } = saveCalls(fake)[0]!;
    expect(p_delete_log_ids ?? []).not.toContain("log-n");
    expect(p_logs.map((l) => l.user_id)).toEqual(["user-g"]);
    expect(alertTexts().some((t) => t.includes("非泳者Nさん"))).toBe(false);
  });
});

describe("TEAM-10: 既定の対象は active な泳者だけ", () => {
  it("非泳者 N が出席していても、新しい練習の既定の対象に入らず、保存しても N のログは作らない", async () => {
    const fake = setup({
      members: [MEMBERS.B, MEMBERS.N, MEMBERS.G],
      logs: [],
      attendance: [
        { user_id: "user-b", status: "present" },
        { user_id: "user-n", status: "present" },
        { user_id: "user-g", status: "absent" },
      ],
    });
    await renderTeamPracticeLogBulkScreen();

    expect(screen.getByText("Bさん")).toBeTruthy();
    expect(screen.queryByText("非泳者Nさん")).toBeNull();

    await pressSave();
    await waitFor(() => expect(saveCalls(fake)).toHaveLength(1));
    expect(saveCalls(fake)[0]!.p_logs.map((l) => l.user_id)).toEqual(["user-b"]);
  });

  it("メニューを足したときの既定の対象にも非泳者は入らない", async () => {
    setup({
      members: [MEMBERS.B, MEMBERS.N],
      logs: [],
      attendance: [
        { user_id: "user-b", status: "present" },
        { user_id: "user-n", status: "present" },
      ],
    });
    await renderTeamPracticeLogBulkScreen();
    await act(async () => {
      fireEvent.click(document.querySelector('[testid="item-tab-add"]')!);
    });

    expect(tabCount()).toBe(2);
    expect(screen.getByText("Bさん")).toBeTruthy();
    expect(screen.queryByText("非泳者Nさん")).toBeNull();
  });
});

describe("境界条件", () => {
  it("何も変えずに保存すると、どの RPC も呼ばずに終える (エラーを出さない)", async () => {
    const fake = setup({
      members: [MEMBERS.E, MEMBERS.B],
      logs: [logRow("log-e", "user-e", { note: "Eのメモ", times: [75] }), logRow("log-b", "user-b", { times: [70] })],
    });
    await renderTeamPracticeLogBulkScreen();
    await pressSave();

    await waitFor(() => expect(harness.goBack.mock.calls.length + harness.toast.success.mock.calls.length + vi.mocked(Alert.alert).mock.calls.length).toBeGreaterThan(0));
    expect(saveCalls(fake)).toHaveLength(0);
    expect(fake.rpcCalls("replace_practice_logs")).toHaveLength(0);
    expect(alertTexts().some((t) => t.includes(ja.teamsAdmin.practiceLog.errorSave) || t.includes(ja.teamsAdmin.practiceLog.errorAtLeastOne))).toBe(false);
  });

  it("通信エラーで保存に失敗したらエラーを出して入力を残し、保存し直したときは同じ id で送る (新しいログを二重に作らない)", async () => {
    let attempt = 0;
    const fake = setup({
      members: [MEMBERS.B, MEMBERS.G],
      logs: [logRow("log-b", "user-b", { times: [70] })],
      save: (args) => {
        attempt += 1;
        return attempt === 1 ? { data: null, error: { message: "TypeError: Network request failed" } } : saveOk(args);
      },
    });
    await renderTeamPracticeLogBulkScreen();
    await chooseMembers(["user-b", "user-g"]);
    await typeTime("Gさん", 0, "80.00");

    await pressSave();
    await waitFor(() => expect(saveCalls(fake)).toHaveLength(1));
    await waitFor(() => expect(alertTexts().some((t) => t.includes(ja.common.error))).toBe(true));
    expect(timeInputsOf("Gさん")[0]!.value).not.toBe("");
    expect(harness.goBack).not.toHaveBeenCalled();

    await pressSave();
    await waitFor(() => expect(saveCalls(fake)).toHaveLength(2));
    const [first, second] = saveCalls(fake);
    const firstG = first!.p_logs.find((l) => l.user_id === "user-g");
    const secondG = second!.p_logs.find((l) => l.user_id === "user-g");
    expect(firstG?.id).toMatch(UUID_RE);
    expect(secondG?.id).toBe(firstG?.id);
  });

  it("同じ人に同じメニューのログが2件ある (#n) と別のタブになり、2件目だけ直すと2件目だけを送る", async () => {
    const fake = setup({
      members: [MEMBERS.B],
      logs: [logRow("log-b1", "user-b", { times: [60] }), logRow("log-b2", "user-b", { times: [70] })],
    });
    await renderTeamPracticeLogBulkScreen();

    expect(tabCount()).toBe(2);
    await selectTab(2);
    await typeTime("Bさん", 0, "71.00");
    await pressSave();

    await waitFor(() => expect(saveCalls(fake)).toHaveLength(1));
    expect(saveCalls(fake)[0]!.p_logs.map((l) => [l.id, l.practice_times.map((t) => t.time)])).toEqual([["log-b2", [71]]]);
  });

  it("新しい練習で対象の2人を保存すると、2人分の新しいログをそれぞれ別の id で送る", async () => {
    const fake = setup({
      members: [MEMBERS.B, MEMBERS.G],
      logs: [],
      attendance: [
        { user_id: "user-b", status: "present" },
        { user_id: "user-g", status: "present" },
      ],
    });
    await renderTeamPracticeLogBulkScreen();
    await pressSave();

    await waitFor(() => expect(saveCalls(fake)).toHaveLength(1));
    const ids = saveCalls(fake)[0]!.p_logs.map((l) => l.id);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
    for (const id of ids) expect(id).toMatch(UUID_RE);
  });
});

// =============================================================================
// reviewer 指摘 (2026-12-17): 編集中にメンバーの一覧が変わっても、読み込み済みのログを勝手に削除に回さない
// =============================================================================
describe("編集中にメンバーの一覧が変わったとき", () => {
  it("開いた後に E が非泳者になっても、そのまま保存して E の読み込み済みのログを削除に入れない (確認も出さない)", async () => {
    const fake = setup({
      members: [MEMBERS.E, MEMBERS.B],
      logs: [logRow("log-e", "user-e", { note: "共通メモ", times: [75] }), logRow("log-b", "user-b", { note: "共通メモ", times: [70] })],
    });
    await renderTeamPracticeLogBulkScreen();
    expect(screen.getByText("Eさん")).toBeTruthy();

    // 開いた後に、別の管理者が E を非泳者にした (メンバーの一覧の取り直しで is_swimmer が false になる)
    harness.members = harness.members.map((m) => (m.user_id === "user-e" ? { ...m, is_swimmer: false } : m));
    await typeTime("Bさん", 0, "69.00");
    // 一覧の変更が画面に届いている (対象選択の候補から E が消えた) ことを先に確かめる
    expect(latestMemberSelectProps()?.members.map((m) => m.user_id)).not.toContain("user-e");
    await pressSave();

    await waitFor(() => expect(saveCalls(fake)).toHaveLength(1));
    const { p_logs, p_delete_log_ids } = saveCalls(fake)[0]!;
    expect(p_delete_log_ids ?? []).not.toContain("log-e");
    expect(p_logs.map((l) => l.id)).toEqual(["log-b"]);
    expect(alertTexts().some((t) => t.includes("Eさん") && t.includes("削除"))).toBe(false);
  });
});

// =============================================================================
// 2026-12-17 追加: 編集中に除名された人 (保存時点で現役でない読み込み済みの人)
//   削除にも書き換えにも回さず「変更されないログ N 件」に数える。RPC が not an active member で拒否したら専用の案内を出す
// =============================================================================
describe("編集中に除名された人", () => {
  it("開いた後に E が除名されても、そのまま保存して E のログを削除にも書き換えにも回さず、変更されないログに数える", async () => {
    const fake = setup({
      members: [MEMBERS.E, MEMBERS.B],
      logs: [logRow("log-e", "user-e", { note: "共通メモ", times: [75] }), logRow("log-b", "user-b", { note: "共通メモ", times: [70] })],
    });
    await renderTeamPracticeLogBulkScreen();
    expect(screen.getByText("Eさん")).toBeTruthy();

    // 開いた後に E が除名された (現役メンバーの一覧から消える)
    harness.members = harness.members.filter((m) => m.user_id !== "user-e");
    await typeTime("Bさん", 0, "69.00");
    await pressSave();

    await waitFor(() => expect(saveCalls(fake)).toHaveLength(1));
    const { p_logs, p_delete_log_ids } = saveCalls(fake)[0]!;
    expect(p_delete_log_ids ?? []).not.toContain("log-e");
    expect(p_logs.map((l) => l.id)).toEqual(["log-b"]);
    expect(alertTexts().some((t) => t.includes("削除"))).toBe(false);
    await waitFor(() =>
      expect(document.querySelector('[testid="team-practice-log-unchanged-note"]')?.textContent ?? "").toContain(
        ja.teamsAdmin.practiceLog.unchangedLogsNote.replace("{count}", "1"),
      ),
    );
  });

  it("RPC が「現役メンバーでない」で拒否したら、メンバーの状態が変わった旨の案内を出す", async () => {
    setup({
      members: [MEMBERS.B],
      logs: [logRow("log-b", "user-b", { times: [70] })],
      save: () => ({ data: null, error: { message: "not authorized: user_id is not an active member of the team", code: "42501" } }),
    });
    await renderTeamPracticeLogBulkScreen();
    await typeTime("Bさん", 0, "69.00");
    await pressSave();

    await waitFor(() => expect(alertTexts().some((t) => t.includes(ja.teamsAdmin.practiceLog.errorMembersChanged))).toBe(true));
    expect(harness.goBack).not.toHaveBeenCalled();
  });
});

// =============================================================================
// 2026-12-17 追加: 空のサークル欄のプレースホルダは「--」(1:30 が入っているように見せない)
// =============================================================================
describe("サークル欄のプレースホルダ", () => {
  it("サークル 0 のログを開くと、分・秒の欄は空で、プレースホルダは「--」", async () => {
    setup({ members: [MEMBERS.B], logs: [logRow("log-b", "user-b", { circle: 0, times: [70] })] });
    await renderTeamPracticeLogBulkScreen();

    const min = document.querySelector('[data-testid="practice-circle-min"]') as HTMLInputElement;
    const sec = document.querySelector('[data-testid="practice-circle-sec"]') as HTMLInputElement;
    expect([min.value, sec.value]).toEqual(["", ""]);
    expect([min.getAttribute("placeholder"), sec.getAttribute("placeholder")]).toEqual(["--", "--"]);
  });
});
