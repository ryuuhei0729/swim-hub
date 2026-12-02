/**
 * 管理者「目標」タブ (web) — Sprint Contract v1 S8 / v2 (初期タイム全廃) SC6 / SC7 / SC7b / D1 / D2
 * 2026-11 に「左にメンバー一覧 + 右に詳細」(案C) へ変更: 開いた時点で先頭のメンバーを選び、
 * 一覧には各メンバーの進み具合を出す (そのため全員分の目標を取る)。
 * 観点: 先頭を選択済み / ローディング / エラー(再試行・生文言非表示) / 空 / 選択肢が空 / 一覧、
 *       メンバー切替で前メンバーの目標が DOM に無い、非泳者除外、閲覧のみ(書き込み0回)、
 *       大会NULLに水路ラベルが出ない、注記、振り返りの語が出ない。
 *       v2: 達成率はマイルストーン達成率だけ (0件は「未設定」で % もバーも出さない。大会NULLでも「—」にしない)。
 *       目標タイムの横に Best 差 (目標 − current_best_time。null なら出さない)。初期タイムは出さない。
 * Supabase は rpc / from を呼び出し記録つきスパイにして、書き込み系が呼ばれないことを実証する。
 */
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { NextIntlClientProvider, type AbstractIntlMessages } from "next-intl";
import messages from "@apps/shared/messages/ja.json";
import TeamMemberGoals from "@/components/team/member-goals/TeamMemberGoals";
import type { TeamMemberGoal } from "@apps/shared/types/teamMemberGoals";

const h = vi.hoisted(() => ({
  rpc: vi.fn(),
  from: vi.fn(),
  members: [] as unknown[],
  membersState: { loading: false, error: null as string | null },
}));

vi.mock("@/contexts", () => ({
  useAuth: () => ({ supabase: { rpc: h.rpc, from: h.from } }),
}));
// フォーカスポイントの欄は別の RPC を呼ぶ別部品 (MemberFocusPoints.test.tsx で確かめる)。
// このテストは大会目標・マイルストーンの振る舞いだけを見るので描かない
vi.mock("@/components/team/member-goals/MemberFocusPoints", () => ({
  __esModule: true,
  default: ({ teamId, memberId }: { teamId: string; memberId: string }) => (
    <div data-testid="member-focus-points-stub" data-team={teamId} data-member={memberId} />
  ),
}));
vi.mock("@/components/team/member-management/hooks/useMembers", () => ({
  useMembers: () => ({
    members: h.members,
    loading: h.membersState.loading,
    error: h.membersState.error,
    loadMembers: vi.fn(),
  }),
}));

const TEAM = "team-1";
const member = (id: string, name: string, isSwimmer?: boolean) => ({
  id: `m-${id}`, user_id: id, role: "user", status: "approved", is_active: true,
  joined_at: "2026-01-01", is_swimmer: isSwimmer, users: { id, name },
});

function goal(over: Partial<TeamMemberGoal> & { id: string }): TeamMemberGoal {
  return {
    style_id: 1, target_time: 60, status: "active", achieved_at: null,
    created_at: "2026-01-01T00:00:00Z", competition_id: "c1", competition_title: "県大会",
    competition_date: "2099-05-01", competition_end_date: null, competition_pool_type: 1, current_best_time: 65, milestones: [],
    ...over,
  };
}

