/**
 * RecordsScreen — 大会タブの一覧の形 (2026-12-03 ユーザーと決めた形)
 *
 *   - 上の種目のボタン: 全期間で泳いだ回数が多い種目 (4つまで)、右端に「その他」。
 *     「すべて」のボタンは無く、選んでいるボタンをもう一度押すと解除する
 *   - 「その他」のシートから選んだ種目は、選んでいる間だけ先頭に出る
 *   - 種目を選ぶと、水路の切り替え (全て / 短水路 / 長水路、最初は全て) が出て、その種目の記録を
 *     新しい順に並べる (リレーの引き継ぎはタイムの末尾に R)。全てでは長水路・短水路の自己ベストを
 *     別々のカードで、水路を絞るとその水路の自己ベストだけを上に出す (1 年前との比較は出さない)
 */

import { QueryClient, QueryClientProvider, onlineManager } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import React from "react";
import { afterEach, describe, expect, it, vi, beforeEach } from "vitest";
import type { RecordWithDetails, Style } from "@swim-hub/shared/types";

vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({
    navigate: vi.fn(),
    goBack: vi.fn(),
    setOptions: vi.fn(),
  }),
  useFocusEffect: (callback: () => void) => {
    React.useEffect(() => {
      callback();
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
  },
}));

vi.mock("@shopify/flash-list", () => ({
  FlashList: ({
    data,
    renderItem,
    keyExtractor,
    ListHeaderComponent,
    ListEmptyComponent,
    refreshControl,
    ...props
  }: {
    data?: unknown[];
    renderItem?: (info: { item: unknown; index: number }) => React.ReactNode;
    keyExtractor?: (item: unknown, index: number) => string | number;
    ListHeaderComponent?: React.ReactNode;
    ListEmptyComponent?: React.ReactNode;
    refreshControl?: React.ReactNode;
  } & Record<string, unknown>) =>
    React.createElement(
      "div",
      props,
      refreshControl ?? null,
      ListHeaderComponent ?? null,
      data && data.length > 0
        ? data.map((item, index) =>
            React.createElement(
              "div",
              { key: keyExtractor ? keyExtractor(item, index) : index },
              renderItem ? renderItem({ item, index }) : null,
            ),
          )
        : (ListEmptyComponent ?? null),
    ),
}));

vi.mock("@/hooks/useDayDetailHandlers", () => ({
  useDayDetailHandlers: () => ({
    isDeleting: false,
    setIsDeleting: vi.fn(),
    handleEntryPress: vi.fn(),
    handleAddPractice: vi.fn(),
    handleAddRecord: vi.fn(),
    handleEditPractice: vi.fn(),
    handleDeletePractice: vi.fn(),
    handleAddPracticeLog: vi.fn(),
    handleEditPracticeLog: vi.fn(),
    handleDeletePracticeLog: vi.fn(),
    handleEditRecord: vi.fn(),
    handleDeleteRecord: vi.fn(),
    handleEditEntry: vi.fn(),
    handleDeleteEntry: vi.fn(),
    handleAddEntry: vi.fn(),
    handleEditCompetition: vi.fn(),
    handleDeleteCompetition: vi.fn(),
  }),
}));

// DayDetailModal を props キャプチャ用スタブに差し替える (このテストの唯一の関心事)
const capturedModalProps = vi.hoisted(() => ({
  current: null as null | Record<string, unknown>,
}));
vi.mock("@/components/calendar", () => ({
  DayDetailModal: (props: Record<string, unknown>) => {
    if (props.visible) {
      capturedModalProps.current = props;
    }
    return null;
  },
  CalendarView: () => null,
}));

// ベスト差のバッジは記録の候補を取りに行く (BestTimeBadge のテストで見る)。ここでは置き場所だけ
vi.mock("@/components/records/BestTimeBadge", () => ({ default: () => null }));
// 大会に紐づかない記録の詳細はこのテストの関心事ではない (ネイティブの部品を読み込むため差し替える)
vi.mock("@/components/records", () => ({
  StandaloneRecordDetailModal: () => null,
}));

const apiMocks = vi.hoisted(() => ({
  getRecords: vi.fn(),
  getCompetitions: vi.fn(),
  getListBestCandidates: vi.fn(),
  subscribeToRecords: vi.fn(),
  subscribeToCompetitions: vi.fn(),
  getCalendarEntries: vi.fn(),
}));

