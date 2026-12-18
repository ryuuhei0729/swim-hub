// =============================================================================
// TodoScreen.test.tsx — ヘッダーの ToDo から開く「やること」の画面と useTodoItems
// =============================================================================
// Sprint Contract v1 (2026-12-18 mobile 共通ヘッダー + 5タブ) の PM 決定 1・2 と自動テスト項目:
//   - 出欠はイベント単位の行 (未回答の出欠1件 = 1行)。種類ごとの見出し (出欠 / エントリー / 記録) で並べ、各行にチーム名を出す
//   - 出欠の行 → navigate("MainTabs", { screen: "Teams", params: { teamId, initialTab: "attendance", asMember: true } })
//   - エントリーの行 → CompetitionTabForm (initialTab: "entry")、記録の行 → CompetitionTabForm (initialTab: "record")
//     (どちらも teamId を渡さない。ホームの DashboardNoticesSection の [SC-6] を引き継ぐ: 保存後にチームタブへ popTo させない)
//   - 承認済みかつ有効なチームだけが対象。所属チームなしでも落ちない
//   - loading / error (再試行) / empty の3状態
//   - useTodoItems の count = 行数 (ヘッダーのバッジに使う)
// 旧 components/dashboard/__tests__/DashboardNoticesSection.test.tsx の「やること」の観点 ([SC-6] [AT-1] 記録の遷移) はここへ移した。
// 実ナビゲーションでの戻り先は __tests__/navigation-integration/todoNavigation.integration.test.tsx。
//
// 前提 (★ = QA が決めた形。実装と食い違うときは QA に相談):
//   ★ 3状態の testID: todo-loading / todo-error / todo-empty (RN の testID。DOM では testid 属性)
//   ★ エラーの再試行ボタンの文言は common.retry (ErrorView と同じ)
//   - 行は押せる要素 (Pressable) で、中の文字に「イベント名 (大会名)」と「チーム名」を含む
// =============================================================================

import React from "react";
import { act, fireEvent, renderHook, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it } from "vitest";
import ja from "@apps/shared/messages/ja.json";
import {
  attendanceItem,
  byTestId,
  entryItem,
  errorState,
  h,
  loadedState,
  loadingState,
  membership,
  openedParams,
  renderWithQueryClient,
  resetHeaderNotices,
  unrecordedItem,
} from "./headerNoticesHarness";
import { TodoScreen } from "../TodoScreen";
import { useTodoItems } from "@/hooks/useTodoItems";

const KAIHO = membership("team-1", "スイムクラブ海峰");
const GUMA = membership("team-2", "Guma");

function seedAllKinds() {
  h.teams = [KAIHO, GUMA];
  h.attendance = loadedState([
    attendanceItem("team-1", "スイムクラブ海峰", "p1", "合同練習", "2026-12-20"),
    attendanceItem("team-1", "スイムクラブ海峰", "c1", "冬季記録会", "2026-12-27", "competition"),
  ]);
  h.entries = loadedState([entryItem("team-2", "Guma", "comp-9", "春季選手権", "2027-03-20")]);
  h.unrecorded = loadedState([unrecordedItem("comp-2", "秋季記録会", "2026-11-23")]);
}

const row = (name: RegExp) => screen.getByRole("button", { name });
const follows = (a: HTMLElement, b: HTMLElement) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

beforeEach(() => resetHeaderNotices());

