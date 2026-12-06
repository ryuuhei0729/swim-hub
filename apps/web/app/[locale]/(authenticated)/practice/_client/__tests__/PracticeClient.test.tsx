/**
 * PracticeClient テスト
 *
 * /practice 履歴タブの一覧本体 (mobile の練習タブに揃えた一覧)。詳細モーダル (PracticeDetailModal) と
 * タブモーダル (PracticeTabModal) は既に個別にテスト済みの再利用コンポーネントのため
 * 薄いスタブに差し替え、PracticeClient 自身が持つ「配線」ロジック
 * (行クリック→詳細モーダル open、編集→タブモーダル open、メニュー削除後の挙動) と、一覧の見え方を検証する。
 *
 * 一覧は、月の見出しの下に 1 日 1 行。メニュー (練習ログ) 1 件ごとに role="button" で押せる
 * (aria-label は「練習名 100m × 6」。メニューが 0 件の練習は練習名で押せる)。
 * 上のタグのボタン (aria-pressed) を押すと、タグが付いたメニューを種目ごとのカードに分け、
 * 各カード 5 件 +「もっと見る (あと n 件)」にする。もう一度押すと解除する。
 * 並べ替え・絞り込みのシート・件数ツールバーは廃止した。
 *
 * Sprint Contract 検証観点:
 *   [V-W-P01] 行クリックで詳細モーダルが開き、正しい practiceId/date が渡る
 *   [V-W-P07] シェアボタンのクリックは行クリック(詳細モーダルopen)を発火させない (stopPropagation)
 *   [V-W-P09] 一覧行に旧来のインライン編集/削除ボタンは存在しない (共有アクションはシェアボタンのみ)
 *   [V-W-P05] 最後の練習ログを削除しても親 practice は削除されない (メニュー0件の練習が残る。
 *             2026-11-28 に mobile に揃えた。以前の「残り0件なら親 practice もカスケード削除」は廃止)
 *   [V-W-P06] 練習ログを削除しても同じ practice に他のログが残る場合、親 practice は削除されない
 *   [#77]    メニューを押すと、押したログ1件だけを詳細に出すよう targetLogId が渡る (mobile と同じ)
 *   [V-W-P02] 詳細モーダルの onEditPractice から PracticeTabModal の practice タブが開く
 *   [V-W-P03] 詳細モーダルの onOpenPracticeLogTab から PracticeTabModal の practiceLog タブが開く
 *   [store リーク回帰] usePracticeStore は Dashboard/practice/competition の3画面で共有される
 *             module-level singleton。
 */

import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider, type AbstractIntlMessages } from "next-intl";
import { describe, expect, it, vi, beforeEach } from "vitest";
import messages from "@apps/shared/messages/ja.json";
import type { PracticeWithLogs, PracticeTag, Style } from "@apps/shared/types";
import { usePracticeStore } from "@/stores/practice/practiceStore";
import { UserFacingError } from "@swim-hub/shared/utils/userFacingError";

// -----------------------------------------------------------------------
// vi.hoisted — モック関数の巻き上げ対策
// -----------------------------------------------------------------------
// 日付の表示 (曜日・月の見出し) が実行環境のタイムゾーンに依存しないよう固定する
vi.hoisted(() => {
  process.env.TZ = "Asia/Tokyo";
});

const mocks = vi.hoisted(() => ({
  usePracticesQuery: vi.fn(),
  deletePracticeLogMutateAsync: vi.fn(),
  deletePracticeMutateAsync: vi.fn(),
  countOtherUsersPracticeLogs: vi.fn(),
}));

// 練習の削除前に数える「他のメンバーの記録の件数」だけを差し替える (他のメソッドは本物のまま)
vi.mock("@apps/shared/api/practices", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@apps/shared/api/practices")>();
  class PracticeAPI extends actual.PracticeAPI {
    countOtherUsersPracticeLogs = mocks.countOtherUsersPracticeLogs;
  }
  return { ...actual, PracticeAPI };
});

vi.mock("@/contexts", () => ({
  useAuth: () => ({ user: { id: "user-1" }, supabase: {} }),
}));

vi.mock("@apps/shared/hooks/queries/practices", () => ({
  usePracticesQuery: mocks.usePracticesQuery,
  useCreatePracticeMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUpdatePracticeMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useDeletePracticeMutation: () => ({
    mutateAsync: mocks.deletePracticeMutateAsync,
    isPending: false,
  }),
  useCreatePracticeLogMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUpdatePracticeLogMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useDeletePracticeLogMutation: () => ({
    mutateAsync: mocks.deletePracticeLogMutateAsync,
    isPending: false,
  }),
}));

vi.mock("@/components/forms/PracticeTabModal", () => ({
  __esModule: true,
  default: (props: {
    isOpen: boolean;
    initialTab?: string;
    editingPracticeId?: string | null;
  }) =>
    props.isOpen ? (
      <div data-testid="practice-tab-modal-stub">
        <span data-testid="tab-initial-tab">{props.initialTab}</span>
        <span data-testid="tab-editing-id">{props.editingPracticeId ?? ""}</span>
      </div>
    ) : null,
}));