vi.mock("@apps/shared/api/records", () => ({
  RecordAPI: class {
    getRecords = apiMocks.getRecords;
    getCompetitions = apiMocks.getCompetitions;
    getListBestCandidates = apiMocks.getListBestCandidates;
    subscribeToRecords = apiMocks.subscribeToRecords;
    subscribeToCompetitions = apiMocks.subscribeToCompetitions;
  },
}));

vi.mock("@apps/shared/api/dashboard", () => ({
  DashboardAPI: class {
    getCalendarEntries = apiMocks.getCalendarEntries;
  },
}));

const USER_ID = "user-1";

// entries/records の直接クエリ (エントリー済みセクション用) は supabase.from(...) 経由で
// 呼ばれるため、テーブル名ごとに固定データを返すディスパッチ式スタブにする。
// "entries" は ENTRY_ONLY_ROW 1件、"records" は空 (= その大会にまだ記録が無い =
// エントリー済みセクションに載る条件を満たす) を返す。
const ENTRY_ONLY_ROW = {
  id: "entry-1",
  style_id: 2,
  entry_time: null,
  competition_id: "comp-9",
  style: { id: 2, name_jp: "200m自由形" },
  competition: {
    id: "comp-9",
    title: "D大会",
    date: "2026-07-20",
    place: "大阪",
    pool_type: 0,
    team_id: null,
    team: null,
  },
};

function makeChain(data: unknown[]): Record<string, unknown> {
  const chain: Record<string, unknown> = {
    select: () => chain,
    eq: () => chain,
    then: (resolve: (v: { data: unknown[]; error: null }) => unknown) =>
      Promise.resolve({ data, error: null }).then(resolve),
  };
  return chain;
}

const entriesChain = makeChain([ENTRY_ONLY_ROW]);
const recordsRawChain = makeChain([]);

vi.mock("@/contexts/AuthProvider", () => ({
  useAuth: () => ({
    supabase: {
      from: (table: string) => (table === "entries" ? entriesChain : recordsRawChain),
      auth: {
        getUser: () => Promise.resolve({ data: { user: { id: USER_ID } } }),
      },
      removeChannel: () => {},
    },
    user: { id: USER_ID },
  }),
}));

import { RecordsScreen } from "../RecordsScreen";

const style = (id: number, code: Style["style"], distance: number, name_jp: string): Style => ({
  id,
  name_jp,
  name: `${distance}${code}`,
  style: code,
  distance,
});
const FR50 = style(1, "Fr", 50, "50m自由形");
const FR100 = style(2, "Fr", 100, "100m自由形");
const BR50 = style(3, "Br", 50, "50m平泳ぎ");
const FLY50 = style(4, "Fly", 50, "50mバタフライ");
const FR200 = style(9, "Fr", 200, "200m自由形");
const BA100 = style(5, "Ba", 100, "100m背泳ぎ");
const IM100 = style(6, "IM", 100, "100m個人メドレー");

let seq = 0;
const record = (
  s: Style,
  time: number,
  date: string,
  title: string,
  poolType = 1,
  isRelaying = false,
): RecordWithDetails => {
  seq += 1;
  return {
    id: `rec-${seq}`,
    user_id: USER_ID,
    competition_id: `comp-${title}`,
    team_id: null,
    style_id: s.id,
    time,
    note: null,
    is_relaying: isRelaying,
    reaction_time: null,
    pool_type: poolType,
    // 同じ大会の中では後に登録したものほど新しい (一覧の並びを決めるため秒をずらす)
    created_at: `${date}T03:00:${String(seq).padStart(2, "0")}.000Z`,
    updated_at: `${date}T03:00:00.000Z`,
    competition: {
      id: `comp-${title}`,
      user_id: USER_ID,
      team_id: null,
      title,
      date,
      end_date: null,
      place: "辰巳",
      pool_type: poolType,
      note: null,
      created_at: "",
      updated_at: "",
    },
    style: s,
    split_times: [],
  } as RecordWithDetails;
};

