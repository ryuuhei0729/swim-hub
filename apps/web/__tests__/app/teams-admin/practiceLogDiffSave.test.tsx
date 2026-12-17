/**
 * PracticeLogClient — 練習ログの代理入力を差分で保存する (Sprint Contract fix5 D3、web)
 *
 * mobile (apps/mobile/screens/__tests__/TeamPracticeLogBulkFormScreen.diffSave.test.tsx) と同じ契約を web で確かめる:
 *   TEAM-50 メモ・タグが違うログは別のメニュー / OPS-11 変えていないログは送らない / OPS-12 サークル 0・null は空欄で読み値を変えない /
 *   OPS-15 外した人のログは名前を挙げて確認してから削除 / OPS-43・47 除名者・非泳者のログは範囲外 (触らず件数を出す) /
 *   TEAM-10 既定の対象は active な泳者だけ / 変更 0 件なら RPC を呼ばない / 通信エラーの後の再保存で二重に作らない
 * 保存は supabase.rpc("save_team_practice_logs", { p_practice_id, p_logs, p_delete_log_ids }) (契約は fix5-checklist.md)。
 * 文言は本物の messages (ja) を通す。
 */
import React from "react";
import { renderWithI18n as render, screen, fireEvent, waitFor, within, act } from "@/__tests__/helpers/teamQueryTestUtils";
import { describe, it, expect, vi, beforeEach } from "vitest";
import ja from "@apps/shared/messages/ja.json";
import type { PracticeTag } from "@apps/shared/types";
import { useAuth } from "@/contexts/AuthProvider";
import { buildAuthContext } from "@/__tests__/utils/authContext";
import PracticeLogClient from "../../../app/[locale]/(authenticated)/teams-admin/[teamId]/practices/[practiceId]/logs/_client/PracticeLogClient";

vi.mock("@/contexts/AuthProvider");
vi.mock("@/i18n/navigation");
vi.mock("@apps/shared/api/teams/groups", () => ({
  TeamGroupsAPI: vi.fn().mockImplementation(() => ({
    list: vi.fn().mockResolvedValue([]),
    listAllMemberships: vi.fn().mockResolvedValue([]),
  })),
}));

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface SavedLog {
  id: string;
  user_id: string;
  note: string | null;
  circle: number | null;
  tag_ids: string[];
  practice_times: Array<{ set_number: number; rep_number: number; time: number }>;
}

const rpc = vi.fn();

const practice = {
  id: "practice-1",
  user_id: "admin-1",
  team_id: "team-1",
  date: "2026-12-10",
  title: null,
  place: null,
  note: null,
  created_at: "2026-12-01T00:00:00Z",
  updated_at: "2026-12-01T00:00:00Z",
  team: { id: "team-1", name: "チーム" },
};

function member(userId: string, name: string, isSwimmer = true) {
  return { id: userId, user_id: userId, role: userId === "admin-1" ? "admin" : "user", is_swimmer: isSwimmer, users: { id: userId, name } };
}
const M = {
  admin: member("admin-1", "管理者太郎"),
  A: member("user-a", "Aさん"),
  B: member("user-b", "Bさん"),
  K: member("user-k", "主将Kさん"),
  E: member("user-e", "Eさん"),
  H: member("user-h", "Hさん"),
  G: member("user-g", "Gさん"),
  N: member("user-n", "非泳者Nさん", false),
};