function tree(qc: QueryClient) {
  return (
    <QueryClientProvider client={qc}>
      <NextIntlClientProvider locale="ja" messages={messages as unknown as AbstractIntlMessages}>
        <TeamMemberGoals teamId={TEAM} />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

function renderTab() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return { qc, ...render(tree(qc)) };
}

const T = messages.teamMemberGoals;
/** 左のメンバー一覧でメンバーを押す */
const choose = (id: string) => userEvent.click(screen.getByTestId(`member-goals-member-${id}`));
/** 右側 (選んだメンバーの目標) の中だけを探す。左の一覧にも「50%」などが出るので分ける */
const inDetail = () => within(screen.getByTestId("member-goals-detail"));
/** 一覧に並んでいるメンバーの id (並び順) */
const listedIds = () =>
  screen
    .getAllByTestId(/^member-goals-member-/)
    .filter((el) => el.tagName === "BUTTON")
    .map((el) => el.getAttribute("data-testid")!.replace("member-goals-member-", ""));
/** 1人ごとに返す目標を変える rpc */
const rpcByMember = (byMember: Record<string, TeamMemberGoal[] | Promise<never>>) =>
  h.rpc.mockImplementation((_n: string, a: { p_member_id: string }) => {
    const v = byMember[a.p_member_id];
    if (v instanceof Promise) return v;
    return Promise.resolve({ data: v ?? [], error: null });
  });

beforeEach(() => {
  h.rpc.mockReset();
  h.from.mockReset();
  h.from.mockImplementation(() => {
    const b: Record<string, unknown> = {};
    for (const m of ["select", "order", "eq"]) b[m] = vi.fn(() => b);
    b.then = (f: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(f);
    return b;
  });
  h.members = [member("A", "Alice"), member("B", "Bob"), member("N", "NonSwimmer", false)];
  h.membersState = { loading: false, error: null };
});
afterEach(() => vi.restoreAllMocks());

describe("見出しの左の「戻る」", () => {
  it("onBack を渡すと見出しの左に「戻る」を出し、押すと onBack を呼ぶ。渡さなければ出さない", async () => {
    h.rpc.mockResolvedValue({ data: [], error: null });
    const onBack = vi.fn();
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { unmount } = render(
      <QueryClientProvider client={qc}>
        <NextIntlClientProvider locale="ja" messages={messages as unknown as AbstractIntlMessages}>
          <TeamMemberGoals teamId={TEAM} onBack={onBack} />
        </NextIntlClientProvider>
      </QueryClientProvider>,
    );
    const back = screen.getByRole("button", { name: messages.common.back });
    const heading = screen.getByRole("heading", { level: 2, name: T.title });
    expect(back.parentElement).toBe(heading.parentElement);
    await userEvent.click(back);
    expect(onBack).toHaveBeenCalledTimes(1);
    unmount();

    renderTab();
    expect(screen.queryByRole("button", { name: messages.common.back })).toBeNull();
  });
});

describe("フォーカスポイントの欄", () => {
  it("開いた時点で先頭のメンバーのフォーカスポイント欄を出し、一覧で選ぶとそのメンバーに切り替わる", async () => {
    h.rpc.mockResolvedValue({ data: [], error: null });
    renderTab();
    const stub = screen.getByTestId("member-focus-points-stub");
    expect(stub).toHaveAttribute("data-team", TEAM);
    expect(stub).toHaveAttribute("data-member", "A");

    await choose("B");
    expect(screen.getByTestId("member-focus-points-stub")).toHaveAttribute("data-member", "B");
  });
});

describe("メンバー一覧", () => {
  it("非泳者(is_swimmer=false)は一覧に無い。泳者と is_swimmer 未設定は出る", () => {
    h.rpc.mockResolvedValue({ data: [], error: null });
    h.members = [member("A", "Alice"), member("N", "NonSwimmer", false), member("U", "Undef", undefined)];
    renderTab();
    expect(listedIds()).toEqual(["A", "U"]);
    expect(screen.queryByText("NonSwimmer")).toBeNull();
  });

  it("泳者が0人(非泳者のみ)なら「選択できるメンバーがいません」で一覧を出さない", () => {
    h.members = [member("N", "NonSwimmer", false)];
    renderTab();
    expect(screen.getByText(T.noSelectableMembers)).toBeInTheDocument();
    expect(screen.queryByTestId("member-goals-member-list")).toBeNull();
  });

  it("メンバー一覧の読み込み中はスケルトン", () => {
    h.membersState = { loading: true, error: null };
    renderTab();
    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(screen.queryByTestId("member-goals-member-list")).toBeNull();
  });

  it("メンバー一覧の取得エラーは alert", () => {
    h.membersState = { loading: false, error: "members failed" };
    renderTab();
    expect(screen.getByRole("alert")).toBeInTheDocument();
  });

  it("選んでいるメンバーに aria-current が付く", async () => {
    h.rpc.mockResolvedValue({ data: [], error: null });
    renderTab();
    expect(screen.getByTestId("member-goals-member-A")).toHaveAttribute("aria-current", "true");
    expect(screen.getByTestId("member-goals-member-B")).not.toHaveAttribute("aria-current");
    await choose("B");
    expect(screen.getByTestId("member-goals-member-B")).toHaveAttribute("aria-current", "true");
    expect(screen.getByTestId("member-goals-member-A")).not.toHaveAttribute("aria-current");
  });

  it("名前で絞り込める。該当なしは案内を出す", async () => {
    h.rpc.mockResolvedValue({ data: [], error: null });
    renderTab();
    const search = screen.getByRole("searchbox", { name: T.list.searchPlaceholder });
    await userEvent.type(search, "bo");
    expect(listedIds()).toEqual(["B"]);
    await userEvent.clear(search);
    await userEvent.type(search, "zzz");
    expect(screen.getByText(T.list.noMatch)).toBeInTheDocument();
  });

  it("各メンバーの右に、一番近い大会の目標の進み具合を出す (マイルストーン達成率 / 達成 / 未設定)", async () => {
    const ms = (id: string, status: "achieved" | "in_progress") => ({
      id, title: id, type: "time" as const, params: {} as never, deadline: null, status,
      achieved_at: status === "achieved" ? "2026-02-04T00:00:00Z" : null,
    });
    h.members = [member("A", "Alice"), member("B", "Bob"), member("C", "Carol"), member("D", "Dave")];
    rpcByMember({
      A: [goal({ id: "a", milestones: [ms("a1", "achieved"), ms("a2", "in_progress")] })],
      B: [goal({ id: "b", status: "achieved", achieved_at: "2026-02-03T00:00:00Z" })],
      // 大会が終わった目標しか無い = 未設定扱い
      C: [goal({ id: "c", competition_date: "2020-01-01" })],
      // マイルストーンが無い進行中の目標は件数を出す
      D: [goal({ id: "d1" }), goal({ id: "d2", competition_date: "2099-06-01" })],
    });
    renderTab();
    await waitFor(() => expect(screen.getByTestId("member-goals-member-A").textContent).toContain("50%"));
    expect(screen.getByTestId("member-goals-member-B").textContent).toContain(T.status.goal.achieved);
    expect(screen.getByTestId("member-goals-member-C").textContent).toContain(T.list.noGoal);
    expect(screen.getByTestId("member-goals-member-D").textContent).toContain(
      T.list.goalCount.replace("{count}", "2"),
    );
  });

  it("スマホ幅の2画面: 選ぶと一覧を隠して詳細を出し、「戻る」で一覧に戻る (md 以上は常に両方)", async () => {
    h.rpc.mockResolvedValue({ data: [], error: null });
    renderTab();
    const listWrapper = () => screen.getByTestId("member-goals-member-list").parentElement!;
    const detail = () => screen.getByTestId("member-goals-detail");
    // 最初は一覧。詳細はスマホ幅だけ隠れている
    expect(listWrapper().className).not.toContain("hidden");
    expect(detail().className).toMatch(/(^|\s)hidden(\s|$)/);
    expect(detail().className).toContain("md:block");

    await choose("B");
    expect(listWrapper().className).toMatch(/(^|\s)hidden(\s|$)/);
    expect(listWrapper().className).toContain("md:block");
    expect(detail().className).not.toMatch(/(^|\s)hidden(\s|$)/);

    await userEvent.click(inDetail().getByRole("button", { name: T.list.backToList }));
    expect(listWrapper().className).not.toContain("hidden");
  });

  it("スマホ幅で切り替えたら、詳細では見出しへ、一覧へ戻ったら選んでいたメンバーへフォーカスを移す (押したボタンが隠れて body に落ちないように)", async () => {
    // vitest.setup の matchMedia は常に matches=false = スマホ幅
    h.rpc.mockResolvedValue({ data: [], error: null });
    const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    renderTab();
    await choose("B");
    expect(inDetail().getByRole("heading", { level: 3, name: "Bob" })).toHaveFocus();
    expect(scrollTo).toHaveBeenCalled();

    await userEvent.click(inDetail().getByRole("button", { name: T.list.backToList }));
    expect(screen.getByTestId("member-goals-member-B")).toHaveFocus();
  });

  it("md 以上 (左右に並ぶとき) はメンバーを選んでもフォーカスもスクロールも動かさない", async () => {
    h.rpc.mockResolvedValue({ data: [], error: null });
    const original = window.matchMedia;
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === "(min-width: 768px)",
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      onchange: null,
      dispatchEvent: vi.fn(),
    })) as unknown as typeof window.matchMedia;
    const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    try {
      renderTab();
      await choose("B");
      expect(screen.getByTestId("member-goals-member-B")).toHaveFocus();
      expect(scrollTo).not.toHaveBeenCalled();
    } finally {
      window.matchMedia = original;
    }
  });
});