vi.mock("@/app/[locale]/(authenticated)/practice/_components/PracticeDetailModal", () => ({
  __esModule: true,
  default: (props: {
    isOpen: boolean;
    practiceId: string;
    date: string;
    targetLogId?: string;
    onEditPractice: () => void;
    onOpenPracticeLogTab: () => void;
    onDeletePracticeLog: (logId: string) => void;
    onDeletePractice: () => void;
    onClose: () => void;
  }) =>
    props.isOpen ? (
      <div data-testid="practice-detail-modal-stub">
        <span data-testid="detail-practice-id">{props.practiceId}</span>
        <span data-testid="detail-date">{props.date}</span>
        <span data-testid="detail-target-log-id">{props.targetLogId ?? ""}</span>
        <button onClick={() => props.onEditPractice()}>詳細から編集</button>
        <button onClick={() => props.onOpenPracticeLogTab()}>詳細からログ編集</button>
        <button onClick={() => props.onDeletePracticeLog("log-a")}>ログAを削除</button>
        <button onClick={() => props.onDeletePracticeLog("log-b")}>ログBを削除</button>
        <button onClick={() => props.onDeletePractice()}>練習全体を削除</button>
        <button onClick={() => props.onClose()}>詳細を閉じる</button>
      </div>
    ) : null,
}));

import PracticeClient from "../PracticeClient";

const makePractice = (overrides: Partial<PracticeWithLogs> = {}): PracticeWithLogs =>
  ({
    id: "practice-1",
    user_id: "user-1",
    date: "2026-07-01",
    title: null,
    place: "市民プール",
    note: null,
    team_id: null,
    created_at: "2026-07-01T00:00:00Z",
    updated_at: "2026-07-01T00:00:00Z",
    practice_logs: [
      {
        id: "log-a",
        user_id: "user-1",
        practice_id: "practice-1",
        style: "Fr",
        swim_category: "Swim",
        rep_count: 4,
        set_count: 1,
        distance: 100,
        circle: 90,
        note: null,
        created_at: "2026-07-01T00:00:00Z",
        updated_at: "2026-07-01T00:00:00Z",
        practice_times: [],
        practice_log_tags: [],
      },
      {
        id: "log-b",
        user_id: "user-1",
        practice_id: "practice-1",
        style: "Br",
        swim_category: "Swim",
        rep_count: 2,
        set_count: 1,
        distance: 50,
        circle: 60,
        note: null,
        created_at: "2026-07-01T00:00:00Z",
        updated_at: "2026-07-01T00:00:00Z",
        practice_times: [],
        practice_log_tags: [],
      },
    ],
    ...overrides,
  }) as PracticeWithLogs;

const renderClient = (practices: PracticeWithLogs[], tags: PracticeTag[] = []) => {
  mocks.usePracticesQuery.mockReturnValue({
    data: practices,
    isLoading: false,
    error: null,
    refetch: vi.fn(),
  });

  return render(
    <NextIntlClientProvider locale="ja" messages={messages as unknown as AbstractIntlMessages}>
      <PracticeClient styles={[] as Style[]} tags={tags} />
    </NextIntlClientProvider>,
  );
};

// メニュー (練習ログ) の行。aria-label は「練習名 100m × 4」(練習名が無い練習は「練習」)
const menuButton = (menu: string, title = "練習"): HTMLElement =>
  screen.getByRole("button", { name: `${title} ${menu}` });

const getDayRows = (): HTMLElement[] => screen.queryAllByTestId(/^practice-day-/);