function tag(id: string, name: string, userId: string): PracticeTag {
  return { id, name, color: "#111111", user_id: userId, created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T00:00:00Z" } as PracticeTag;
}
const TAG_E = tag("tag-e", "Eタグ", "user-e");
const TAG_H = tag("tag-h", "Hタグ", "user-h");
const TAG_A = tag("tag-a", "Aタグ", "user-a");

function logRow(
  id: string,
  userId: string,
  opts: { note?: string | null; circle?: number | null; tags?: PracticeTag[]; times?: number[] } = {},
) {
  return {
    id,
    user_id: userId,
    style: "Fr",
    swim_category: "Swim" as const,
    distance: 100,
    rep_count: 4,
    set_count: 1,
    circle: opts.circle === undefined ? 90 : opts.circle,
    note: opts.note === undefined ? null : opts.note,
    practice_log_tags: (opts.tags ?? []).map((t) => ({ practice_tags: t })),
    practice_times: (opts.times ?? []).map((time, i) => ({ id: `${id}-t${i + 1}`, user_id: userId, set_number: 1, rep_number: i + 1, time })),
  };
}

type Props = Parameters<typeof PracticeLogClient>[0];

function renderClient(opts: { members: ReturnType<typeof member>[]; logs: ReturnType<typeof logRow>[]; present?: string[] }) {
  return render(
    <PracticeLogClient
      teamId="team-1"
      practiceId="practice-1"
      practice={practice as unknown as Props["practice"]}
      members={[M.admin, ...opts.members] as unknown as Props["members"]}
      existingLogs={opts.logs as unknown as Props["existingLogs"]}
      availableTags={[TAG_E, TAG_H, TAG_A]}
      presentUserIds={opts.present ?? []}
    />,
  );
}

function saveCalls() {
  return rpc.mock.calls.filter((c) => c[0] === "save_team_practice_logs").map((c) => c[1] as { p_practice_id: string; p_logs: SavedLog[]; p_delete_log_ids?: string[] });
}

function menuSection(n: number): HTMLElement {
  return screen.getByTestId(`team-practice-log-menu-${n}`);
}

/** メニュー n のタイム入力を開き、名前の行の k 本目にタイムを入れて保存する */
async function enterTime(n: number, name: string, k: number, value: string) {
  fireEvent.click(screen.getByTestId(`team-practice-log-time-button-${n}`));
  const table = await screen.findByTestId("team-time-input-table");
  const row = within(table).getByText(name).closest("tr");
  if (!row) throw new Error(`${name} の行がありません`);
  const input = row.querySelectorAll("input")[k];
  if (!input) throw new Error(`${name} の ${k + 1} 本目がありません`);
  fireEvent.change(input, { target: { value } });
  fireEvent.blur(input, { target: { value } });
  fireEvent.click(screen.getByTestId("team-time-input-save-button"));
}

/** メニュー n の対象を選び直す (チップを押して決定) */
function toggleMembers(n: number, names: string[]) {
  fireEvent.click(screen.getByTestId(`team-practice-log-select-users-${n}`));
  for (const name of names) fireEvent.click(screen.getByRole("button", { name }));
  fireEvent.click(screen.getByRole("button", { name: ja.teams.record.confirmSelection }));
}

async function submit() {
  await act(async () => {
    fireEvent.click(screen.getByTestId("team-practice-log-submit-button"));
  });
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  rpc.mockReset();
  rpc.mockImplementation(async (name: string, args: { p_logs?: SavedLog[] }) =>
    name === "save_team_practice_logs"
      ? { data: { success: true, log_ids: (args.p_logs ?? []).map((l) => l.id) }, error: null }
      : { data: { success: true, log_ids: [] }, error: null },
  );
  vi.mocked(useAuth).mockReturnValue(buildAuthContext({ supabase: { rpc }, user: { id: "admin-1" } }));
});

describe("TEAM-50 (web): メモ・タグが違うログは別のメニューに分ける", () => {
  it("E と H は別のメニューになり、それぞれ自分のメモで表示される", () => {
    renderClient({
      members: [M.E, M.H, M.G],
      logs: [
        logRow("log-e", "user-e", { note: "Eのメモ", tags: [TAG_E], times: [75] }),
        logRow("log-h", "user-h", { note: "Hの秘密メモ", tags: [TAG_H], times: [76] }),
      ],
    });

    expect((screen.getByTestId("team-practice-log-note-1") as HTMLTextAreaElement).value).toBe("Eのメモ");
    expect((screen.getByTestId("team-practice-log-note-2") as HTMLTextAreaElement).value).toBe("Hの秘密メモ");
    expect(within(menuSection(1)).queryAllByText("Hさん")).toHaveLength(0);
    expect(within(menuSection(2)).queryAllByText("Eさん")).toHaveLength(0);
  });

  it("E のメニューに G を足して G のタイムだけ入れて保存すると、送るのは G の新しいログだけ (E のメニューの値)", async () => {
    renderClient({
      members: [M.E, M.H, M.G],
      logs: [
        logRow("log-e", "user-e", { note: "Eのメモ", tags: [TAG_E], times: [75] }),
        logRow("log-h", "user-h", { note: "Hの秘密メモ", tags: [TAG_H], times: [76] }),
      ],
    });
    toggleMembers(1, ["Gさん"]);
    await enterTime(1, "Gさん", 0, "1:20.00");
    await submit();

    await waitFor(() => expect(saveCalls()).toHaveLength(1));
    const call = saveCalls()[0]!;
    expect(call.p_practice_id).toBe("practice-1");
    expect(call.p_logs).toHaveLength(1);
    const g = call.p_logs[0]!;
    expect(g.user_id).toBe("user-g");
    expect(g.id).toMatch(UUID_RE);
    expect(g.note).toBe("Eのメモ");
    expect(g.tag_ids).toEqual(["tag-e"]);
    expect(g.practice_times).toEqual([{ set_number: 1, rep_number: 1, time: 80 }]);
    expect(call.p_delete_log_ids ?? []).toEqual([]);
    expect(rpc.mock.calls.some((c) => c[0] === "replace_practice_logs")).toBe(false);
  });
});

