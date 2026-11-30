/**
 * TeamMemberGoalsList (mobile) — 管理者「メンバーの目標」のメンバー一覧
 *
 *   [L-01] 候補は承認済み・アクティブな泳者だけ (非泳者・未承認・非アクティブ・is_active=null を出さない)。
 *          候補0人なら「選択できるメンバーがいません」(旧 TeamMemberGoalsTab から移設)
 *   [L-02] 名前で検索できる (大文字小文字を区別しない・前後の空白を無視)。該当なしの文言
 *   [L-03] 行の右に一番近い大会の目標の進み具合: % / 達成 / 中止 / 未設定 / 目標 N件 / 取得失敗。
 *          取得中は文言を出さない
 *   [L-04] 押すと onSelect に userId と name が渡る (名前が空なら「名前未設定」)
 *   [L-05] 候補全員分の get_team_member_goals を呼び、候補外のメンバーは呼ばない。書き込みは0回
 */
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TeamMemberGoalsList } from "../TeamMemberGoalsList";
import ja from "../../../../../../packages/shared/messages/ja.json";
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

vi.mock("@/contexts/AuthProvider");
// `__mocks__/react-native.ts` の TextInput は onChangeText を DOM の change に配線しない
// (未知 prop として捨てられる) ので、検索欄の入力を通すためにここだけ差し替える
// (components/goals/__tests__/TimeSecondsInput.test.tsx と同じ形)
vi.mock("react-native", async (importOriginal) => {
  const original = await importOriginal<typeof import("react-native")>();
  return {
    ...original,
    TextInput: ({
      onChangeText,
      value,
      testID,
      ...props
    }: {
      onChangeText?: (text: string) => void;
      value?: string;
      testID?: string;
    } & Record<string, unknown>) =>
      React.createElement("input", {
        type: "text",
        ...props,
        "data-testid": testID,
        value,
        onChange: (e: React.ChangeEvent<HTMLInputElement>) => onChangeText?.(e.target.value),
      }),
  };
});

const T = ja.teamMemberGoals;
const MEMBERS = [mem("A", "Alice"), mem("B", "Bob")];

let fake: GoalsFake;

function renderList(members: unknown[] = MEMBERS) {
  const onSelect = vi.fn();
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={qc}>
      <TeamMemberGoalsList teamId={TEAM_ID} members={members as never} onSelect={onSelect} />
    </QueryClientProvider>,
  );
  return { ...view, onSelect, qc };
}

/** 行 (Pressable) は DOM 属性 `testid` で引く (RN モックは data-testid に変換しない) */
const row = (userId: string) =>
  document.querySelector<HTMLElement>(`[testid="member-goals-member-${userId}"]`);
function getRow(userId: string): HTMLElement {
  const el = row(userId);
  if (!el) throw new Error(`member-goals-member-${userId} が見つからない`);
  return el;
}
const rowIds = () =>
  Array.from(document.querySelectorAll<HTMLElement>('[testid^="member-goals-member-"]')).map(
    (el) => (el.getAttribute("testid") ?? "").replace("member-goals-member-", ""),
  );
/** 検索欄 (TextInput は data-testid に変換される) */
const search = () => screen.getByTestId("member-goals-search") as HTMLInputElement;
const type = (value: string) => fireEvent.change(search(), { target: { value } });

beforeEach(() => {
  fake = makeGoalsFake();
  setAuthWithGoalsFake(fake);
});

