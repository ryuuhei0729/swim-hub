/**
 * TeamMemberGoalDetail (mobile) — 管理者「メンバーの目標」の1人分の詳細
 *
 * 旧 TeamMemberGoalsTab.test.tsx (横スクロールのチップで1人選ぶ → 下に詳細) の
 * 「選んだ後」の観点をここへ移した。Sprint Contract v1 S8 / v2 (初期タイム全廃) SC6 / SC7 / SC7b / D2 / D8 /
 * 付録B W1。
 *   - 状態 (取得中 / 空 / エラー + 再試行) と、メンバーが変わったとき旧データを出さない
 *   - 表示内容 (達成率 = マイルストーン達成率、Best 差、水路ラベル、セクション順、終わった大会を出さない)
 *   - 閲覧のみ (書き込み 0 回)
 *   - 一覧と同じキャッシュを使う (一覧で取得済みなら取り直さない)
 *
 * 旧テストから仕様ごと消えた観点 (ここでは見ない):
 *   - 「未選択ではヒントが出て rpc は呼ばれない」「未選択では注記を出さない」
 *     → 「未選択」の状態が無くなった (一覧で押して画面遷移する)。一覧側は全員分を取る
 *   - W2「選択中メンバー名が結果の上に固定表示」→ 名前は画面の見出し (MainStack の
 *     options.title = route.params.memberName)。navigation/__tests__/MainStack.routes.test.tsx で見る
 *   - W4「選択中が候補から消えたら未選択に戻る」→ 選択チップが無くなった。詳細画面は
 *     route.params.memberId をそのまま表示する (QA レポートの「発見した問題」に記載)
 *   - 候補の絞り込み / 候補0人 → 一覧側 (TeamMemberGoalsList.test.tsx)
 */
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TeamMemberGoalDetail } from "../TeamMemberGoalDetail";
import { TeamMemberGoalsList } from "../TeamMemberGoalsList";
import { TeamMemberGoalCard } from "../TeamMemberGoalCard";
import ja from "../../../../../../packages/shared/messages/ja.json";
import type { TeamMemberGoal } from "@apps/shared/types/teamMemberGoals";
import {
  TEAM_ID,
  answerByMember,
  goal,
  makeGoalsFake,
  mem,
  milestone as MS,
  setAuthWithGoalsFake,
  type GoalsFake,
} from "./memberGoalsFixtures";

const h = vi.hoisted(() => ({
  // computeMilestoneRatio の差し替え口。既定は本物をそのまま呼ぶ (配線の検証だけセンチネルを返す)
  ratio: vi.fn(),
  actualRatio: null as null | ((milestones: ReadonlyArray<{ status: string }>) => number | null),
}));
vi.mock("@/components/goals/GoalProgressBar", () => ({
  GoalProgressBar: ({ progress }: { progress: number }) => (
    <div data-testid="goal-progress-bar" data-progress={String(progress)} />
  ),
}));
vi.mock("@apps/shared/utils/milestoneRatio", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@apps/shared/utils/milestoneRatio")>();
  h.actualRatio = actual.computeMilestoneRatio;
  h.ratio.mockImplementation(actual.computeMilestoneRatio);
  return { ...actual, computeMilestoneRatio: h.ratio };
});
// フォーカスポイントの欄は別の RPC を呼ぶ別部品 (TeamMemberFocusPoints.test.tsx で確かめる)。
// このテストは大会目標・マイルストーンの振る舞いだけを見るので、受け取った値だけ出す代役にする
vi.mock("../TeamMemberFocusPoints", () => ({
  TeamMemberFocusPoints: ({ teamId, memberId }: { teamId: string; memberId: string }) => (
    <div data-testid="member-focus-points-stub" data-team={teamId} data-member={memberId} />
  ),
}));
vi.mock("@/contexts/AuthProvider");

const T = ja.teamMemberGoals;

let fake: GoalsFake;

function treeOf(qc: QueryClient, memberId: string) {
  return (
    <QueryClientProvider client={qc}>
      <TeamMemberGoalDetail teamId={TEAM_ID} memberId={memberId} />
    </QueryClientProvider>
  );
}

function renderDetail(memberId = "A") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return { qc, ...render(treeOf(qc, memberId)) };
}