const RECORDS: RecordWithDetails[] = [
  record(FR50, 25.73, "2026-11-18", "秋季記録会"),
  record(FR100, 56.88, "2026-11-18", "秋季記録会"),
  record(FR50, 25.31, "2026-07-20", "都民大会"),
  record(FR50, 25.93, "2025-11-16", "昨年秋"),
  record(FR50, 25.1, "2026-10-02", "短水路大会", 0),
  record(FR100, 57.5, "2026-07-20", "都民大会"),
  record(BR50, 33.1, "2026-11-10", "確認用"),
  record(FLY50, 29.0, "2026-11-10", "確認用"),
  record(BA100, 70.0, "2026-11-10", "確認用"),
  record(IM100, 66.3, "2026-11-10", "確認用"),
  // 都民大会のリレーの引き継ぎ (種目の回数には数えない)
  record(FR50, 24.95, "2026-07-20", "都民大会", 1, true),
  // 100m 自由形は短水路ではリレーの引き継ぎしか泳いでいない
  record(FR100, 55.9, "2026-10-02", "短水路大会", 0, true),
  // 200m 自由形はリレーの引き継ぎでしか泳いでいない
  record(FR200, 118.4, "2026-07-20", "都民大会", 1, true),
];

function renderScreen() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <RecordsScreen />
    </QueryClientProvider>,
  );
}

const chipLabels = () =>
  Array.from(document.querySelectorAll<HTMLElement>('[testid^="record-event-chip-"]')).map(
    (el) => el.textContent,
  );
const eventRowLabels = () =>
  Array.from(document.querySelectorAll<HTMLElement>("button[accessibilitylabel]"))
    .map((el) => el.getAttribute("accessibilitylabel") ?? "")
    .filter((label) => /^\S+ \d/.test(label) && !label.includes("m "));