describe("[L-01] 候補の絞り込み", () => {
  it("非泳者・未承認・非アクティブ・is_active=null は候補に出ない", async () => {
    fake.rpc.mockResolvedValue({ data: [], error: null });
    renderList([
      mem("A", "Alice"),
      mem("N", "NonSwimmer", { is_swimmer: false }),
      mem("P", "Pending", { status: "pending" }),
      mem("I", "Inactive", { is_active: false }),
      mem("U", "NullActive", { is_active: null }),
    ]);
    expect(screen.getByText("Alice")).toBeTruthy();
    for (const n of ["NonSwimmer", "Pending", "Inactive", "NullActive"]) {
      expect(screen.queryByText(n)).toBeNull();
    }
    expect(rowIds()).toEqual(["A"]);
  });

  it("is_swimmer が undefined / null の古いデータは泳者として扱う (候補に出る)", () => {
    fake.rpc.mockReturnValue(new Promise(() => {}));
    renderList([
      mem("X", "Undef", { is_swimmer: undefined }),
      mem("Y", "NullSwimmer", { is_swimmer: null }),
    ]);
    expect(rowIds()).toEqual(["X", "Y"]);
  });

  it("候補が0人なら「選択できるメンバーがいません」で、検索欄も rpc も無い", () => {
    renderList([mem("N", "NonSwimmer", { is_swimmer: false })]);
    expect(screen.getByText(T.noSelectableMembers)).toBeTruthy();
    expect(screen.queryByTestId("member-goals-search")).toBeNull();
    expect(fake.rpc).not.toHaveBeenCalled();
  });

  it("メンバー配列が空でも落ちない (候補0人の表示)", () => {
    renderList([]);
    expect(screen.getByText(T.noSelectableMembers)).toBeTruthy();
  });
});

describe("[L-02] 検索", () => {
  const MANY = [mem("A", "Alice"), mem("B", "Bob"), mem("C", "alicia"), mem("D", "山田 太郎")];

  beforeEach(() => {
    fake.rpc.mockResolvedValue({ data: [], error: null });
  });

  it("名前の部分一致で絞り込み、大文字小文字を区別しない", () => {
    renderList(MANY);
    expect(rowIds()).toEqual(["A", "B", "C", "D"]);

    type("ALI");
    expect(rowIds()).toEqual(["A", "C"]);
  });

  it("前後の空白は無視する / 日本語でも引ける", () => {
    renderList(MANY);

    type("  bob  ");
    expect(rowIds()).toEqual(["B"]);

    type("山田");
    expect(rowIds()).toEqual(["D"]);
  });

  it("該当なしなら「該当するメンバーがいません」、空にすると全員に戻る", () => {
    renderList(MANY);

    type("zzz");
    expect(rowIds()).toEqual([]);
    expect(screen.getByText(T.list.noMatch)).toBeTruthy();

    type("");
    expect(rowIds()).toEqual(["A", "B", "C", "D"]);
    expect(screen.queryByText(T.list.noMatch)).toBeNull();
  });

  it("空白だけの入力は絞り込まない (全員出る)", () => {
    renderList(MANY);
    type("   ");
    expect(rowIds()).toEqual(["A", "B", "C", "D"]);
  });

  it("検索しても rpc を呼び直さない (全員分は最初に1回ずつ)", async () => {
    renderList(MANY);
    await waitFor(() => expect(fake.rpc).toHaveBeenCalledTimes(4));
    type("ali");
    type("");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(fake.rpc).toHaveBeenCalledTimes(4);
  });
});