describe("状態", () => {
  it("開いた時点で先頭のメンバーを選び、一覧の進み具合のために全員分の rpc を呼ぶ。注記が出る", async () => {
    h.rpc.mockResolvedValue({ data: [], error: null });
    renderTab();
    expect(screen.queryByText(T.selectMemberHint)).toBeNull();
    expect(screen.getByText(T.snapshotNote)).toBeInTheDocument();
    expect(inDetail().getByRole("heading", { level: 3, name: "Alice" })).toBeInTheDocument();
    await waitFor(() => expect(h.rpc).toHaveBeenCalledTimes(2));
    expect(h.rpc.mock.calls).toEqual(
      expect.arrayContaining([
        ["get_team_member_goals", { p_team_id: TEAM, p_member_id: "A" }],
        ["get_team_member_goals", { p_team_id: TEAM, p_member_id: "B" }],
      ]),
    );
    // 非泳者の分は呼ばない
    expect(h.rpc.mock.calls.some((c) => c[1].p_member_id === "N")).toBe(false);
  });

  it("ローディング: 取得中は status スケルトン、まだ目標も空文言も出ない", async () => {
    h.rpc.mockReturnValue(new Promise(() => {}));
    renderTab();
    expect(await inDetail().findByRole("status")).toBeInTheDocument();
    expect(screen.queryByText(T.empty)).toBeNull();
  });

  it("空: 目標0件なら空文言", async () => {
    h.rpc.mockResolvedValue({ data: [], error: null });
    renderTab();
    expect(await inDetail().findByText(T.empty, { exact: false })).toBeInTheDocument();
    expect(screen.queryByRole("article")).toBeNull();
  });

  it("エラー: 生のエラー文を出さず汎用文言 + 再試行で再取得", async () => {
    let aliceCalls = 0;
    h.rpc.mockImplementation((_n: string, a: { p_member_id: string }) => {
      if (a.p_member_id === "A" && aliceCalls++ === 0) {
        return Promise.resolve({
          data: null,
          error: { message: "RAW_DB_SECRET not an approved active admin", code: "P0001" },
        });
      }
      return Promise.resolve({
        data: a.p_member_id === "A" ? [goal({ id: "g1", competition_title: "回復後の大会" })] : [],
        error: null,
      });
    });
    renderTab();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).not.toContain("RAW_DB_SECRET");
    expect(alert.textContent).toContain(T.loadError);
    // 一覧の側も「取得失敗」になる (生の文言は出さない)
    expect(screen.getByTestId("member-goals-member-A").textContent).toContain(T.list.loadFailed);
    expect(document.body.textContent).not.toContain("RAW_DB_SECRET");

    await userEvent.click(screen.getByRole("button", { name: T.retry }));
    expect(await screen.findByText("回復後の大会")).toBeInTheDocument();
  });
});