describe("RecordsScreen — 種目のボタンと種目ごとの記録", () => {
  beforeEach(() => {
    // 記録の日付 (2025〜2026年) に対する「今日」を固定し、実行日で結果が変わらないようにする
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 3, 12, 0, 0));
    capturedModalProps.current = null;
    apiMocks.getRecords.mockResolvedValue(RECORDS);
    apiMocks.getCompetitions.mockResolvedValue([]);
    apiMocks.getListBestCandidates.mockResolvedValue([]);
    apiMocks.subscribeToRecords.mockReturnValue({});
    apiMocks.subscribeToCompetitions.mockReturnValue({});
    apiMocks.getCalendarEntries.mockResolvedValue([]);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("種目のボタンは泳いだ回数が多い4種目で、「すべて」は無く、右端に「その他」を出す", async () => {
    renderScreen();
    await waitFor(() =>
      expect(chipLabels()).toEqual(["50m Fr", "100m Fr", "50m Br", "50m Fly", "その他"]),
    );
  });

  it("種目を押すと、全ての水路の個人の記録を新しい順に並べ、水路で絞るとその水路だけにする。もう一度押すと解除する", async () => {
    renderScreen();
    await waitFor(() => expect(chipLabels()).toContain("50m Fr"));
    expect(document.querySelector('[testid="record-event-pool"]')).toBeNull();
    expect(document.querySelector('[testid="record-event-relay"]')).toBeNull();
    fireEvent.click(document.querySelector('[testid="record-event-chip-1"]')!);

    // 最初は「全て」・「引き継ぎ」なし: 長水路・短水路を混ぜ、リレーの引き継ぎ (24.95) は出さない
    expect(eventRowLabels()).toEqual([
      "秋季記録会 25.73",
      "短水路大会 25.10",
      "都民大会 25.31",
      "昨年秋 25.93",
    ]);
    // 全てでは長水路と短水路の自己ベストを別々のカードに出す
    const summary = document.querySelector<HTMLElement>('[testid="record-event-summary"]')!;
    expect(within(summary).getAllByText("自己ベスト")).toHaveLength(2);
    const longCard = summary.querySelector<HTMLElement>('[testid="record-event-best-1"]')!;
    const shortCard = summary.querySelector<HTMLElement>('[testid="record-event-best-0"]')!;
    expect(within(longCard).getByText("25.31")).toBeTruthy();
    expect(within(longCard).queryByText("25.10")).toBeNull();
    expect(within(shortCard).getByText("25.10")).toBeTruthy();
    expect(within(shortCard).queryByText("25.31")).toBeNull();
    expect(screen.getByText("2026年")).toBeTruthy();
    expect(screen.getByText("2025年")).toBeTruthy();

    // 長水路に絞ると、長水路の自己ベストだけ。1年前より前の記録 (昨年秋 25.93) があっても比較は出さない
    fireEvent.click(document.querySelector('[testid="record-event-pool-option-1"]')!);
    expect(eventRowLabels()).toEqual(["秋季記録会 25.73", "都民大会 25.31", "昨年秋 25.93"]);
    const longSummary = document.querySelector<HTMLElement>('[testid="record-event-summary"]')!;
    expect(within(longSummary).getAllByText("自己ベスト")).toHaveLength(1);
    expect(within(longSummary).getByText("25.31")).toBeTruthy();
    expect(screen.queryByText(/1年前/)).toBeNull();
    expect(screen.queryByText(/この1年/)).toBeNull();

    fireEvent.click(document.querySelector('[testid="record-event-pool-option-0"]')!);
    expect(eventRowLabels()).toEqual(["短水路大会 25.10"]);

    // 行を押すと、その記録の詳細を開く
    fireEvent.click(document.querySelector('button[accessibilitylabel="短水路大会 25.10"]')!);
    await waitFor(() => expect(capturedModalProps.current?.targetRecordId).toBe("rec-5"));

    // 選んでいる種目のボタンをもう一度押すと解除し、大会ごとの一覧に戻る (絞り込みも消える)
    fireEvent.click(document.querySelector('[testid="record-event-chip-1"]')!);
    expect(screen.getByText("2026年11月")).toBeTruthy();
    expect(document.querySelector('[testid="record-event-pool"]')).toBeNull();
    expect(document.querySelector('[testid="record-event-relay"]')).toBeNull();
  });

  it("「引き継ぎ」を付けると、リレーの引き継ぎの記録だけを R 付きで並べ、ベストもその中で出す。種目を選び直すと外れる", async () => {
    renderScreen();
    await waitFor(() => expect(chipLabels()).toContain("50m Fr"));
    fireEvent.click(document.querySelector('[testid="record-event-chip-1"]')!);
    fireEvent.click(document.querySelector('[testid="record-event-relay"]')!);

    expect(eventRowLabels()).toEqual(["都民大会 24.95 R"]);
    const summary = document.querySelector<HTMLElement>('[testid="record-event-summary"]')!;
    expect(within(summary).getAllByText("引き継ぎベスト")).toHaveLength(1);
    expect(within(summary).getByText("24.95")).toBeTruthy();
    expect(within(summary).queryByText("自己ベスト")).toBeNull();

    // 短水路には 50m 自由形の引き継ぎの記録が無い
    fireEvent.click(document.querySelector('[testid="record-event-pool-option-0"]')!);
    expect(eventRowLabels()).toEqual([]);
    expect(screen.getByText("条件に合う記録はありません")).toBeTruthy();

    // もう一度押すと外れて、個人の記録に戻る
    fireEvent.click(document.querySelector('[testid="record-event-relay"]')!);
    expect(eventRowLabels()).toEqual(["短水路大会 25.10"]);

    // 種目を選び直すと「全て」・「引き継ぎ」なしに戻る (100m 自由形の短水路の引き継ぎ 55.90 は出ない)
    fireEvent.click(document.querySelector('[testid="record-event-relay"]')!);
    fireEvent.click(document.querySelector('[testid="record-event-chip-2"]')!);
    expect(eventRowLabels()).toEqual(["秋季記録会 56.88", "都民大会 57.50"]);
  });

  it("引き継ぎでしか泳いでいない種目もシートから選べ、選ぶと「引き継ぎ」が付いた状態で始まる", async () => {
    renderScreen();
    await waitFor(() => expect(chipLabels()).toContain("その他"));
    fireEvent.click(document.querySelector('[testid="record-event-chip-more"]')!);
    // 個人で泳いでいないので、回数は引き継ぎの回数を「1R」と出す
    expect(document.querySelector('[testid="record-event-sheet-9"]')!.textContent).toBe("200m1R");
    fireEvent.click(document.querySelector('[testid="record-event-sheet-9"]')!);

    expect(eventRowLabels()).toEqual(["都民大会 1:58.40 R"]);
    expect(screen.getByText("引き継ぎベスト")).toBeTruthy();

    // 外すと個人の記録 (無い) になる
    fireEvent.click(document.querySelector('[testid="record-event-relay"]')!);
    expect(eventRowLabels()).toEqual([]);
    expect(screen.getByText("条件に合う記録はありません")).toBeTruthy();

    // 個人の記録がある種目に選び直すと、外れた状態で始まる
    fireEvent.click(document.querySelector('[testid="record-event-chip-2"]')!);
    expect(eventRowLabels()).toEqual(["秋季記録会 56.88", "都民大会 57.50"]);
  });

  it("「その他」のシートで選んだ種目は、選んでいる間だけ先頭に出る", async () => {
    renderScreen();
    await waitFor(() => expect(chipLabels()).toContain("その他"));
    fireEvent.click(document.querySelector('[testid="record-event-chip-more"]')!);

    // 泳法ごとに、記録のある距離だけを回数 (リレーの引き継ぎを除く・水路は合算) つきで並べる。
    // (この fixture は5泳法すべてに記録があるので「記録なし」は出ない。記録の無い泳法が空配列に
    //  なることは recordList.test.ts で見ているが、シートに「記録なし」の文字が出ることは未検証)
    expect(screen.getByText("種目を選ぶ")).toBeTruthy();
    expect(document.querySelector('[testid="record-event-sheet-1"]')!.textContent).toBe("50m4");
    expect(document.querySelector('[testid="record-event-sheet-2"]')!.textContent).toBe("100m2");
    fireEvent.click(document.querySelector('[testid="record-event-sheet-5"]')!);

    expect(chipLabels()).toEqual(["100m Ba", "50m Fr", "100m Fr", "50m Br", "50m Fly", "その他"]);
    expect(eventRowLabels()).toEqual(["確認用 1:10.00"]);

    // シートでも、選んでいる種目をもう一度押すと解除する (チップと同じ動き)
    fireEvent.click(document.querySelector('[testid="record-event-chip-more"]')!);
    fireEvent.click(document.querySelector('[testid="record-event-sheet-5"]')!);
    expect(chipLabels()).toEqual(["50m Fr", "100m Fr", "50m Br", "50m Fly", "その他"]);
    expect(document.querySelector('[testid="record-event-pool"]')).toBeNull();

    fireEvent.click(document.querySelector('[testid="record-event-chip-more"]')!);
    fireEvent.click(document.querySelector('[testid="record-event-sheet-5"]')!);
    fireEvent.click(document.querySelector('[testid="record-event-chip-1"]')!);
    expect(chipLabels()).not.toContain("100m Ba");
  });
});