describe("[L-03] 進み具合の表示", () => {
  const valueOf = (userId: string) => getRow(userId).textContent?.replace(/^.*?(Alice|Bob|Carol|Dave|Eve|Frank)/, "") ?? "";

  it("一番近い大会の目標がマイルストーン 1/2 達成なら 50%", async () => {
    answerByMember(fake, {
      A: { data: [goal({ id: "g1", milestones: [MS("a", "achieved"), MS("b", "in_progress")] })], error: null },
    });
    renderList([mem("A", "Alice")]);
    await waitFor(() => expect(valueOf("A")).toBe("50%"));
  });

  it("% は四捨五入した整数 (1/3 → 33%、2/3 → 67%)", async () => {
    answerByMember(fake, {
      A: { data: [goal({ id: "g1", milestones: [MS("a", "achieved"), MS("b", "in_progress"), MS("c", "in_progress")] })], error: null },
      B: { data: [goal({ id: "g2", milestones: [MS("a", "achieved"), MS("b", "achieved"), MS("c", "in_progress")] })], error: null },
    });
    renderList();
    await waitFor(() => expect(valueOf("A")).toBe("33%"));
    expect(valueOf("B")).toBe("67%");
  });

  it("🚨 先頭に出すのは一番近い (日付が早い) 今後の大会の目標。終わった大会と大会なしは後ろ", async () => {
    answerByMember(fake, {
      A: {
        data: [
          // 大会なし (100%) / 終わった大会 (0%) / 遠い大会 (100%) / 近い大会 (50%)
          goal({ id: "gn", competition_id: null, competition_title: null, competition_date: null, milestones: [MS("x", "achieved")] }),
          goal({ id: "gp", competition_date: "2020-01-01", milestones: [MS("y", "expired")] }),
          goal({ id: "gfar", competition_date: "2099-12-01", milestones: [MS("z", "achieved")] }),
          goal({ id: "gnear", competition_date: "2099-01-01", milestones: [MS("a", "achieved"), MS("b", "in_progress")] }),
        ],
        error: null,
      },
    });
    renderList([mem("A", "Alice")]);
    await waitFor(() => expect(valueOf("A")).toBe("50%"));
  });

  it("一番近い大会の目標が達成なら「達成」、中止なら「中止」", async () => {
    answerByMember(fake, {
      A: { data: [goal({ id: "g1", status: "achieved", achieved_at: "2026-02-03T00:00:00Z" })], error: null },
      B: { data: [goal({ id: "g2", status: "cancelled" })], error: null },
    });
    renderList();
    await waitFor(() => expect(valueOf("A")).toBe(T.status.goal.achieved));
    expect(valueOf("B")).toBe(T.status.goal.cancelled);
  });

  it("目標が無い / 終わった大会の目標しか無いなら「未設定」", async () => {
    answerByMember(fake, {
      A: { data: [], error: null },
      B: { data: [goal({ id: "gp", competition_date: "2020-01-01", competition_end_date: "2020-01-03" })], error: null },
    });
    renderList();
    await waitFor(() => expect(valueOf("A")).toBe(T.list.noGoal));
    expect(valueOf("B")).toBe(T.list.noGoal);
  });

  it("マイルストーンの無い進行中の目標は % ではなく「目標 N件」(今後の目標の件数)", async () => {
    answerByMember(fake, {
      A: {
        data: [
          goal({ id: "g1", competition_date: "2099-01-01" }),
          goal({ id: "g2", competition_date: "2099-02-01" }),
          // 終わった大会は数えない
          goal({ id: "gp", competition_date: "2020-01-01" }),
        ],
        error: null,
      },
    });
    renderList([mem("A", "Alice")]);
    await waitFor(() =>
      expect(valueOf("A")).toBe(T.list.goalCount.replace("{count}", "2")),
    );
    expect(valueOf("A")).not.toMatch(/%/);
  });

  it("🚨 取得に失敗したメンバーだけ「取得失敗」で、他のメンバーの表示は巻き込まない (生のエラー文は出さない)", async () => {
    answerByMember(fake, {
      A: { data: null, error: { message: "RAW_DB_SECRET", code: "P0001" } },
      B: { data: [goal({ id: "g1", milestones: [MS("a", "achieved")] })], error: null },
    });
    renderList();
    await waitFor(() => expect(valueOf("A")).toBe(T.list.loadFailed));
    expect(valueOf("B")).toBe("100%");
    expect(document.body.textContent).not.toContain("RAW_DB_SECRET");
  });

  it("取得中は進み具合の文言を出さない (「未設定」と誤読させない)", () => {
    answerByMember(fake, { A: "pending" });
    renderList([mem("A", "Alice")]);
    expect(valueOf("A")).toBe("");
    expect(screen.queryByText(T.list.noGoal)).toBeNull();
    expect(screen.queryByText(T.list.loadFailed)).toBeNull();
  });

  it("読み上げラベルは「名前 進み具合」、取得中は名前だけ", async () => {
    answerByMember(fake, {
      A: { data: [goal({ id: "g1", milestones: [MS("a", "achieved"), MS("b", "in_progress")] })], error: null },
      B: "pending",
    });
    renderList();
    await waitFor(() => expect(getRow("A").getAttribute("accessibilitylabel")).toBe("Alice 50%"));
    expect(getRow("B").getAttribute("accessibilitylabel")).toBe("Bob");
  });

  it("注記 (最後にアプリで更新した時点の状態) を一覧の上に出す", () => {
    fake.rpc.mockReturnValue(new Promise(() => {}));
    renderList();
    expect(screen.getByText(T.snapshotNote)).toBeTruthy();
  });
});