describe("TodoScreen — 行", () => {
  it("出欠はイベント単位で1行ずつ出し、各行にチーム名を出す", () => {
    seedAllKinds();
    renderWithQueryClient(<TodoScreen />);

    const practice = row(/合同練習/);
    const competition = row(/冬季記録会/);
    expect(practice).not.toBe(competition);
    expect(practice.textContent).toContain("スイムクラブ海峰");
    expect(competition.textContent).toContain("スイムクラブ海峰");
    expect(row(/春季選手権/).textContent).toContain("Guma");
  });

  it("出欠 → エントリー → 記録 の順に並べる", () => {
    seedAllKinds();
    renderWithQueryClient(<TodoScreen />);

    const attendance = row(/冬季記録会/);
    const entry = row(/春季選手権/);
    const record = row(/秋季記録会/);
    expect(follows(row(/合同練習/), entry)).toBe(true);
    expect(follows(attendance, entry)).toBe(true);
    expect(follows(entry, record)).toBe(true);
  });

  it("所属チームが無くても落ちず、記録の未入力だけを出す", () => {
    h.teams = [];
    h.unrecorded = loadedState([unrecordedItem("comp-2", "秋季記録会", "2026-11-23")]);
    renderWithQueryClient(<TodoScreen />);
    expect(row(/秋季記録会/)).toBeTruthy();
  });

  it("出欠とエントリーは承認済みかつ有効なチームだけを対象にする", () => {
    h.teams = [
      KAIHO,
      membership("team-pending", "承認待ち", { status: "pending", is_active: null }),
      membership("team-left", "脱退済み", { is_active: false }),
    ];
    renderWithQueryClient(<TodoScreen />);

    expect(h.calls.unansweredTeams.length).toBeGreaterThan(0);
    expect(h.calls.unsubmittedTeams.length).toBeGreaterThan(0);
    for (const teams of [...h.calls.unansweredTeams, ...h.calls.unsubmittedTeams]) {
      expect(teams.map((t) => t.team_id)).toEqual(["team-1"]);
    }
  });
});

describe("TodoScreen — 行を押したときの遷移先", () => {
  it("[AT-1] 出欠の行 → チームタブの出欠を利用者ビューで開く", () => {
    seedAllKinds();
    renderWithQueryClient(<TodoScreen />);

    fireEvent.click(row(/合同練習/));

    expect(h.navigate).toHaveBeenCalledWith("MainTabs", {
      screen: "Teams",
      params: { teamId: "team-1", initialTab: "attendance", asMember: true },
    });
  });

  it("[SC-6] エントリーの行 → CompetitionTabForm のエントリータブ。teamId は渡さない", () => {
    seedAllKinds();
    renderWithQueryClient(<TodoScreen />);

    fireEvent.click(row(/春季選手権/));

    const params = openedParams("CompetitionTabForm") as Record<string, unknown>;
    expect(params).toEqual({ competitionId: "comp-9", date: "2027-03-20", initialTab: "entry" });
    expect(Object.prototype.hasOwnProperty.call(params, "teamId")).toBe(false);
  });

  it("記録の行 → CompetitionTabForm の記録タブ", () => {
    seedAllKinds();
    renderWithQueryClient(<TodoScreen />);

    fireEvent.click(row(/秋季記録会/));

    expect(openedParams("CompetitionTabForm")).toEqual({
      competitionId: "comp-2",
      date: "2026-11-23",
      initialTab: "record",
    });
  });
});

describe("TodoScreen — loading / error / empty", () => {
  it("読み込み中は todo-loading を出し、空の表示は出さない", () => {
    h.teams = [KAIHO];
    h.attendance = loadingState();
    const { container } = renderWithQueryClient(<TodoScreen />);
    expect(byTestId(container, "todo-loading")).not.toBeNull();
    expect(byTestId(container, "todo-empty")).toBeNull();
  });

  it("チーム一覧の読み込み中も todo-loading を出す", () => {
    h.teamsState = { ...h.teamsState, isLoading: true };
    const { container } = renderWithQueryClient(<TodoScreen />);
    expect(byTestId(container, "todo-loading")).not.toBeNull();
    expect(byTestId(container, "todo-empty")).toBeNull();
  });

  it("取得に失敗したら todo-error と再試行を出し、再試行で失敗したクエリを取り直す", async () => {
    h.teams = [KAIHO];
    const failed = errorState<unknown[]>();
    h.attendance = failed;
    const { container } = renderWithQueryClient(<TodoScreen />);

    expect(byTestId(container, "todo-error")).not.toBeNull();
    expect(byTestId(container, "todo-empty")).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByText(ja.common.retry));
    });
    await waitFor(() => expect(failed.refetch).toHaveBeenCalled());
  });

  it("やることが無ければ todo-empty を出す", () => {
    h.teams = [KAIHO];
    const { container } = renderWithQueryClient(<TodoScreen />);
    expect(byTestId(container, "todo-empty")).not.toBeNull();
    expect(byTestId(container, "todo-loading")).toBeNull();
    expect(byTestId(container, "todo-error")).toBeNull();
  });
});