describe("OPS-11 (web): 変えていない人のログは送らない", () => {
  it("A (メモ・タグあり)・主将 K・B のログで B のタイムだけ直すと、B のログだけを同じ id で送る", async () => {
    renderClient({
      members: [M.A, M.K, M.B],
      logs: [
        logRow("log-k", "user-k", { times: [65] }),
        logRow("log-a", "user-a", { note: "Aのメモ", tags: [TAG_A], times: [60.5] }),
        logRow("log-b", "user-b", { times: [70] }),
      ],
    });
    // K と B が1つ目のメニュー、A は2つ目
    expect(within(menuSection(1)).getAllByText("Bさん").length).toBeGreaterThan(0);
    await enterTime(1, "Bさん", 0, "1:09.00");
    await submit();

    await waitFor(() => expect(saveCalls()).toHaveLength(1));
    const { p_logs } = saveCalls()[0]!;
    expect(p_logs.map((l) => [l.id, l.user_id])).toEqual([["log-b", "user-b"]]);
    expect(p_logs[0]!.practice_times).toEqual([{ set_number: 1, rep_number: 1, time: 69 }]);
  });
});

describe("OPS-12 (web): サークル 0 / null は空欄で読み、触らなければ値を変えない", () => {
  it.each([
    ["0", 0],
    ["null", null],
  ] as const)("サークル %s のログはサークル欄が空で、タイムだけ直して保存しても circle は %s のまま送る", async (_label, circle) => {
    renderClient({ members: [M.B], logs: [logRow("log-b", "user-b", { circle, times: [70] })] });

    expect((screen.getByTestId("team-practice-log-circle-min-1") as HTMLInputElement).value).toBe("");
    expect((screen.getByTestId("team-practice-log-circle-sec-1") as HTMLInputElement).value).toBe("");

    await enterTime(1, "Bさん", 0, "1:09.00");
    await submit();

    await waitFor(() => expect(saveCalls()).toHaveLength(1));
    expect(saveCalls()[0]!.p_logs.map((l) => [l.id, l.circle])).toEqual([["log-b", circle]]);
  });
});