beforeEach(() => {
  h.ratio.mockReset();
  if (h.actualRatio) h.ratio.mockImplementation(h.actualRatio);
  fake = makeGoalsFake();
  setAuthWithGoalsFake(fake);
});

describe("フォーカスポイントの欄", () => {
  it("そのメンバーの teamId / memberId をフォーカスポイントの欄に渡す", () => {
    fake.rpc.mockResolvedValue({ data: [], error: null });
    renderDetail("A");
    const stub = screen.getByTestId("member-focus-points-stub");
    expect(stub.getAttribute("data-team")).toBe(TEAM_ID);
    expect(stub.getAttribute("data-member")).toBe("A");
  });
});

describe("状態と切替", () => {
  it("rpc が {p_team_id, p_member_id} で1回だけ呼ばれる", async () => {
    fake.rpc.mockResolvedValue({ data: [], error: null });
    renderDetail("A");
    await waitFor(() => expect(fake.rpc).toHaveBeenCalled());
    expect(fake.rpc.mock.calls).toEqual([
      ["get_team_member_goals", { p_team_id: TEAM_ID, p_member_id: "A" }],
    ]);
  });

  it("ローディング中はスピナー文言、空文言は出ない", async () => {
    fake.rpc.mockReturnValue(new Promise(() => {}));
    renderDetail();
    expect(await screen.findByText(ja.common.loading)).toBeTruthy();
    expect(screen.queryByText(T.empty)).toBeNull();
  });

  it("空: 目標0件", async () => {
    fake.rpc.mockResolvedValue({ data: [], error: null });
    renderDetail();
    expect(await screen.findByText(T.empty)).toBeTruthy();
    expect(screen.getByText(T.emptyDesc)).toBeTruthy();
  });

  it("エラー: 生文言は出さず汎用文言 + 再試行で復帰", async () => {
    fake.rpc.mockResolvedValueOnce({ data: null, error: { message: "RAW_DB_SECRET", code: "P0001" } });
    renderDetail();
    expect(await screen.findByText(T.loadError)).toBeTruthy();
    expect(screen.queryByText(/RAW_DB_SECRET/)).toBeNull();
    fake.rpc.mockResolvedValueOnce({
      data: [goal({ id: "g1", competition_title: "回復後" })],
      error: null,
    });
    fireEvent.click(screen.getByText(T.retry));
    expect(await screen.findByText("回復後")).toBeTruthy();
  });

  it("memberId が変わった直後 (新メンバー取得中) に旧メンバーの目標名が無い", async () => {
    answerByMember(fake, {
      A: { data: [goal({ id: "gA", competition_title: "ALICE_MEET" })], error: null },
      B: "pending",
    });
    const view = renderDetail("A");
    expect(await screen.findByText("ALICE_MEET")).toBeTruthy();

    view.rerender(treeOf(view.qc, "B"));
    await waitFor(() => expect(fake.rpc).toHaveBeenCalledTimes(2));
    expect(screen.queryByText("ALICE_MEET")).toBeNull();
    expect(screen.getByText(ja.common.loading)).toBeTruthy();
    // フォーカスポイントの欄も新しいメンバーに切り替わる
    expect(screen.getByTestId("member-focus-points-stub").getAttribute("data-member")).toBe("B");
  });

  it("🚨 一覧で取得済みのメンバーを開くと取り直さず、一覧と同じデータを出す (キャッシュ共有)", async () => {
    answerByMember(fake, {
      A: { data: [goal({ id: "gA", competition_title: "CACHED_MEET" })], error: null },
      B: { data: [], error: null },
    });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const view = render(
      <QueryClientProvider client={qc}>
        <TeamMemberGoalsList
          teamId={TEAM_ID}
          members={[mem("A", "Alice"), mem("B", "Bob")]}
          onSelect={() => {}}
        />
      </QueryClientProvider>,
    );
    // 一覧が全員分を取り終える
    await waitFor(() => expect(fake.rpc).toHaveBeenCalledTimes(2));
    await screen.findByText(T.list.noGoal);

    // 画面遷移相当: 一覧を外して詳細を出す (同じ QueryClient)
    view.rerender(treeOf(qc, "A"));
    // ローディングを挟まず、そのまま出る
    expect(screen.getByText("CACHED_MEET")).toBeTruthy();
    expect(screen.queryByText(ja.common.loading)).toBeNull();
    // staleTime 内なので取り直さない (rpc は一覧の2回のまま)
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(fake.rpc).toHaveBeenCalledTimes(2);
  });
});