// -----------------------------------------------------------------------------
// 種類ごとに日付の昇順 (Phase B の Medium: 出欠はフックが練習→大会の順で返すので、近い大会が1月の練習の下に出ていた)。
// フックには日付の逆順 (出欠は練習 12-27 → 大会 12-20) で渡す。修正前は渡した順のまま出るので赤になる
// -----------------------------------------------------------------------------
describe("ToDo の並び順", () => {
  function seedReversed() {
    h.teams = [KAIHO];
    h.attendance = loadedState([
      attendanceItem("team-1", "スイムクラブ海峰", "p9", "年末練習", "2026-12-27"),
      attendanceItem("team-1", "スイムクラブ海峰", "c1", "冬季記録会", "2026-12-20", "competition"),
      attendanceItem("team-1", "スイムクラブ海峰", "p1", "合同練習", "2026-12-23"),
    ]);
    h.entries = loadedState([
      entryItem("team-1", "スイムクラブ海峰", "comp-b", "春季選手権", "2027-03-20"),
      entryItem("team-1", "スイムクラブ海峰", "comp-a", "冬季選手権", "2027-01-10"),
    ]);
    h.unrecorded = loadedState([
      unrecordedItem("comp-y", "市民大会", "2026-12-10"),
      unrecordedItem("comp-x", "秋季記録会", "2026-11-23"),
    ]);
  }

  it("useTodoItems は種類 (出欠 → エントリー → 記録) の中で日付の昇順に並べる", () => {
    seedReversed();
    const { result } = renderHook(() => useTodoItems(), {
      wrapper: ({ children }: { children: React.ReactNode }) => (
        <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
      ),
    });
    const order = result.current.rows.map((r) => `${r.kind}:${r.eventDate}`);
    expect(order).toEqual([
      "attendance:2026-12-20",
      "attendance:2026-12-23",
      "attendance:2026-12-27",
      "entry:2027-01-10",
      "entry:2027-03-20",
      "record:2026-11-23",
      "record:2026-12-10",
    ]);
  });

  it("画面でも、出欠は大会 12-20 が練習 12-27 より先に出る", () => {
    seedReversed();
    renderWithQueryClient(<TodoScreen />);
    expect(follows(row(/冬季記録会/), row(/合同練習/))).toBe(true);
    expect(follows(row(/合同練習/), row(/年末練習/))).toBe(true);
    expect(follows(row(/冬季選手権/), row(/春季選手権/))).toBe(true);
    expect(follows(row(/秋季記録会/), row(/市民大会/))).toBe(true);
  });
});

describe("useTodoItems", () => {
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
  );

  it("count は ToDo の行数 (出欠はイベント単位: 2 + エントリー 1 + 記録 1 = 4)", () => {
    seedAllKinds();
    const { result } = renderHook(() => useTodoItems(), { wrapper });
    expect(result.current.count).toBe(4);
    expect(result.current.rows).toHaveLength(4);
  });

  it("何も無ければ count は 0", () => {
    h.teams = [KAIHO];
    const { result } = renderHook(() => useTodoItems(), { wrapper });
    expect(result.current.count).toBe(0);
    expect(result.current.rows).toHaveLength(0);
  });

  it("承認待ち・脱退済みのチームの出欠は数えない (フックに渡すチームで絞る)", () => {
    h.teams = [membership("team-pending", "承認待ち", { status: "pending", is_active: null })];
    renderHook(() => useTodoItems(), { wrapper });
    for (const teams of h.calls.unansweredTeams) expect(teams).toEqual([]);
  });
});