describe("PracticeClient", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.countOtherUsersPracticeLogs.mockResolvedValue(0);
    // ダッシュボードと共有の zustand ストアをテスト間でリセット
    usePracticeStore.getState().closeTabModal();
    usePracticeStore.setState({ availableTags: [] });
  });

  it("[V-WP-01] 1 日 1 行。1 つの練習に 2 件のメニューがあると、1 行の中にメニューごとに押せる行が並ぶ", () => {
    renderClient([makePractice()]);

    const days = getDayRows();
    expect(days).toHaveLength(1);
    expect(days[0]).toHaveAttribute("data-testid", "practice-day-2026-07-01");
    const day = within(days[0]!);
    expect(day.getAllByRole("button")).toHaveLength(2);
    expect(day.getByRole("button", { name: "練習 100m × 4" })).toHaveTextContent("100m × 4");
    expect(day.getByRole("button", { name: "練習 50m × 2" })).toHaveTextContent("50m × 2");
    // 月の見出しの下に出る
    expect(screen.getByRole("heading", { name: "2026年7月" })).toBeInTheDocument();
  });

  it("[V-W-P08] 詳細モーダルを閉じると非表示になり、選択状態がリセットされる", async () => {
    const user = userEvent.setup();
    renderClient([makePractice()]);

    await user.click(menuButton("100m × 4"));
    expect(screen.getByTestId("practice-detail-modal-stub")).toBeInTheDocument();

    await user.click(screen.getByText("詳細を閉じる"));
    expect(screen.queryByTestId("practice-detail-modal-stub")).not.toBeInTheDocument();
  });

  it("[V-W-P01] 行をクリックすると詳細モーダルが開き、正しい practiceId/date が渡る", async () => {
    const user = userEvent.setup();
    renderClient([makePractice()]);

    expect(screen.queryByTestId("practice-detail-modal-stub")).not.toBeInTheDocument();

    await user.click(menuButton("100m × 4"));

    const modal = screen.getByTestId("practice-detail-modal-stub");
    expect(modal).toBeInTheDocument();
    expect(screen.getByTestId("detail-practice-id")).toHaveTextContent("practice-1");
    expect(screen.getByTestId("detail-date")).toHaveTextContent("2026-07-01");
  });

  it("[V-W-P07] 一覧行にシェアボタンが存在しない", () => {
    renderClient([makePractice()]);

    expect(screen.queryByText("シェア")).not.toBeInTheDocument();
  });

  it("[V-W-P09] 一覧行に旧来のインライン編集・削除ボタンが存在しない", () => {
    renderClient([makePractice()]);

    expect(screen.queryByRole("button", { name: /^編集$/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^削除$/ })).not.toBeInTheDocument();
  });

  it("[V-W-P06] 残りログが1件以上ある場合、ログ削除しても親 practice は削除されない", async () => {
    const user = userEvent.setup();
    mocks.deletePracticeLogMutateAsync.mockResolvedValue(undefined);
    renderClient([makePractice()]);

    await user.click(menuButton("100m × 4"));
    await user.click(screen.getByText("ログAを削除"));

    await waitFor(() => {
      expect(mocks.deletePracticeLogMutateAsync).toHaveBeenCalledWith("log-a");
    });
    // log-b が残っているのでカスケード削除は発火しない
    expect(mocks.deletePracticeMutateAsync).not.toHaveBeenCalled();
  });

  it("[V-W-P05] 最後の練習ログを削除しても親 practice は削除されず、メニュー0件の練習が残る", async () => {
    const user = userEvent.setup();
    mocks.deletePracticeLogMutateAsync.mockResolvedValue(undefined);
    mocks.deletePracticeMutateAsync.mockResolvedValue(undefined);

    const singleLogPractice = makePractice({
      practice_logs: [
        {
          id: "log-a",
          user_id: "user-1",
          practice_id: "practice-1",
          style: "Fr",
          swim_category: "Swim",
          rep_count: 4,
          set_count: 1,
          distance: 100,
          circle: 90,
          note: null,
          created_at: "2026-07-01T00:00:00Z",
          updated_at: "2026-07-01T00:00:00Z",
          practice_times: [],
          practice_log_tags: [],
        },
      ],
    });

    renderClient([singleLogPractice]);

    await user.click(menuButton("100m × 4"));
    await user.click(screen.getByText("ログAを削除"));

    await waitFor(() => {
      expect(mocks.deletePracticeLogMutateAsync).toHaveBeenCalledWith("log-a");
    });
    expect(mocks.deletePracticeMutateAsync).not.toHaveBeenCalled();
  });

  it("[#77] メニューを押すと、そのメニューのログIDが targetLogId として詳細モーダルに渡る", async () => {
    const user = userEvent.setup();
    renderClient([makePractice()]);

    await user.click(menuButton("50m × 2"));

    expect(screen.getByTestId("detail-practice-id")).toHaveTextContent("practice-1");
    expect(screen.getByTestId("detail-target-log-id")).toHaveTextContent("log-b");
  });

  it("[#77] 押したログを削除すると、表示するものが無くなるので詳細モーダルが閉じる", async () => {
    const user = userEvent.setup();
    mocks.deletePracticeLogMutateAsync.mockResolvedValue(undefined);
    renderClient([makePractice()]);

    await user.click(menuButton("100m × 4"));
    await user.click(screen.getByText("ログAを削除"));

    await waitFor(() => {
      expect(screen.queryByTestId("practice-detail-modal-stub")).not.toBeInTheDocument();
    });
    expect(mocks.deletePracticeMutateAsync).not.toHaveBeenCalled();
  });

  it("[V-W-P02] 詳細モーダルの編集導線から PracticeTabModal の practice タブが開く", async () => {
    const user = userEvent.setup();
    renderClient([makePractice()]);

    await user.click(menuButton("100m × 4"));
    await user.click(screen.getByText("詳細から編集"));

    const tabModal = screen.getByTestId("practice-tab-modal-stub");
    expect(tabModal).toBeInTheDocument();
    expect(screen.getByTestId("tab-initial-tab")).toHaveTextContent("practice");
    expect(screen.getByTestId("tab-editing-id")).toHaveTextContent("practice-1");
  });

  it("[V-W-P03] 詳細モーダルのログ編集導線から PracticeTabModal の practiceLog タブが開く", async () => {
    const user = userEvent.setup();
    renderClient([makePractice()]);

    await user.click(menuButton("100m × 4"));
    await user.click(screen.getByText("詳細からログ編集"));

    expect(screen.getByTestId("tab-initial-tab")).toHaveTextContent("practiceLog");
  });

  it("練習記録が0件のとき空状態が表示される", () => {
    renderClient([]);
    expect(screen.getByText("練習記録がありません")).toBeInTheDocument();
  });

  describe("不正な練習日付でもクラッシュせず「-」表示になる", () => {
    it("practice.date が不正な文字列でもクラッシュせず、日付欄が「-」表示になる", async () => {
      const invalidDatePractice = makePractice({ date: "invalid-date-string" });

      expect(() => renderClient([invalidDatePractice])).not.toThrow();

      expect(screen.getByRole("button", { name: "練習 100m × 4" })).toBeInTheDocument();
      expect(getDayRows()[0]!.textContent).toContain("-");
    });
  });

  describe("store リーク回帰 (usePracticeStore は3画面共有の singleton)", () => {
    it("他画面が TabModal を開いたまま残した状態でマウントしても、mount 時に closeAll され TabModal は開かない", () => {
      usePracticeStore.setState({
        isOpen: true,
        activeTab: "practiceLog",
        editingPracticeId: "leaked-from-other-page",
        selectedDate: new Date("2026-01-01"),
      });
      expect(usePracticeStore.getState().isOpen).toBe(true);

      renderClient([makePractice()]);

      expect(screen.queryByTestId("practice-tab-modal-stub")).not.toBeInTheDocument();
      expect(usePracticeStore.getState().isOpen).toBe(false);
      expect(usePracticeStore.getState().activeTab).toBe("practice");
      expect(usePracticeStore.getState().editingPracticeId).toBeNull();
    });

    it("この画面で TabModal を開いたままアンマウントすると、離脱時に closeAll され状態がリークしない", async () => {
      const user = userEvent.setup();
      const { unmount } = renderClient([makePractice()]);

      await user.click(menuButton("100m × 4"));
      await user.click(screen.getByText("詳細から編集"));
      expect(screen.getByTestId("practice-tab-modal-stub")).toBeInTheDocument();
      expect(usePracticeStore.getState().isOpen).toBe(true);

      unmount();

      expect(usePracticeStore.getState().isOpen).toBe(false);
      expect(usePracticeStore.getState().editingPracticeId).toBeNull();
    });
  });

  // ---------------------------------------------------------------------------
  // 新しい一覧 (mobile の練習タブに揃えた形) の見え方
  // ---------------------------------------------------------------------------
  const makeTag = (id: string, name: string): PracticeTag => ({
    id,
    user_id: "user-1",
    name,
    color: "#2563EB",
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
  });
  const tagA = makeTag("tag-a", "タグA");
  const tagB = makeTag("tag-b", "タグB");
  const tagUnused = makeTag("tag-unused", "未使用タグ");

  /** 練習 practiceId のメニュー 1 件 (既定は 100m × 4 の自由形) */
  const makeLog = (
    id: string,
    practiceId: string,
    overrides: {
      style?: string;
      distance?: number;
      rep_count?: number;
      set_count?: number;
      circle?: number | null;
      swim_category?: string;
      times?: number[];
      tags?: PracticeTag[];
    } = {},
  ): NonNullable<PracticeWithLogs["practice_logs"]>[number] =>
    ({
      id,
      user_id: "user-1",
      practice_id: practiceId,
      style: overrides.style ?? "Fr",
      swim_category: overrides.swim_category ?? "Swim",
      rep_count: overrides.rep_count ?? 4,
      set_count: overrides.set_count ?? 1,
      distance: overrides.distance ?? 100,
      circle: overrides.circle === undefined ? 90 : overrides.circle,
      note: null,
      created_at: "2026-07-01T00:00:00Z",
      updated_at: "2026-07-01T00:00:00Z",
      practice_times: (overrides.times ?? []).map((time, i) => ({
        id: `${id}-time-${i}`,
        user_id: "user-1",
        practice_log_id: id,
        set_number: 1,
        rep_number: i + 1,
        time,
        created_at: "2026-07-01T00:00:00Z",
      })),
      practice_log_tags: (overrides.tags ?? []).map((tag) => ({
        practice_tag_id: tag.id,
        practice_tags: tag,
      })),
    }) as NonNullable<PracticeWithLogs["practice_logs"]>[number];

  /** 日付 date に練習を 1 つ。メニューは logs (既定は 100m × 4 を 1 件) */
  const makeDay = (
    id: string,
    date: string,
    options: {
      title?: string | null;
      place?: string | null;
      createdAt?: string;
      logs?: PracticeWithLogs["practice_logs"];
    } = {},
  ): PracticeWithLogs =>
    makePractice({
      id,
      date,
      title: options.title === undefined ? null : options.title,
      place: options.place === undefined ? null : options.place,
      created_at: options.createdAt ?? `${date}T00:00:00Z`,
      practice_logs: options.logs ?? [makeLog(`${id}-log`, id)],
    });

  describe("日ごとの行", () => {
    it("月の見出しの下に 1 日 1 行で、新しい日・新しい月が先に並ぶ", () => {
      renderClient([
        makeDay("p-old", "2026-06-10"),
        makeDay("p-new", "2026-07-20"),
        makeDay("p-mid", "2026-07-05"),
      ]);

      expect(screen.getByRole("heading", { name: "2026年7月" })).toBeInTheDocument();
      expect(screen.getByRole("heading", { name: "2026年6月" })).toBeInTheDocument();
      expect(getDayRows().map((row) => row.getAttribute("data-testid"))).toEqual([
        "practice-day-2026-07-20",
        "practice-day-2026-07-05",
        "practice-day-2026-06-10",
      ]);
    });

    it("日付の列に日の数字と曜日が出る (2026-07-05 は日曜)", () => {
      renderClient([makeDay("p-1", "2026-07-05")]);

      const row = screen.getByTestId("practice-day-2026-07-05");
      expect(row).toHaveTextContent("5");
      expect(row).toHaveTextContent("日");
    });

    it("同じ日の 2 練習は 1 行にまとまり、練習名・場所とメニューが練習ごとに並ぶ", async () => {
      const user = userEvent.setup();
      renderClient([
        makeDay("p-evening", "2026-07-01", {
          title: "夕練",
          place: "辰巳",
          createdAt: "2026-07-01T09:00:00Z",
          logs: [makeLog("log-e", "p-evening", { distance: 50, rep_count: 2 })],
        }),
        makeDay("p-morning", "2026-07-01", {
          title: "朝練",
          place: "市民プール",
          createdAt: "2026-07-01T00:00:00Z",
          logs: [makeLog("log-m", "p-morning", { distance: 100, rep_count: 6 })],
        }),
      ]);

      const days = getDayRows();
      expect(days).toHaveLength(1);
      const buttons = within(days[0]!).getAllByRole("button");
      // 登録順 (朝練 → 夕練)
      expect(buttons.map((button) => button.getAttribute("aria-label"))).toEqual([
        "朝練 100m × 6",
        "夕練 50m × 2",
      ]);
      expect(buttons[0]).toHaveTextContent("朝練");
      expect(buttons[0]).toHaveTextContent("市民プール");
      expect(buttons[1]).toHaveTextContent("夕練 · 辰巳");

      await user.click(menuButton("50m × 2", "夕練"));
      expect(screen.getByTestId("detail-practice-id")).toHaveTextContent("p-evening");
      expect(screen.getByTestId("detail-target-log-id")).toHaveTextContent("log-e");
    });

    it("メニューの行にセット・サークル・種目が出る (セットが 1 なら × 1 は省く)", () => {
      renderClient([
        makeDay("p-1", "2026-07-01", {
          logs: [
            makeLog("log-1", "p-1", { distance: 100, rep_count: 6, set_count: 3, circle: 90 }),
            makeLog("log-2", "p-1", { distance: 50, rep_count: 4, circle: null, style: "Br" }),
          ],
        }),
      ]);

      expect(menuButton("100m × 6 × 3")).toHaveTextContent(`100m × 6 × 3 @1'30" 自由形`);
      expect(menuButton("50m × 4")).toHaveTextContent("50m × 4 平泳ぎ");
    });

    it("メニューに平均タイムとタグが出る (タイムが無いメニューには平均を出さない)", () => {
      renderClient([
        makeDay("p-1", "2026-07-01", {
          logs: [
            makeLog("log-1", "p-1", { times: [30.0, 31.0], tags: [tagA] }),
            makeLog("log-2", "p-1", { distance: 50, rep_count: 2 }),
          ],
        }),
      ]);

      const withTimes = menuButton("100m × 4");
      expect(within(withTimes).getByTestId("practice-log-average")).toHaveTextContent("平均");
      expect(within(withTimes).getByTestId("practice-log-average")).toHaveTextContent("30.50");
      expect(withTimes).toHaveTextContent("タグA");
      expect(within(menuButton("50m × 2")).queryByTestId("practice-log-average")).toBeNull();
    });

    it("メニューが 0 件の練習は練習名で押せて、詳細はログを指定せずに開く", async () => {
      const user = userEvent.setup();
      renderClient([makeDay("p-empty", "2026-07-01", { title: "朝練", logs: [] })]);

      expect(within(getDayRows()[0]!).getAllByRole("button")).toHaveLength(1);
      await user.click(screen.getByRole("button", { name: "朝練" }));

      expect(screen.getByTestId("detail-practice-id")).toHaveTextContent("p-empty");
      expect(screen.getByTestId("detail-target-log-id")).toHaveTextContent("");
    });

    it("行はキーボード (Enter / Space) でも押せる", async () => {
      const user = userEvent.setup();
      renderClient([makePractice()]);

      const row = menuButton("50m × 2");
      expect(row).toHaveAttribute("tabindex", "0");
      row.focus();
      await user.keyboard("{Enter}");
      expect(screen.getByTestId("detail-target-log-id")).toHaveTextContent("log-b");

      await user.click(screen.getByText("詳細を閉じる"));
      menuButton("100m × 4").focus();
      await user.keyboard(" ");
      expect(screen.getByTestId("detail-target-log-id")).toHaveTextContent("log-a");
    });
  });

  // ---------------------------------------------------------------------------
  // タグを選んでいないときの「もっと見る」: 日数で 20 ずつ
  // ---------------------------------------------------------------------------
  describe("もっと見る (日数で 20 ずつ)", () => {
    const makeDays = (count: number) =>
      Array.from({ length: count }, (_, i) =>
        makeDay(`practice-${i}`, `2026-01-${String(i + 1).padStart(2, "0")}`),
      );

    it("20 日を超えると「もっと見る」(あと n 件) が出て、押すと次の 20 日ぶん増える", async () => {
      const user = userEvent.setup();
      renderClient(makeDays(25));

      expect(getDayRows()).toHaveLength(20);
      expect(screen.getByRole("button", { name: "もっと見る" })).toBeInTheDocument();
      expect(screen.getByText("あと5件")).toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: "もっと見る" }));
      expect(getDayRows()).toHaveLength(25);
      expect(screen.queryByRole("button", { name: "もっと見る" })).not.toBeInTheDocument();
    });

    it.each([
      [19, false],
      [20, false],
      [21, true],
    ])("練習のある日が%i日のとき、もっと見るボタンの表示は%sになる", (count, shouldShowButton) => {
      renderClient(makeDays(count));

      expect(getDayRows()).toHaveLength(Math.min(count, 20));
      expect(screen.queryByRole("button", { name: "もっと見る" }) !== null).toBe(shouldShowButton);
    });

    it("練習の数ではなく日数で数える (1 日に 2 練習ある 20 日は、40 練習でも「もっと見る」を出さない)", () => {
      const practices = makeDays(20).flatMap((practice) => [
        practice,
        makeDay(`${practice.id}-evening`, practice.date, {
          title: "夕練",
          createdAt: `${practice.date}T09:00:00Z`,
        }),
      ]);
      renderClient(practices);

      expect(getDayRows()).toHaveLength(20);
      expect(screen.queryByRole("button", { name: "もっと見る" })).not.toBeInTheDocument();
    });
  });

  // ---------------------------------------------------------------------------
  // 上のタグのボタン: 押すとタグが付いたメニューを種目ごとのカードに分ける
  // ---------------------------------------------------------------------------
  describe("タグのボタン", () => {
    /** 自由形のタグA付きメニューが 7 日分、平泳ぎのタグA付き 1 件、タグB付き 1 件、タグ無し 1 件 */
    const makeTaggedPractices = (): PracticeWithLogs[] => [
      ...Array.from({ length: 7 }, (_, i) =>
        makeDay(`p-fr-${i}`, `2026-07-${String(i + 1).padStart(2, "0")}`, {
          title: `自由形練${i + 1}`,
          logs: [makeLog(`log-fr-${i}`, `p-fr-${i}`, { tags: [tagA] })],
        }),
      ),
      makeDay("p-br", "2026-07-10", {
        title: "平泳ぎ練",
        logs: [makeLog("log-br", "p-br", { style: "Br", distance: 50, rep_count: 8, tags: [tagA] })],
      }),
      makeDay("p-b", "2026-07-11", {
        title: "B練",
        logs: [makeLog("log-b-only", "p-b", { distance: 200, rep_count: 2, tags: [tagB] })],
      }),
      makeDay("p-plain", "2026-07-12", {
        title: "タグ無し練",
        logs: [makeLog("log-plain", "p-plain", { distance: 25, rep_count: 10 })],
      }),
    ];

    const tagChip = (name: string) => screen.getByRole("button", { name });

    it("使われたタグだけが、使われた回数が多い順にボタンになる", () => {
      renderClient(makeTaggedPractices(), [tagB, tagUnused, tagA]);

      const chips = within(screen.getByTestId("practice-tag-chips")).getAllByRole("button");
      expect(chips.map((chip) => chip.textContent)).toEqual(["タグA", "タグB"]);
      expect(chips.every((chip) => chip.getAttribute("aria-pressed") === "false")).toBe(true);
      expect(screen.queryByRole("button", { name: "未使用タグ" })).not.toBeInTheDocument();
    });

    it("タグが 1 つも使われていなければ、タグのボタンは出ない", () => {
      renderClient([makePractice()], [tagA]);

      expect(screen.queryByTestId("practice-tag-chips")).not.toBeInTheDocument();
    });

    it("タグを押すと、そのタグのメニューが種目ごとのカードに分かれ、月の見出しと日ごとの行は消える", async () => {
      const user = userEvent.setup();
      renderClient(makeTaggedPractices(), [tagA, tagB]);

      await user.click(tagChip("タグA"));

      expect(tagChip("タグA")).toHaveAttribute("aria-pressed", "true");
      expect(tagChip("タグB")).toHaveAttribute("aria-pressed", "false");
      expect(getDayRows()).toHaveLength(0);
      expect(screen.queryByRole("heading", { name: "2026年7月" })).not.toBeInTheDocument();

      // メニューの数が多いカードが先 (自由形 7 件 → 平泳ぎ 1 件)
      const headings = screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent);
      expect(headings).toEqual(["自由形 Swim", "平泳ぎ Swim"]);
      const frCard = screen.getByTestId("practice-tag-group-Fr-Swim");
      const brCard = screen.getByTestId("practice-tag-group-Br-Swim");
      expect(within(brCard).getAllByRole("button")).toHaveLength(1);
      expect(within(brCard).getByRole("button", { name: "平泳ぎ練 50m × 8" })).toBeInTheDocument();
      // タグ B のメニュー・タグ無しのメニューは出ない
      expect(screen.queryByText("B練")).not.toBeInTheDocument();
      expect(screen.queryByText("タグ無し練")).not.toBeInTheDocument();
      // 行は日付 (月/日) とメニューと練習名で、新しい日が先
      const frRows = within(frCard).getAllByRole("button", { name: /^自由形練\d 100m × 4$/ });
      expect(frRows[0]).toHaveAccessibleName("自由形練7 100m × 4");
      expect(frRows[0]).toHaveTextContent("7/7");
    });

    it("各カードは最初 5 件で「もっと見る (あと n 件)」を出し、押すとそのカードの残りを全部出す", async () => {
      const user = userEvent.setup();
      renderClient(makeTaggedPractices(), [tagA, tagB]);

      await user.click(tagChip("タグA"));

      const frCard = screen.getByTestId("practice-tag-group-Fr-Swim");
      expect(within(frCard).getAllByRole("button", { name: /^自由形練\d 100m × 4$/ })).toHaveLength(5);
      const more = within(frCard).getByRole("button", { name: "もっと見る (あと2件)" });
      // 1 件だけのカードには「もっと見る」が出ない
      expect(
        within(screen.getByTestId("practice-tag-group-Br-Swim")).queryByRole("button", {
          name: /もっと見る/,
        }),
      ).not.toBeInTheDocument();

      await user.click(more);

      expect(within(frCard).getAllByRole("button", { name: /^自由形練\d 100m × 4$/ })).toHaveLength(7);
      expect(within(frCard).queryByRole("button", { name: /もっと見る/ })).not.toBeInTheDocument();
    });

    it("タグを選んでいる間は、日数の「もっと見る」(20 ずつ) は出ない", async () => {
      const user = userEvent.setup();
      const practices = Array.from({ length: 25 }, (_, i) =>
        makeDay(`p-${i}`, `2026-01-${String(i + 1).padStart(2, "0")}`, {
          logs: [makeLog(`log-${i}`, `p-${i}`, { tags: [tagA] })],
        }),
      );
      renderClient(practices, [tagA]);

      expect(screen.getByRole("button", { name: "もっと見る" })).toBeInTheDocument();
      await user.click(tagChip("タグA"));

      // 25 件のカードは 5 件 + 「もっと見る (あと20件)」だけ。日数の「もっと見る」は無い
      expect(screen.queryByRole("button", { name: "もっと見る" })).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "もっと見る (あと20件)" })).toBeInTheDocument();
    });

    it("選んでいるタグをもう一度押すと解除して、日ごとの一覧に戻る", async () => {
      const user = userEvent.setup();
      renderClient(makeTaggedPractices(), [tagA, tagB]);

      await user.click(tagChip("タグA"));
      expect(getDayRows()).toHaveLength(0);

      await user.click(tagChip("タグA"));

      expect(tagChip("タグA")).toHaveAttribute("aria-pressed", "false");
      expect(screen.queryByTestId("practice-tag-group-Fr-Swim")).not.toBeInTheDocument();
      expect(getDayRows()).toHaveLength(10);
      expect(screen.getByText("タグ無し練")).toBeInTheDocument();
    });

    it("別のタグを押すとそのタグに切り替わり、前のタグで開いた「もっと見る」は閉じた状態に戻る", async () => {
      const user = userEvent.setup();
      renderClient(makeTaggedPractices(), [tagA, tagB]);

      await user.click(tagChip("タグA"));
      await user.click(screen.getByRole("button", { name: "もっと見る (あと2件)" }));
      expect(screen.queryByRole("button", { name: /もっと見る/ })).not.toBeInTheDocument();

      await user.click(tagChip("タグB"));
      expect(tagChip("タグB")).toHaveAttribute("aria-pressed", "true");
      expect(tagChip("タグA")).toHaveAttribute("aria-pressed", "false");
      expect(screen.getByRole("button", { name: "B練 200m × 2" })).toBeInTheDocument();
      expect(screen.queryByText("自由形練1")).not.toBeInTheDocument();

      await user.click(tagChip("タグA"));
      expect(screen.getByRole("button", { name: "もっと見る (あと2件)" })).toBeInTheDocument();
    });

    it("タグを選んだ一覧の行を押すと、そのメニュー 1 件の詳細が開く", async () => {
      const user = userEvent.setup();
      renderClient(makeTaggedPractices(), [tagA, tagB]);

      await user.click(tagChip("タグB"));
      await user.click(screen.getByRole("button", { name: "B練 200m × 2" }));

      expect(screen.getByTestId("detail-practice-id")).toHaveTextContent("p-b");
      expect(screen.getByTestId("detail-target-log-id")).toHaveTextContent("log-b-only");
    });
  });

  // ---------------------------------------------------------------------------
  // 情報露出防止の対テスト (QA追加): PracticeClient.tsx の削除系ハンドラ
  // (handleDeletePractice / handleDeletePracticeLog) は
  // `alert(t("client.saveError", { message: toUserFacingMessage(error, t("client.deleteFailed")) }))`
  // で失敗を通知する。これまで文言(生エラーが露出しないこと)は未検証だったため追加する。
  // alert() はブラウザネイティブダイアログのため window.alert をスパイして検証する。
  // ---------------------------------------------------------------------------
  describe("[QA追加] 削除失敗時のエラー表示 — 情報露出防止の対テスト", () => {
    it(
      "[V-ERR-01] 練習全体の削除が生の Error (RLSポリシー詳細等) で失敗した場合、" +
        "alert には汎用フォールバック文言が使われ、生のエラー文字列は含まれない",
      async () => {
        const user = userEvent.setup();
        const alertSpy = vi.spyOn(window, "alert").mockImplementation(() => {});
        mocks.deletePracticeMutateAsync.mockRejectedValueOnce(
          new Error('relation "practices" violates row-level security policy'),
        );
        renderClient([makePractice()]);

        await user.click(menuButton("100m × 4"));
        await user.click(screen.getByText("練習全体を削除"));

        await waitFor(() => {
          expect(alertSpy).toHaveBeenCalledTimes(1);
        });
        const message = alertSpy.mock.calls[0]![0] as string;
        expect(message).toBe("エラー: 削除に失敗しました");
        expect(message).not.toContain("row-level security policy");
      },
    );

    it(
      "[V-ERR-02] 練習全体の削除が UserFacingError (i18n 済みメッセージ) で失敗した場合、" +
        "alert にはそのメッセージがそのまま使われる (対照実験)",
      async () => {
        const user = userEvent.setup();
        const alertSpy = vi.spyOn(window, "alert").mockImplementation(() => {});
        mocks.deletePracticeMutateAsync.mockRejectedValueOnce(
          new UserFacingError("テスト用の翻訳済みメッセージ"),
        );
        renderClient([makePractice()]);

        await user.click(menuButton("100m × 4"));
        await user.click(screen.getByText("練習全体を削除"));

        await waitFor(() => {
          expect(alertSpy).toHaveBeenCalledTimes(1);
        });
        expect(alertSpy.mock.calls[0]![0]).toBe("エラー: テスト用の翻訳済みメッセージ");
      },
    );
  });

  // ---------------------------------------------------------------------------
  // チーム削除で個人練習になった元チーム練習には、他のメンバーの記録が残っていることがある。
  // 練習を消すとそれらも一緒に消える (FK の CASCADE) ので、そのときだけもう一度確かめる
  // ---------------------------------------------------------------------------
  describe("他のメンバーの記録が残っている練習の削除", () => {
    it("他のメンバーの記録があると件数つきで確認を出し、キャンセルすれば練習を消さない", async () => {
      const user = userEvent.setup();
      mocks.countOtherUsersPracticeLogs.mockResolvedValue(2);
      const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(false);
      renderClient([makePractice()]);

      await user.click(menuButton("100m × 4"));
      await user.click(screen.getByText("練習全体を削除"));

      await waitFor(() => {
        expect(confirmSpy).toHaveBeenCalledTimes(1);
      });
      expect(confirmSpy.mock.calls[0]![0]).toBe(
        "この練習には、他のメンバーの記録が2件残っています。練習を削除すると、それらの記録も一緒に削除されます。削除しますか？",
      );
      expect(mocks.deletePracticeMutateAsync).not.toHaveBeenCalled();
      confirmSpy.mockRestore();
    });

    it("確認で削除を選べば練習を消す", async () => {
      const user = userEvent.setup();
      mocks.countOtherUsersPracticeLogs.mockResolvedValue(2);
      mocks.deletePracticeMutateAsync.mockResolvedValueOnce(undefined);
      const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
      renderClient([makePractice()]);

      await user.click(menuButton("100m × 4"));
      await user.click(screen.getByText("練習全体を削除"));

      await waitFor(() => {
        expect(mocks.deletePracticeMutateAsync).toHaveBeenCalledTimes(1);
      });
      confirmSpy.mockRestore();
    });

    it("他のメンバーの記録が無ければ追加の確認は出さない (件数を取れなかったときも同じ)", async () => {
      const user = userEvent.setup();
      mocks.countOtherUsersPracticeLogs.mockRejectedValue(new Error("network"));
      mocks.deletePracticeMutateAsync.mockResolvedValueOnce(undefined);
      const confirmSpy = vi.spyOn(window, "confirm");
      renderClient([makePractice()]);

      await user.click(menuButton("100m × 4"));
      await user.click(screen.getByText("練習全体を削除"));

      await waitFor(() => {
        expect(mocks.deletePracticeMutateAsync).toHaveBeenCalledTimes(1);
      });
      expect(confirmSpy).not.toHaveBeenCalled();
      confirmSpy.mockRestore();
    });
  });
});