describe("メンバー切替", () => {
  it("切替直後(新メンバー取得中)に旧メンバーの目標名が DOM に無い", async () => {
    rpcByMember({
      A: [goal({ id: "gA", competition_title: "ALICE_MEET" })],
      B: new Promise<never>(() => {}),
    });
    renderTab();
    expect(await screen.findByText("ALICE_MEET")).toBeInTheDocument();

    await choose("B");
    expect(screen.queryByText("ALICE_MEET")).toBeNull();
    expect(inDetail().getByRole("status")).toBeInTheDocument();
  });

  it("A→B→A でも各メンバーのデータだけが表示される", async () => {
    h.rpc.mockImplementation((_n: string, a: { p_member_id: string }) =>
      Promise.resolve({
        data: [goal({ id: `g-${a.p_member_id}`, competition_title: `MEET_${a.p_member_id}` })],
        error: null,
      }),
    );
    renderTab();
    expect(await screen.findByText("MEET_A")).toBeInTheDocument();
    await choose("B");
    expect(await screen.findByText("MEET_B")).toBeInTheDocument();
    expect(screen.queryByText("MEET_A")).toBeNull();
    await choose("A");
    expect(await screen.findByText("MEET_A")).toBeInTheDocument();
    expect(screen.queryByText("MEET_B")).toBeNull();
  });
});