describe("OPS-15 (web): 外した人のログは名前を挙げて確認してから削除する", () => {
  function renderAndDropE() {
    renderClient({
      members: [M.E, M.B],
      logs: [logRow("log-e", "user-e", { note: "共通メモ", times: [75] }), logRow("log-b", "user-b", { note: "共通メモ", times: [70] })],
    });
    toggleMembers(1, ["Eさん"]);
  }

  it("E を外して保存すると、E の名前と「削除」を含む確認が出て、まだ何も送らない。キャンセルすれば送らない", async () => {
    renderAndDropE();
    await submit();

    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("Eさん");
    expect(dialog.textContent).toContain("削除");
    expect(saveCalls()).toHaveLength(0);

    fireEvent.click(within(dialog).getByRole("button", { name: ja.common.cancel }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(saveCalls()).toHaveLength(0);
  });

  it("了承すると E のログだけを削除に挙げて送り、B のログは送らない", async () => {
    renderAndDropE();
    await submit();

    const dialog = await screen.findByRole("dialog");
    const confirm = within(dialog)
      .getAllByRole("button")
      .find((b) => b.textContent !== ja.common.cancel);
    expect(confirm).toBeDefined();
    await act(async () => {
      fireEvent.click(confirm!);
    });

    await waitFor(() => expect(saveCalls()).toHaveLength(1));
    expect(saveCalls()[0]!.p_delete_log_ids).toEqual(["log-e"]);
    expect(saveCalls()[0]!.p_logs).toEqual([]);
  });
});

describe("OPS-43 / OPS-47 (web): 除名した人・非泳者のログは範囲外", () => {
  it("除名した F (members に居ない) のログは送らず、「変更されない」ログ 1 件の注記が出る", async () => {
    renderClient({ members: [M.B], logs: [logRow("log-f", "user-f", { times: [77] }), logRow("log-b", "user-b", { times: [70] })] });

    const note = Array.from(document.querySelectorAll("body *")).find(
      (el) => el.children.length === 0 && /変更され/.test(el.textContent ?? "") && /1/.test(el.textContent ?? ""),
    );
    expect(note, "「変更されないログ 1 件」の注記が無い").toBeDefined();

    await enterTime(1, "Bさん", 0, "1:09.00");
    await submit();

    await waitFor(() => expect(saveCalls()).toHaveLength(1));
    expect(saveCalls()[0]!.p_logs.map((l) => l.id)).toEqual(["log-b"]);
    expect(saveCalls()[0]!.p_delete_log_ids ?? []).not.toContain("log-f");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("非泳者 N のログはメニューに出ず、B を直して保存しても N のログは送らず削除もしない", async () => {
    renderClient({
      members: [M.N, M.B],
      logs: [logRow("log-n", "user-n", { note: "同じメモ", times: [80] }), logRow("log-b", "user-b", { note: "同じメモ", times: [70] })],
    });
    expect(within(menuSection(1)).queryAllByText("非泳者Nさん")).toHaveLength(0);

    await enterTime(1, "Bさん", 0, "1:09.00");
    await submit();

    await waitFor(() => expect(saveCalls()).toHaveLength(1));
    expect(saveCalls()[0]!.p_logs.map((l) => l.user_id)).toEqual(["user-b"]);
    expect(saveCalls()[0]!.p_delete_log_ids ?? []).not.toContain("log-n");
  });
});

describe("TEAM-10 (web): 既定の対象は active な泳者だけ", () => {
  it("非泳者 N が出席していても既定の対象に入らず、保存しても N のログは作らない", async () => {
    renderClient({ members: [M.B, M.N, M.G], logs: [], present: ["user-b", "user-n"] });

    expect(within(menuSection(1)).getAllByText("Bさん").length).toBeGreaterThan(0);
    expect(within(menuSection(1)).queryAllByText("非泳者Nさん")).toHaveLength(0);

    await submit();
    await waitFor(() => expect(saveCalls()).toHaveLength(1));
    expect(saveCalls()[0]!.p_logs.map((l) => l.user_id)).toEqual(["user-b"]);
  });

  it("メニューを足したときの既定の対象にも非泳者は入らない", () => {
    renderClient({ members: [M.B, M.N], logs: [], present: ["user-b", "user-n"] });
    fireEvent.click(screen.getByTestId("team-practice-log-add-menu-button"));

    expect(within(menuSection(2)).getAllByText("Bさん").length).toBeGreaterThan(0);
    expect(within(menuSection(2)).queryAllByText("非泳者Nさん")).toHaveLength(0);
  });
});

describe("境界条件 (web)", () => {
  it("何も変えずに保存すると、どの RPC も呼ばずに終える (エラーを出さない)", async () => {
    renderClient({
      members: [M.E, M.B],
      logs: [logRow("log-e", "user-e", { note: "Eのメモ", times: [75] }), logRow("log-b", "user-b", { times: [70] })],
    });
    await submit();

    await waitFor(() => expect(screen.getByTestId("team-practice-log-submit-button")).not.toBeDisabled());
    expect(rpc).not.toHaveBeenCalled();
    expect(screen.queryByText(ja.teamsAdmin.practiceLog.errorSave)).toBeNull();
    expect(screen.queryByText(ja.teamsAdmin.practiceLog.errorAtLeastOne)).toBeNull();
  });

  it("通信エラーで失敗したら保存失敗を出し、保存し直したときは新しいログを同じ id で送る", async () => {
    let attempt = 0;
    rpc.mockImplementation(async (name: string, args: { p_logs?: SavedLog[] }) => {
      if (name !== "save_team_practice_logs") return { data: { success: true }, error: null };
      attempt += 1;
      return attempt === 1
        ? { data: null, error: { message: "TypeError: Failed to fetch" } }
        : { data: { success: true, log_ids: (args.p_logs ?? []).map((l) => l.id) }, error: null };
    });
    renderClient({ members: [M.B, M.G], logs: [logRow("log-b", "user-b", { times: [70] })] });
    toggleMembers(1, ["Gさん"]);
    await enterTime(1, "Gさん", 0, "1:20.00");

    await submit();
    expect(await screen.findByText(ja.teamsAdmin.practiceLog.errorSave)).toBeTruthy();
    await submit();

    await waitFor(() => expect(saveCalls()).toHaveLength(2));
    const firstG = saveCalls()[0]!.p_logs.find((l) => l.user_id === "user-g");
    const secondG = saveCalls()[1]!.p_logs.find((l) => l.user_id === "user-g");
    expect(firstG?.id).toMatch(UUID_RE);
    expect(secondG?.id).toBe(firstG?.id);
  });
});

// =============================================================================
// reviewer 指摘 (2026-12-17): グルーピングのキーを区切り文字の連結で作ると、メモに "-" を含むログが
// 別のメモ・タグのログと同じキーになり、1つのメニューにまとめられる (片方のメモ・タグで両方を書き換える)
// =============================================================================
describe("グルーピングのキー (web): 区切り文字を含むメモ", () => {
  it("メモ「a-b」タグ無し と メモ「a」タグ「b」のログは、別のメニューに分かれ、それぞれのメモで出る", () => {
    const tagB = tag("b", "b", "user-h");
    renderClient({
      members: [M.E, M.H],
      logs: [
        logRow("log-e", "user-e", { note: "a-b", times: [75] }),
        logRow("log-h", "user-h", { note: "a", tags: [tagB], times: [76] }),
      ],
    });

    expect(screen.getByTestId("team-practice-log-menu-2")).toBeTruthy();
    const notes = [1, 2].map((n) => (screen.getByTestId(`team-practice-log-note-${n}`) as HTMLTextAreaElement).value);
    expect(notes.sort()).toEqual(["a", "a-b"]);
  });

  it("何も変えずに保存しても RPC を呼ばない (まとめられて片方のメモで書き換えることが無い)", async () => {
    const tagB = tag("b", "b", "user-h");
    renderClient({
      members: [M.E, M.H],
      logs: [
        logRow("log-e", "user-e", { note: "a-b", times: [75] }),
        logRow("log-h", "user-h", { note: "a", tags: [tagB], times: [76] }),
      ],
    });
    await submit();

    await waitFor(() => expect(screen.getByTestId("team-practice-log-submit-button")).not.toBeDisabled());
    expect(rpc).not.toHaveBeenCalled();
  });
});

// =============================================================================
// 2026-12-17 追加: 編集中にメンバーの状態が変わり、RPC が「現役メンバーでない」で拒否したときの案内 (web)
// =============================================================================
describe("RPC が現役メンバーでないとして拒否したとき (web)", () => {
  it("RPC のメッセージに not an active member を含むと、メンバーの状態が変わった旨の案内を出す", async () => {
    rpc.mockImplementation(async (name: string) =>
      name === "save_team_practice_logs"
        ? { data: null, error: { message: "not authorized: user_id is not an active member of the team", code: "42501" } }
        : { data: { success: true }, error: null },
    );
    renderClient({ members: [M.B], logs: [logRow("log-b", "user-b", { times: [70] })] });
    await enterTime(1, "Bさん", 0, "1:09.00");
    await submit();

    expect(await screen.findByText(ja.teamsAdmin.practiceLog.errorMembersChanged)).toBeTruthy();
    expect(screen.queryByText(ja.teamsAdmin.practiceLog.errorSave)).toBeNull();
  });
});