describe("表示内容", () => {
  async function show(goals: TeamMemberGoal[]) {
    fake.rpc.mockResolvedValue({ data: goals, error: null });
    renderDetail();
    await waitFor(() => expect(screen.queryByText(ja.common.loading)).toBeNull());
  }

  const text = () => document.body.textContent ?? "";
  const bars = () =>
    Array.from(document.querySelectorAll('[data-testid="goal-progress-bar"]')) as HTMLElement[];
  // 初期タイムと「達成率を計算できません」の文言 (どちらも v2 で撤去。キー削除後も文字列で探す)
  const REMOVED_TEXTS = ["初期タイム", "大会情報がないため達成率を計算できません"];

  it("[SC7] 達成率はマイルストーン達成率: 2件中1件達成で 50% (ベストや目標タイムに依存しない)。注記が出る", async () => {
    await show([
      goal({ id: "g1", current_best_time: 59, milestones: [MS("a", "achieved"), MS("b", "in_progress")] }),
    ]);
    expect(await screen.findByText("50%")).toBeTruthy();
    expect(bars().map((b) => b.dataset.progress)).toEqual(["50"]);
    expect(screen.getByText(T.snapshotNote)).toBeTruthy();
  });

  it("[D8] 達成率の見出しは「マイルストーン達成率」(goals.detail.milestoneRatio) で、「達成率」単独の見出しは無い (0件でも同じ)", async () => {
    await show([
      goal({ id: "g1", competition_title: "HAS_MS", milestones: [MS("a", "achieved"), MS("b", "in_progress")] }),
      goal({ id: "g0", competition_title: "NO_MS", competition_date: "2099-06-01", milestones: [] }),
    ]);
    await screen.findByText("HAS_MS");
    expect(screen.getAllByText(ja.goals.detail.milestoneRatio)).toHaveLength(2);
    expect(screen.queryByText("達成率")).toBeNull();
  });

  it("[SC7] 全件達成は 100%、達成0件 (1件以上あり) は 0% (「未設定」ではない)", async () => {
    await show([
      goal({ id: "gA", competition_title: "ALL_DONE", milestones: [MS("a", "achieved"), MS("b", "achieved")] }),
      goal({ id: "gZ", competition_title: "NONE_DONE", competition_date: "2099-06-01", milestones: [MS("c", "expired")] }),
    ]);
    expect(await screen.findByText("100%")).toBeTruthy();
    expect(screen.getByText("0%")).toBeTruthy();
    expect(text()).not.toContain(ja.goals.detail.notSet);
  });

  it("[D2] マイルストーン0件: 「未設定」を出し、% もバーも出さない", async () => {
    await show([goal({ id: "g0", milestones: [] })]);
    expect(await screen.findByText(ja.goals.detail.notSet)).toBeTruthy();
    expect(text()).not.toMatch(/%/);
    expect(bars()).toHaveLength(0);
  });

  it("[SC7] 大会NULL: 水路ラベル・Best 差は出さないが、達成率はマイルストーンから出す (「—」にしない)", async () => {
    await show([
      goal({
        id: "gN", competition_id: null, competition_title: null, competition_date: null, competition_pool_type: null,
        current_best_time: null, milestones: [MS("a", "achieved"), MS("b", "in_progress")],
      }),
    ]);
    expect(await screen.findByText("50%")).toBeTruthy();
    expect(screen.queryByText("—")).toBeNull();
    expect(text()).not.toContain(ja.common.poolTypeShort);
    expect(text()).not.toContain(ja.common.poolTypeLong);
    expect(text()).not.toMatch(/Best/);
  });

  it("[SC7b] 目標タイムの横に Best 差 (目標 1:00.00 − ベスト 65.00 = (Best-5.00)) を出す", async () => {
    await show([goal({ id: "g1", target_time: 60, current_best_time: 65 })]);
    const diff = await screen.findByText(/\(Best-5\.00\)/);
    const block = diff.parentElement as HTMLElement;
    expect(block.textContent).toContain("1:00.00");
    expect(block.textContent!.indexOf("1:00.00")).toBeLessThan(block.textContent!.indexOf("(Best-5.00)"));
    expect(block.textContent).not.toContain(ja.goals.detail.milestoneSection);
  });

  it.each([
    ["目標がベストより遅い (既に上回っている)", 60, 58.5, "(Best+1.50)"],
    ["目標とベストが同タイム", 60, 60, "(Best+0.00)"],
    ["浮動小数の端数を出さない", 23.79, 23.8, "(Best-0.01)"],
  ])("[SC7b] %s: %s − %s は %s", async (_label, target, best, expected) => {
    await show([goal({ id: "g1", target_time: target, current_best_time: best })]);
    expect(await screen.findByText(new RegExp(expected.replace(/[()+.]/g, "\\$&")))).toBeTruthy();
  });

  it("[SC7b] 大会あり・ベストなし (current_best_time=null): Best 差を出さない。達成率はマイルストーンで決まる", async () => {
    await show([goal({ id: "g0", current_best_time: null, milestones: [MS("a", "achieved")] })]);
    expect(await screen.findByText("100%")).toBeTruthy();
    expect(text()).not.toMatch(/Best/);
    expect(text()).toContain("1:00.00");
  });

  it("[SC6] 初期タイムと「達成率を計算できません」の文言を出さない (大会あり・大会NULL・マイルストーン0件のいずれでも)", async () => {
    await show([
      goal({ id: "g1", competition_title: "WITH_COMP" }),
      goal({ id: "gN", competition_id: null, competition_title: null, competition_date: null, competition_pool_type: null, current_best_time: null }),
    ]);
    await screen.findByText("WITH_COMP");
    for (const removed of REMOVED_TEXTS) expect(text()).not.toContain(removed);
  });

  it("水路ラベルは短水路(0)/長水路(1)で正しい", async () => {
    await show([
      goal({ id: "gs", competition_title: "SHORT", competition_pool_type: 0, competition_date: "2099-01-01" }),
      goal({ id: "gl", competition_title: "LONG", competition_pool_type: 1, competition_date: "2099-02-01", style_id: 2 }),
    ]);
    await screen.findByText("SHORT");
    expect(text()).toContain(ja.common.poolTypeShort);
    expect(text()).toContain(ja.common.poolTypeLong);
  });

  it("セクション順 今後→大会情報なし。大会が終わった目標は出ず、開催中の複数日大会は出る", async () => {
    await show([
      goal({ id: "gn", competition_id: null, competition_title: null, competition_date: null, competition_pool_type: null, current_best_time: null }),
      goal({ id: "gp", competition_title: "PAST", competition_date: "2020-01-01", status: "achieved", achieved_at: "2020-01-02T00:00:00Z" }),
      goal({ id: "go", competition_title: "ONGOING", competition_date: "2020-01-01", competition_end_date: "2099-12-31" }),
      goal({ id: "gf", competition_title: "FUTURE", competition_date: "2099-01-01" }),
    ]);
    await screen.findByText("FUTURE");
    const body = text();
    expect(body.indexOf(T.section.upcoming)).toBeGreaterThanOrEqual(0);
    expect(body.indexOf(T.section.upcoming)).toBeLessThan(body.indexOf(T.section.noCompetition));
    expect(screen.getByText("ONGOING")).toBeTruthy();
    expect(screen.queryByText("PAST")).toBeNull();
  });

  it("大会が終わった目標しか無いときは空の案内を出す", async () => {
    await show([
      goal({ id: "gp", competition_title: "PAST", competition_date: "2020-01-01", competition_end_date: "2020-01-03" }),
    ]);
    expect(await screen.findByText(T.empty)).toBeTruthy();
    expect(screen.getByText(T.emptyDesc)).toBeTruthy();
    expect(screen.queryByText("PAST")).toBeNull();
  });

  it("マイルストーン: タイトル・期限が出て、振り返り/編集/削除の文言が無い", async () => {
    await show([
      goal({
        id: "gm",
        milestones: [{ id: "m1", title: "MS_TITLE", type: "time", params: { style: "Fr", distance: 50, target_time: 30.5 } as never, deadline: "2099-03-01", status: "in_progress", achieved_at: null }],
      }),
    ]);
    expect(await screen.findByText("MS_TITLE")).toBeTruthy();
    expect(text()).toContain(ja.goals.milestone.deadlineLabel);
    expect(text()).not.toMatch(/振り返り|reflection|削除|編集/);
  });

  it("書き込み系: rpc は get_team_member_goals のみ、insert/update/delete/upsert は0回", async () => {
    await show([goal({ id: "g1", competition_title: "WRITE_CHECK" })]);
    await screen.findByText("WRITE_CHECK");
    for (const spy of Object.values(fake.writes)) expect(spy).not.toHaveBeenCalled();
    expect(new Set(fake.rpc.mock.calls.map((c) => c[0]))).toEqual(new Set(["get_team_member_goals"]));
  });
});