describe("表示内容", () => {
  // 先頭のメンバー (A) が選ばれた状態で開く。B は目標なし
  async function showGoals(goals: TeamMemberGoal[]) {
    rpcByMember({ A: goals, B: [] });
    renderTab();
    await screen.findByRole("heading", { level: 2, name: T.title });
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
  }

  const MS = (id: string, status: "achieved" | "in_progress" | "expired" | "not_started") => ({
    id, title: `MS_${id}`, type: "time" as const, params: { style: "Fr", distance: 50, target_time: 30.5 } as never,
    deadline: null, status, achieved_at: status === "achieved" ? "2026-02-04T00:00:00Z" : null,
  });
  const article = () => inDetail().getByRole("article");
  const notSet = messages.goals.detail.notSet;
  // 初期タイムと「達成率を計算できません」の文言 (どちらも v2 で撤去。キー削除後も文字列で探す)
  const REMOVED_TEXTS = ["初期タイム", "大会情報がないため達成率を計算できません"];

  it("[SC7] 達成率はマイルストーン達成率: 2件中1件達成で 50%・progressbar の値も 50 (ベストや目標タイムに依存しない)", async () => {
    await showGoals([goal({ id: "g1", current_best_time: 59, milestones: [MS("a", "achieved"), MS("b", "in_progress")] })]);
    expect(await inDetail().findByText("50%")).toBeInTheDocument();
    expect(inDetail().getByRole("progressbar")).toHaveAttribute("aria-valuenow", "50");
  });

  it("[D8] 達成率の見出しは「マイルストーン達成率」(goals.detail.milestoneRatio)。progressbar の aria-label も同じで、「達成率」単独の見出しは無い", async () => {
    await showGoals([goal({ id: "g1", milestones: [MS("a", "achieved"), MS("b", "in_progress")] })]);
    expect(await within(article()).findByText(messages.goals.detail.milestoneRatio)).toBeInTheDocument();
    expect(inDetail().getByRole("progressbar", { name: messages.goals.detail.milestoneRatio })).toHaveAttribute("aria-valuenow", "50");
    expect(within(article()).queryByText("達成率")).toBeNull();
  });

  it("[D8] マイルストーン0件でも見出しは「マイルストーン達成率」で、値は「未設定」", async () => {
    await showGoals([goal({ id: "g0", milestones: [] })]);
    expect(await within(article()).findByText(messages.goals.detail.milestoneRatio)).toBeInTheDocument();
    expect(within(article()).getByText(notSet)).toBeInTheDocument();
    expect(within(article()).queryByText("達成率")).toBeNull();
  });

  it("[SC7] 全件達成で 100%、達成0件 (1件以上あり) は 0% で progressbar あり", async () => {
    await showGoals([
      goal({ id: "gA", competition_title: "ALL_DONE", milestones: [MS("a", "achieved"), MS("b", "achieved")] }),
      goal({ id: "gZ", competition_title: "NONE_DONE", competition_date: "2099-06-01", milestones: [MS("c", "expired")] }),
    ]);
    const done = (await inDetail().findByText("ALL_DONE")).closest("article")!;
    const none = inDetail().getByText("NONE_DONE").closest("article")!;
    expect(done.textContent).toContain("100%");
    expect(within(done).getByRole("progressbar")).toHaveAttribute("aria-valuenow", "100");
    expect(none.textContent).toContain("0%");
    expect(none.textContent).not.toContain(notSet);
    expect(within(none).getByRole("progressbar")).toHaveAttribute("aria-valuenow", "0");
  });

  it("[D2] マイルストーン0件: 「未設定」を出し、% も progressbar も出さない", async () => {
    await showGoals([goal({ id: "g0", milestones: [] })]);
    expect(await within(article()).findByText(notSet)).toBeInTheDocument();
    expect(article().textContent).not.toMatch(/%/);
    expect(inDetail().queryByRole("progressbar")).toBeNull();
  });

  it("[SC7] 大会NULL: 水路ラベル・大会日・Best 差は出さないが、達成率はマイルストーンから出す (「—」にしない)", async () => {
    await showGoals([
      goal({
        id: "gN", competition_id: null, competition_title: null, competition_date: null,
        competition_pool_type: null, current_best_time: null, milestones: [MS("a", "achieved"), MS("b", "in_progress")],
      }),
    ]);
    expect(await inDetail().findByText("50%")).toBeInTheDocument();
    expect(inDetail().queryByText("—")).toBeNull();
    expect(inDetail().getByRole("progressbar")).toHaveAttribute("aria-valuenow", "50");
    expect(inDetail().queryByText(new RegExp(messages.common.poolTypeShort))).toBeNull();
    expect(inDetail().queryByText(new RegExp(messages.common.poolTypeLong))).toBeNull();
    expect(article().textContent).toContain(messages.goals.list.competitionInfoUnavailable);
    expect(article().textContent).not.toMatch(/Best/);
  });

  it("[SC7b] 目標タイムの横に Best 差 (目標 60.00 − ベスト 65.00 = (Best-5.00)) を出す", async () => {
    await showGoals([goal({ id: "g1", target_time: 60, current_best_time: 65 })]);
    const diff = await within(article()).findByText(/\(Best-5\.00\)/);
    const block = diff.parentElement!;
    expect(block.textContent).toContain("1:00.00");
    expect(block.textContent!.indexOf("1:00.00")).toBeLessThan(block.textContent!.indexOf("(Best-5.00)"));
    // 目標タイムと Best 差のまとまりにマイルストーンは混ざらない
    expect(block.textContent).not.toContain(messages.goals.detail.milestoneSection);
  });

  it.each([
    ["目標がベストより遅い (既に上回っている)", 60, 58.5, "(Best+1.50)"],
    ["目標とベストが同タイム", 60, 60, "(Best+0.00)"],
    ["浮動小数の端数を出さない", 23.79, 23.8, "(Best-0.01)"],
  ])("[SC7b] %s: %s − %s は %s", async (_label, target, best, expected) => {
    await showGoals([goal({ id: "g1", target_time: target, current_best_time: best })]);
    expect(await within(article()).findByText(new RegExp(expected.replace(/[()+.]/g, "\\$&")))).toBeInTheDocument();
  });

  it("[SC7b] 大会あり・ベストなし (current_best_time=null): Best 差を出さない。達成率はマイルストーンで決まる", async () => {
    await showGoals([goal({ id: "g0", current_best_time: null, milestones: [MS("a", "achieved")] })]);
    expect(await inDetail().findByText("100%")).toBeInTheDocument();
    expect(article().textContent).not.toMatch(/Best/);
    expect(article().textContent).toContain("1:00.00");
  });

  it("[SC6] 初期タイムと「達成率を計算できません」の文言を出さない (大会あり・大会NULL・マイルストーン0件のいずれでも)", async () => {
    await showGoals([
      goal({ id: "g1", competition_title: "WITH_COMP" }),
      goal({
        id: "gN", competition_id: null, competition_title: null, competition_date: null,
        competition_pool_type: null, current_best_time: null,
      }),
    ]);
    await inDetail().findByText("WITH_COMP");
    for (const text of REMOVED_TEXTS) expect(document.body.textContent).not.toContain(text);
    expect(inDetail().getAllByRole("article")).toHaveLength(2);
  });

  it("水路ラベル: 短水路(0)と長水路(1)が正しく出る", async () => {
    await showGoals([
      goal({ id: "gs", competition_title: "SHORT", competition_pool_type: 0, competition_date: "2099-01-01" }),
      goal({ id: "gl", competition_title: "LONG", competition_pool_type: 1, competition_date: "2099-02-01", style_id: 2 }),
    ]);
    const short = (await inDetail().findByText("SHORT")).closest("article")!;
    const long = inDetail().getByText("LONG").closest("article")!;
    expect(short.textContent).toContain(messages.common.poolTypeShort);
    expect(long.textContent).toContain(messages.common.poolTypeLong);
  });

  it("セクション順: 今後 → 大会情報なし。大会が終わった目標は出ず、開催中の複数日大会は出る", async () => {
    await showGoals([
      goal({ id: "gn", competition_id: null, competition_title: null, competition_date: null, competition_pool_type: null, current_best_time: null }),
      goal({ id: "gp", competition_title: "PAST", competition_date: "2020-01-01", status: "achieved", achieved_at: "2020-01-02T00:00:00Z" }),
      goal({ id: "go", competition_title: "ONGOING", competition_date: "2020-01-01", competition_end_date: "2099-12-31" }),
      goal({ id: "gf", competition_title: "FUTURE", competition_date: "2099-01-01" }),
    ]);
    await inDetail().findByText("FUTURE");
    const heads = inDetail().getAllByRole("heading", { level: 3 }).map((e) => e.textContent);
    // 先頭の見出しは選んだメンバーの名前
    expect(heads[0]).toBe("Alice");
    const idx = (s: string) => heads.indexOf(s);
    expect(idx(T.section.upcoming)).toBeGreaterThanOrEqual(0);
    expect(idx(T.section.upcoming)).toBeLessThan(idx(T.section.noCompetition));
    expect(idx("ONGOING")).toBeLessThan(idx("FUTURE"));
    expect(inDetail().getByText("ONGOING")).toBeInTheDocument();
    expect(inDetail().queryByText("PAST")).not.toBeInTheDocument();
  });

  it("大会が終わった目標しか無いときは空の案内を出す", async () => {
    await showGoals([
      goal({ id: "gp", competition_title: "PAST", competition_date: "2020-01-01", competition_end_date: "2020-01-03" }),
    ]);
    expect(await inDetail().findByText(T.empty, { exact: false })).toBeInTheDocument();
    expect(inDetail().getByText(T.emptyDesc, { exact: false })).toBeInTheDocument();
    expect(inDetail().queryByText("PAST")).not.toBeInTheDocument();
  });

  it("マイルストーン: タイトル・状態・期限が出て、編集/削除/振り返りの操作と文言が無い", async () => {
    await showGoals([
      goal({
        id: "gm",
        milestones: [
          { id: "m1", title: "MS_TITLE", type: "time", params: { style: "Fr", distance: 50, target_time: 30.5 } as never,
            deadline: "2099-03-01", status: "in_progress", achieved_at: null },
        ],
      }),
    ]);
    expect(await inDetail().findByText("MS_TITLE")).toBeInTheDocument();
    const li = inDetail().getByText("MS_TITLE").closest("li")!;
    expect(li.textContent).toContain(T.status.milestone.in_progress);
    expect(inDetail().getByText(new RegExp(messages.goals.milestone.deadlineLabel))).toBeInTheDocument();
    // 閲覧のみ: 詳細にあるボタンはスマホ幅の「一覧に戻る」だけ (目標の操作ボタンは無い)
    expect(inDetail().queryAllByRole("button").map((b) => b.textContent)).toEqual([T.list.backToList]);
    expect(document.body.textContent).not.toMatch(/振り返り|reflection|削除|編集/);
  });

  it("書き込み系: rpc は get_team_member_goals のみ、from() は styles 読み取りの select だけで insert/update/delete/upsert を一切呼ばない", async () => {
    const writes = { insert: vi.fn(), update: vi.fn(), delete: vi.fn(), upsert: vi.fn() };
    h.from.mockImplementation(() => {
      const b: Record<string, unknown> = { ...writes };
      for (const m of ["select", "order", "eq"]) b[m] = vi.fn(() => b);
      b.then = (f: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(f);
      return b;
    });
    await showGoals([goal({ id: "g1", competition_title: "WRITE_CHECK", milestones: [] })]);
    await inDetail().findByText("WRITE_CHECK");
    for (const spy of Object.values(writes)) expect(spy).not.toHaveBeenCalled();
    expect(new Set(h.rpc.mock.calls.map((c) => c[0]))).toEqual(new Set(["get_team_member_goals"]));
  });
});

describe("付録B: W1/W4", () => {
  it("W4: 選択中メンバーが候補から消えたら先頭のメンバーに切り替わる (旧メンバーの目標を出し続けない)", async () => {
    rpcByMember({
      A: [goal({ id: "gA", competition_title: "ALICE_MEET" })],
      B: [goal({ id: "gB", competition_title: "BOB_MEET" })],
      C: [goal({ id: "gC", competition_title: "CAROL_MEET" })],
    });
    h.members = [member("A", "Alice"), member("B", "Bob"), member("C", "Carol")];
    const view = renderTab();
    await choose("C");
    expect(await screen.findByText("CAROL_MEET")).toBeInTheDocument();

    h.members = [member("A", "Alice"), member("B", "Bob")]; // Carol が候補から消えた
    view.rerender(tree(view.qc)); // 同じ QueryClient を使い回す (キャッシュに Carol のデータが残っていても出ないこと)
    await waitFor(() => expect(screen.queryByText("CAROL_MEET")).toBeNull());
    expect(await screen.findByText("ALICE_MEET")).toBeInTheDocument();
  });

  it("W1: 達成日は status が achieved のときだけ出る (目標・マイルストーンとも)", async () => {
    h.rpc.mockResolvedValue({
      data: [
        goal({
          id: "g1", status: "active", achieved_at: "2026-02-03T00:00:00Z",
          milestones: [
            { id: "m1", title: "MS_ACTIVE", type: "time", params: { style: "Fr", distance: 50, target_time: 30.5 } as never,
              deadline: null, status: "in_progress", achieved_at: "2026-02-04T00:00:00Z" },
          ],
        }),
      ],
      error: null,
    });
    renderTab();
    await screen.findByText("MS_ACTIVE");
    expect(document.body.textContent).not.toContain(messages.goals.milestone.achievedDateLabel);
  });

  it("W1: achieved の目標・マイルストーンには達成日が出る", async () => {
    h.rpc.mockResolvedValue({
      data: [
        goal({
          id: "g1", status: "achieved", achieved_at: "2026-02-03T00:00:00Z",
          milestones: [
            { id: "m1", title: "MS_DONE", type: "time", params: { style: "Fr", distance: 50, target_time: 30.5 } as never,
              deadline: null, status: "achieved", achieved_at: "2026-02-04T00:00:00Z" },
          ],
        }),
      ],
      error: null,
    });
    renderTab();
    await screen.findByText("MS_DONE");
    const n = document.body.textContent!.split(messages.goals.milestone.achievedDateLabel).length - 1;
    expect(n).toBe(2);
  });
});