// ---------------------------------------------------------------------------
// X-02 (Android のオフライン): 手元に記録があるとき、オフラインになったら「前回読み込んだ内容」の帯を出す
// (再取得の失敗を待たない)。記録が無ければ出さない
// ---------------------------------------------------------------------------
describe("RecordsScreen — オフラインの帯 (X-02)", () => {
  const STALE_OFFLINE = "オフラインのため、前回読み込んだ内容を表示しています。";

  beforeEach(() => {
    capturedModalProps.current = null;
    apiMocks.getCompetitions.mockResolvedValue([]);
    apiMocks.getListBestCandidates.mockResolvedValue([]);
    apiMocks.subscribeToRecords.mockReturnValue({});
    apiMocks.subscribeToCompetitions.mockReturnValue({});
    apiMocks.getCalendarEntries.mockResolvedValue([]);
  });

  afterEach(() => {
    onlineManager.setOnline(true);
  });

  it("記録を読み込んだあとオフラインになると、帯を出す", async () => {
    apiMocks.getRecords.mockResolvedValue(RECORDS);
    renderScreen();
    await waitFor(() => expect(chipLabels().length).toBeGreaterThan(0));
    expect(screen.queryByText(STALE_OFFLINE)).toBeNull();

    act(() => {
      onlineManager.setOnline(false);
    });
    expect(screen.getByText(STALE_OFFLINE)).toBeTruthy();
  });

  it("記録が1件も無ければ、オフラインでも帯は出さない", async () => {
    apiMocks.getRecords.mockResolvedValue([]);
    renderScreen();
    await waitFor(() => expect(apiMocks.getRecords).toHaveBeenCalled());
    act(() => {
      onlineManager.setOnline(false);
    });
    expect(screen.queryByText(STALE_OFFLINE)).toBeNull();
  });
});