describe("付録B: W1", () => {
  const ms = (status: "in_progress" | "achieved") => ({
    id: "m1", title: "MS_X", type: "time" as const,
    params: { style: "Fr", distance: 50, target_time: 30.5 } as never,
    deadline: null, status, achieved_at: "2026-02-04T00:00:00Z",
  });

  it("W1: 注記はローディング中も表示", async () => {
    fake.rpc.mockReturnValue(new Promise(() => {}));
    renderDetail();
    await screen.findByText(ja.common.loading);
    expect(screen.getByText(T.snapshotNote)).toBeTruthy();
  });

  it("W1: 注記は空状態でも表示", async () => {
    fake.rpc.mockResolvedValue({ data: [], error: null });
    renderDetail();
    await screen.findByText(T.empty);
    expect(screen.getByText(T.snapshotNote)).toBeTruthy();
  });

  it("W1: 注記はエラー状態でも表示", async () => {
    fake.rpc.mockResolvedValue({ data: null, error: { message: "x", code: "P0001" } });
    renderDetail();
    await screen.findByText(T.loadError);
    expect(screen.getByText(T.snapshotNote)).toBeTruthy();
  });

  it("W1: 達成日は status=achieved のときだけ (active 目標 + in_progress マイルストーンには出ない)", async () => {
    fake.rpc.mockResolvedValue({
      data: [goal({ id: "g1", status: "active", achieved_at: "2026-02-03T00:00:00Z", milestones: [ms("in_progress")] })],
      error: null,
    });
    renderDetail();
    await screen.findByText("MS_X");
    expect(document.body.textContent).not.toContain(ja.goals.milestone.achievedDateLabel);
  });

  it("W1: achieved の目標とマイルストーンには達成日が出る (2箇所)", async () => {
    fake.rpc.mockResolvedValue({
      data: [goal({ id: "g1", status: "achieved", achieved_at: "2026-02-03T00:00:00Z", milestones: [ms("achieved")] })],
      error: null,
    });
    renderDetail();
    await screen.findByText("MS_X");
    expect(document.body.textContent!.split(ja.goals.milestone.achievedDateLabel).length - 1).toBe(2);
  });

  it("W1: 大会ありの判定は competition_id (date が無くても大会タイトルを出す)", async () => {
    fake.rpc.mockResolvedValue({
      data: [goal({ id: "g1", competition_id: "c9", competition_title: "ID_ONLY_MEET", competition_date: null })],
      error: null,
    });
    renderDetail();
    expect(await screen.findByText("ID_ONLY_MEET")).toBeTruthy();
  });
});

describe("[SC7 単一定義] TeamMemberGoalCard の達成率は computeMilestoneRatio の結果をそのまま出す", () => {
  const ms = (id: string, status: "achieved" | "in_progress") => ({
    id, title: `MS_${id}`, type: "time" as const, params: { style: "Fr", distance: 50, target_time: 30.5 } as never,
    deadline: null, status, achieved_at: null,
  });
  const g = goal({ id: "g1", milestones: [ms("a", "achieved"), ms("b", "in_progress")] });

  it("センチネル 37 を返すと 37% を出し、目標のマイルストーンを渡している", () => {
    h.ratio.mockReturnValue(37);
    render(<TeamMemberGoalCard goal={g} styleName="100m 自由形" />);
    expect(screen.getByText("37%")).toBeTruthy();
    expect(screen.queryByText("50%")).toBeNull();
    expect(h.ratio).toHaveBeenCalledWith(g.milestones);
  });

  it("null を返すと「未設定」で % を出さない (マイルストーンが2件あっても関数の結果に従う)", () => {
    h.ratio.mockReturnValue(null);
    render(<TeamMemberGoalCard goal={g} styleName="100m 自由形" />);
    expect(screen.getByText(ja.goals.detail.notSet)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/%/);
  });
});