describe("[L-04] 押したとき", () => {
  it("行を押すと onSelect に { userId, name } が1回渡る", () => {
    fake.rpc.mockResolvedValue({ data: [], error: null });
    const { onSelect } = renderList();

    fireEvent.click(getRow("B"));

    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith({ userId: "B", name: "Bob" });
  });

  it("名前が空のメンバーは「名前未設定」で表示し、onSelect にも同じ名前を渡す (見出しが空にならない)", () => {
    fake.rpc.mockResolvedValue({ data: [], error: null });
    const { onSelect } = renderList([mem("E", "")]);

    expect(getRow("E").textContent).toContain(ja.teams.mobile.unnamedMember);
    fireEvent.click(getRow("E"));
    expect(onSelect).toHaveBeenCalledWith({ userId: "E", name: ja.teams.mobile.unnamedMember });
  });

  it("検索で絞り込んだ後に押しても、押した行のメンバーが渡る", () => {
    fake.rpc.mockResolvedValue({ data: [], error: null });
    const { onSelect } = renderList([mem("A", "Alice"), mem("B", "Bob"), mem("C", "Carol")]);

    type("car");
    fireEvent.click(getRow("C"));

    expect(onSelect).toHaveBeenCalledWith({ userId: "C", name: "Carol" });
  });

  it("取得中・取得失敗でも押せる (詳細で再試行できる)", async () => {
    answerByMember(fake, { A: "pending", B: { data: null, error: { message: "x", code: "P0001" } } });
    const { onSelect } = renderList();
    await waitFor(() => expect(getRow("B").textContent).toContain(T.list.loadFailed));

    fireEvent.click(getRow("A"));
    fireEvent.click(getRow("B"));

    expect(onSelect.mock.calls).toEqual([
      [{ userId: "A", name: "Alice" }],
      [{ userId: "B", name: "Bob" }],
    ]);
  });
});

describe("[L-05] 取得", () => {
  it("候補全員分の get_team_member_goals を {p_team_id, p_member_id} で1回ずつ呼び、候補外は呼ばない", async () => {
    fake.rpc.mockResolvedValue({ data: [], error: null });
    renderList([
      mem("A", "Alice"),
      mem("N", "NonSwimmer", { is_swimmer: false }),
      mem("B", "Bob"),
      mem("P", "Pending", { status: "pending" }),
    ]);

    await waitFor(() => expect(fake.rpc).toHaveBeenCalledTimes(2));
    expect(fake.rpc.mock.calls).toEqual(
      expect.arrayContaining([
        ["get_team_member_goals", { p_team_id: TEAM_ID, p_member_id: "A" }],
        ["get_team_member_goals", { p_team_id: TEAM_ID, p_member_id: "B" }],
      ]),
    );
    const requested = fake.rpc.mock.calls.map((call) => (call[1] as { p_member_id: string }).p_member_id);
    expect(requested).not.toContain("N");
    expect(requested).not.toContain("P");
  });

  it("書き込み系 (insert/update/delete/upsert) は0回で、rpc は get_team_member_goals だけ", async () => {
    fake.rpc.mockResolvedValue({ data: [goal({ id: "g1" })], error: null });
    renderList();
    await waitFor(() => expect(fake.rpc).toHaveBeenCalledTimes(2));
    for (const spy of Object.values(fake.writes)) expect(spy).not.toHaveBeenCalled();
    expect(new Set(fake.rpc.mock.calls.map((c) => c[0]))).toEqual(new Set(["get_team_member_goals"]));
  });
});
