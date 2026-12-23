/**
 * CompetitionClient テスト
 *
 * /competition 履歴タブの一覧本体 (mobile の記録タブに揃えた一覧)。詳細モーダル (CompetitionDetailModal) と
 * タブモーダル (CompetitionTabModal) は既に個別にテスト済みの再利用コンポーネントのため
 * 薄いスタブに差し替え、CompetitionClient 自身が持つ「配線」ロジックと一覧の見え方を検証する。
 *
 * 一覧は月の見出しの下に 1 大会 1 行。記録 1 件ごとに role="button" (aria-label は「大会名 種目 タイム」) で押せる。
 * エントリー済みで記録の無い大会は同じ一覧に「記録を入力 ›」の行で入る (useQuery で取得するのでハーネスが
 * QueryClientProvider で包む)。上の種目のボタンを押すと、水路の切り替え・引き継ぎのチェック・自己ベストの欄・
 * 年ごとの記録に変わる。
 *
 * Sprint Contract 検証観点:
 *   [V-W-C01] 記録行クリックで詳細モーダルが mode="record" で開く
 *   [V-W-C05] エントリー済み（記録未登録）の大会が同じ一覧に入り、クリックで mode="entry" が開く
 *   [V-W-C07] 記録の削除は deleteRecordMutation を確認なしで直接呼ぶ
 *   [V-W-C08] 大会削除・エントリー削除は各々のミューテーションに委譲される
 *   [V-W-C02/03] 詳細モーダルの編集導線から CompetitionTabModal の competition/record タブが開く
 *   [store リーク回帰] useCompetitionStore は Dashboard/practice/competition の3画面で共有される
 *             module-level singleton。他画面で TabModal を開いたまま /competition に遷移してきた
 *             場合に isOpen=true 等が残っていないか (mount 時 closeAll)、逆にこの画面で開いたまま
 *             離脱した場合に閉じ忘れないか (unmount 時 closeAll) を検証する。
 *             ※ beforeEach の強制リセットに頼らず、各テスト内で明示的に「他画面が残した状態」を
 *             再現してから mount することがポイント。
 */

import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi, beforeEach } from "vitest";
import type { Record as RecordType } from "@apps/shared/types";
import { useCompetitionStore } from "@/stores/competition/competitionStore";

// 日付の表示 (曜日・月の見出し) が実行環境のタイムゾーンに依存しないよう固定する
vi.hoisted(() => {
  process.env.TZ = "Asia/Tokyo";
});

vi.mock("@/components/forms/RecordLogForm", () => ({
  __esModule: true,
  default: (props: {
    isOpen: boolean;
    competitionId: string;
    editData?: { id?: string } | null;
    onSubmit: (dataList: unknown[]) => Promise<void>;
    onClose: () => void;
  }) =>
    props.isOpen ? (
      <div data-testid="record-log-form-stub">
        <span data-testid="record-log-form-competition-id">{props.competitionId}</span>
        <span data-testid="record-log-form-editing-id">{props.editData?.id ?? ""}</span>
        <button
          onClick={() =>
            props.onSubmit([
              {
                styleId: "2",
                time: 31.0,
                isRelaying: false,
                splitTimes: [],
                note: "",
                reactionTime: "",
              },
            ])
          }
        >
          単体レコードを保存
        </button>
        <button onClick={() => props.onClose()}>単体編集を閉じる</button>
      </div>
    ) : null,
}));


import { harness, makeRecord, renderClient } from "./competitionClientHarness";

type Competition = NonNullable<RecordType["competition"]>;

/** 大会 (id / 日付 / 名前 / 水路) */
const makeCompetition = (
  id: string,
  date: string,
  title: string,
  poolType = 0,
): RecordType["competition"] =>
  ({
    id,
    user_id: "user-1",
    date,
    end_date: null,
    title,
    place: "テストプール",
    pool_type: poolType,
    team_id: null,
    note: null,
    created_at: `${date}T00:00:00Z`,
    updated_at: `${date}T00:00:00Z`,
  }) as Competition;

const STYLE_FR_50 = { id: 2, name_jp: "50m自由形", distance: 50, style: "Fr" };
const STYLE_BA_50 = { id: 7, name_jp: "50m背泳ぎ", distance: 50, style: "Ba" };
const STYLE_FR_100 = { id: 3, name_jp: "100m自由形", distance: 100, style: "Fr" };
const STYLE_BR_100 = { id: 12, name_jp: "100m平泳ぎ", distance: 100, style: "Br" };
const STYLE_FR_200 = { id: 4, name_jp: "200m自由形", distance: 200, style: "Fr" };

/** 大会 compId に紐づく記録 */
const makeCompetitionRecord = (
  id: string,
  compId: string,
  date: string,
  title: string,
  overrides: Omit<Partial<RecordType>, "style"> & { style?: typeof STYLE_FR_50 } = {},
): RecordType => {
  const { style = STYLE_FR_50, ...rest } = overrides;
  return makeRecord({
    id,
    competition_id: compId,
    competition: makeCompetition(compId, date, title, rest.pool_type ?? 0),
    style_id: style.id,
    style: style as unknown as RecordType["style"],
    ...rest,
  });
};

/** エントリー済み (記録未登録) の行 (supabase の entries の戻り) */
const makeEntryRow = (id: string, compId: string, date: string, title: string) => ({
  id,
  style_id: 2,
  entry_time: 32.0,
  competition_id: compId,
  style: { id: 2, name_jp: "50m自由形" },
  competition: {
    id: compId,
    title,
    date,
    place: "第二プール",
    pool_type: 0,
    team_id: null,
    team: null,
  },
});

/** 大会の記録の行 (aria-label は「大会名 種目 タイム」) */
const recordRow = (name: string) => screen.getByRole("button", { name });

const getCompetitionRows = () => screen.getAllByTestId(/^competition-row-/);

describe("CompetitionClient", () => {
  beforeEach(() => {
    useCompetitionStore.getState().closeTabModal();
    useCompetitionStore.setState({ styles: [] });
  });

  it("詳細モーダルを閉じると非表示になり、選択状態がリセットされる", async () => {
    const user = userEvent.setup();
    renderClient([makeRecord()]);

    await user.click(recordRow("テスト大会 50m自由形 30.50"));
    expect(screen.getByTestId("competition-detail-modal-stub")).toBeInTheDocument();

    await user.click(screen.getByText("詳細を閉じる"));
    expect(screen.queryByTestId("competition-detail-modal-stub")).not.toBeInTheDocument();
  });

  it("[V-W-C01] 記録行クリックで詳細モーダルが mode=record で開く", async () => {
    const user = userEvent.setup();
    renderClient([makeRecord()]);

    expect(screen.queryByTestId("competition-detail-modal-stub")).not.toBeInTheDocument();

    await user.click(recordRow("テスト大会 50m自由形 30.50"));

    expect(screen.getByTestId("competition-detail-modal-stub")).toBeInTheDocument();
    expect(screen.getByTestId("detail-mode")).toHaveTextContent("record");
    expect(screen.getByTestId("detail-competition-id")).toHaveTextContent("comp-1");
  });

  it("記録の行はキーボード (Enter / Space) でも押せる", async () => {
    const user = userEvent.setup();
    renderClient([makeRecord()]);

    const row = recordRow("テスト大会 50m自由形 30.50");
    expect(row).toHaveAttribute("tabindex", "0");
    row.focus();
    await user.keyboard("{Enter}");

    expect(screen.getByTestId("detail-mode")).toHaveTextContent("record");
  });

  it("[V-W-C07] 記録削除は確認なしで即時に deleteRecordMutation が呼ばれる", async () => {
    const user = userEvent.setup();
    harness.deleteRecordMutateAsync.mockResolvedValue(undefined);
    renderClient([makeRecord()]);

    await user.click(recordRow("テスト大会 50m自由形 30.50"));
    await user.click(screen.getByText("詳細から記録削除"));

    await waitFor(() => {
      expect(harness.deleteRecordMutateAsync).toHaveBeenCalledWith("record-1");
    });
  });

  it("[V-W-C08] 大会削除は deleteCompetitionMutation に委譲される", async () => {
    const user = userEvent.setup();
    harness.deleteCompetitionMutateAsync.mockResolvedValue(undefined);
    renderClient([makeRecord()]);

    await user.click(recordRow("テスト大会 50m自由形 30.50"));
    await user.click(screen.getByText("詳細から大会削除"));

    await waitFor(() => {
      expect(harness.deleteCompetitionMutateAsync).toHaveBeenCalledWith("comp-1");
    });
  });

  it("[V-W-C02] 詳細モーダルの大会編集導線から CompetitionTabModal の competition タブが開く", async () => {
    const user = userEvent.setup();
    renderClient([makeRecord()]);

    await user.click(recordRow("テスト大会 50m自由形 30.50"));
    await user.click(screen.getByText("詳細から大会編集"));

    expect(screen.getByTestId("competition-tab-modal-stub")).toBeInTheDocument();
    expect(screen.getByTestId("tab-initial-tab")).toHaveTextContent("competition");
    expect(screen.getByTestId("tab-editing-id")).toHaveTextContent("comp-1");
  });

  it("[V-W-C03] 詳細モーダルの記録編集導線から CompetitionTabModal の record タブが開く", async () => {
    const user = userEvent.setup();
    renderClient([makeRecord()]);

    await user.click(recordRow("テスト大会 50m自由形 30.50"));
    await user.click(screen.getByText("詳細から記録編集"));

    expect(screen.getByTestId("tab-initial-tab")).toHaveTextContent("record");
  });

  it("大会記録が0件のとき空状態が表示される", async () => {
    renderClient([]);
    expect(screen.getByText("大会記録がありません")).toBeInTheDocument();
    // 種目のボタンも大会の行も出ない
    expect(screen.queryByTestId("competition-list")).not.toBeInTheDocument();
    // エントリー済みアイテム取得の非同期クエリが act() 外で解決しないよう待つ
    await waitFor(() => {
      expect(harness.deleteRecordMutateAsync).not.toHaveBeenCalled();
    });
  });

  // ---------------------------------------------------------------------------
  // 種目を選んでいないときの一覧: 月の見出しの下に 1 大会 1 行
  // ---------------------------------------------------------------------------
  describe("大会ごとの行", () => {
    it("月の見出しの下に 1 大会 1 行で、新しい大会が先に並ぶ", async () => {
      renderClient([
        makeCompetitionRecord("r-old", "comp-old", "2026-06-10", "六月大会"),
        makeCompetitionRecord("r-new", "comp-new", "2026-07-20", "七月大会"),
      ]);

      expect(screen.getByRole("heading", { name: "2026年7月" })).toBeInTheDocument();
      expect(screen.getByRole("heading", { name: "2026年6月" })).toBeInTheDocument();
      const rows = getCompetitionRows();
      expect(rows).toHaveLength(2);
      expect(rows[0]).toHaveTextContent("七月大会");
      expect(rows[1]).toHaveTextContent("六月大会");

      await waitFor(() => {
        expect(harness.deleteRecordMutateAsync).not.toHaveBeenCalled();
      });
    });

    it("同じ大会の記録は 1 行にまとまり、大会名は 1 回だけ出て、記録ごとに押せる", async () => {
      const user = userEvent.setup();
      renderClient([
        makeCompetitionRecord("r-1", "comp-1", "2026-07-01", "テスト大会", { time: 30.5 }),
        makeCompetitionRecord("r-2", "comp-1", "2026-07-01", "テスト大会", {
          time: 65.4,
          style: STYLE_FR_100,
          created_at: "2026-07-01T01:00:00Z",
        }),
      ]);

      expect(getCompetitionRows()).toHaveLength(1);
      expect(screen.getAllByText("テスト大会")).toHaveLength(1);

      await user.click(recordRow("テスト大会 100m自由形 1:05.40"));
      expect(screen.getByTestId("detail-mode")).toHaveTextContent("record");
      expect(screen.getByTestId("detail-competition-id")).toHaveTextContent("comp-1");
    });

    it("日付の列に日の数字と曜日が出る (2026-07-01 は水曜)", async () => {
      renderClient([makeRecord()]);

      const row = screen.getByTestId("competition-row-competition-comp-1");
      expect(row).toHaveTextContent("1");
      expect(row).toHaveTextContent("水");

      await waitFor(() => {
        expect(harness.deleteRecordMutateAsync).not.toHaveBeenCalled();
      });
    });

    it("competition.date が不正な文字列でもクラッシュせず、日付欄が「-」表示になる", async () => {
      expect(() =>
        renderClient([
          makeRecord({
            competition: makeCompetition("comp-1", "invalid-date-string", "テスト大会"),
          }),
        ]),
      ).not.toThrow();

      // 大会名・記録の行自体は正常に描画され、クラッシュしていない
      expect(screen.getByText("テスト大会")).toBeInTheDocument();
      // 日付欄は不正日付を "-" にフォールバックする (isValid ガード)
      const row = screen.getByTestId("competition-row-competition-comp-1");
      expect(row.textContent).toContain("-");

      await waitFor(() => {
        expect(harness.deleteRecordMutateAsync).not.toHaveBeenCalled();
      });
    });
  });

  // ---------------------------------------------------------------------------
  // エントリー済み (記録未登録) の大会は同じ一覧に「記録を入力 ›」の行で入る
  // ---------------------------------------------------------------------------
  describe("エントリー済みの大会 (記録を入力)", () => {
    it("[V-W-C05] 記録の無い大会が同じ大会の並びに入り、押すと mode=entry で開く", async () => {
      const user = userEvent.setup();
      renderClient(
        [makeCompetitionRecord("r-1", "comp-1", "2026-07-01", "テスト大会")],
        [makeEntryRow("entry-1", "comp-2", "2026-07-05", "未記録大会")],
        [],
      );

      const entryRow = await screen.findByRole("button", {
        name: "未記録大会 50m自由形 記録を入力",
      });
      expect(entryRow).toHaveTextContent("記録を入力 ›");
      expect(entryRow).toHaveTextContent("エントリー済み");

      // 記録のある大会と同じ月の見出しの同じカードに、日付の新しい順で並ぶ (別セクションは無い)
      expect(screen.queryByText("エントリー済み（記録未登録）")).not.toBeInTheDocument();
      expect(screen.getAllByRole("heading", { name: "2026年7月" })).toHaveLength(1);
      const rows = getCompetitionRows();
      expect(rows).toHaveLength(2);
      expect(rows[0]).toHaveTextContent("未記録大会");
      expect(rows[1]).toHaveTextContent("テスト大会");

      await user.click(entryRow);

      expect(screen.getByTestId("competition-detail-modal-stub")).toBeInTheDocument();
      expect(screen.getByTestId("detail-mode")).toHaveTextContent("entry");
      expect(screen.getByTestId("detail-competition-id")).toHaveTextContent("comp-2");
    });

    it("記録の無い大会だけでも一覧が出る (空状態にならない)", async () => {
      renderClient([], [makeEntryRow("entry-1", "comp-2", "2026-07-05", "未記録大会")], []);

      expect(
        await screen.findByRole("button", { name: "未記録大会 50m自由形 記録を入力" }),
      ).toBeInTheDocument();
      expect(screen.queryByText("大会記録がありません")).not.toBeInTheDocument();
    });

    it("[V-W-C05] 既に記録がある大会のエントリーは「記録を入力」に出ない", async () => {
      renderClient(
        [makeRecord()],
        [
          makeEntryRow("entry-1", "comp-1", "2026-07-01", "記録済み大会"),
          makeEntryRow("entry-2", "comp-2", "2026-07-05", "未記録大会"),
        ],
        [{ competition_id: "comp-1" }],
      );

      // 取得が終わるのを、記録の無い方の行が出ることで待つ
      await screen.findByRole("button", { name: "未記録大会 50m自由形 記録を入力" });
      expect(
        screen.queryByRole("button", { name: "記録済み大会 50m自由形 記録を入力" }),
      ).not.toBeInTheDocument();
      expect(screen.queryByText("記録済み大会")).not.toBeInTheDocument();
      expect(getCompetitionRows()).toHaveLength(2);
    });

    it("未来の大会のエントリーは出ない", async () => {
      renderClient(
        [],
        [
          makeEntryRow("entry-1", "comp-2", "2026-07-05", "過去の大会"),
          makeEntryRow("entry-2", "comp-3", "2999-01-01", "未来の大会"),
        ],
        [],
      );

      await screen.findByRole("button", { name: "過去の大会 50m自由形 記録を入力" });
      expect(screen.queryByText("未来の大会")).not.toBeInTheDocument();
    });
  });

  // ---------------------------------------------------------------------------
  // 「もっと見る」: 種目を選んでいないときは大会の数で 20 ずつ
  // ---------------------------------------------------------------------------
  describe("もっと見る (大会の数で 20 ずつ)", () => {
    const makeCompetitions = (count: number) =>
      Array.from({ length: count }, (_, i) =>
        makeCompetitionRecord(
          `record-${i}`,
          `comp-${i}`,
          `2026-01-${String((i % 28) + 1).padStart(2, "0")}`,
          `大会${i}`,
        ),
      );

    it("20 大会を超えると「もっと見る」(あと n 件) が出て、押すと次の 20 大会ぶん増える", async () => {
      const user = userEvent.setup();
      renderClient(makeCompetitions(25));

      expect(getCompetitionRows()).toHaveLength(20);
      expect(screen.getByRole("button", { name: "もっと見る" })).toBeInTheDocument();
      expect(screen.getByText("あと5件")).toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: "もっと見る" }));
      expect(getCompetitionRows()).toHaveLength(25);
      expect(screen.queryByRole("button", { name: "もっと見る" })).not.toBeInTheDocument();
    });

    // 境界値(V-38/V-39/V-40): 総件数と 20 の大小関係で「もっと見る」の表示有無が切り替わる
    it.each([
      [19, false],
      [20, false],
      [21, true],
    ])("大会が%i件のとき、もっと見るボタンの表示は%sになる", async (count, shouldShowButton) => {
      renderClient(makeCompetitions(count));

      expect(getCompetitionRows()).toHaveLength(Math.min(count, 20));
      if (shouldShowButton) {
        expect(screen.getByRole("button", { name: "もっと見る" })).toBeInTheDocument();
      } else {
        expect(screen.queryByRole("button", { name: "もっと見る" })).not.toBeInTheDocument();
      }

      await waitFor(() => {
        expect(harness.deleteRecordMutateAsync).not.toHaveBeenCalled();
      });
    });

    it("種目を選ぶと表示件数が 20 に戻る (選んだ種目の記録の件数で数え直す)", async () => {
      const user = userEvent.setup();
      renderClient(makeCompetitions(25));

      await user.click(screen.getByRole("button", { name: "もっと見る" }));
      expect(getCompetitionRows()).toHaveLength(25);

      await user.click(screen.getByRole("button", { name: "50m Fr" }));
      // 種目を選ぶと一覧は記録の行 (EventRecordRow) になり、20 件に戻って「もっと見る」が出る
      expect(screen.queryByTestId(/^competition-row-/)).not.toBeInTheDocument();
      expect(screen.getAllByRole("button", { name: /^大会\d+ \d+\.\d{2}$/ })).toHaveLength(20);
      expect(screen.getByRole("button", { name: "もっと見る" })).toBeInTheDocument();
    });
  });

  // ---------------------------------------------------------------------------
  // 上の種目のボタン → 種目を選んだときの絞り込み・自己ベスト・年ごとの記録
  // ---------------------------------------------------------------------------
  describe("種目のボタン", () => {
    it("よく泳ぐ種目がボタンになり、押すと自己ベストの欄と年ごとの記録に変わる", async () => {
      const user = userEvent.setup();
      renderClient([
        makeCompetitionRecord("r-1", "comp-1", "2026-07-01", "テスト大会", { time: 30.5 }),
        makeCompetitionRecord("r-2", "comp-2", "2025-05-01", "去年の大会", { time: 31.2 }),
        makeCompetitionRecord("r-3", "comp-3", "2026-06-01", "平泳ぎ大会", {
          time: 70.0,
          style: STYLE_BR_100,
        }),
      ]);

      const chip = screen.getByRole("button", { name: "50m Fr" });
      expect(chip).toHaveAttribute("aria-pressed", "false");
      expect(screen.getByRole("button", { name: "100m Br" })).toBeInTheDocument();
      // 種目を選ぶ前は大会ごとの行で、自己ベストの欄は無い
      expect(screen.queryByTestId("record-event-summary")).not.toBeInTheDocument();

      await user.click(chip);

      expect(screen.getByRole("button", { name: "50m Fr" })).toHaveAttribute("aria-pressed", "true");
      // 自己ベストの欄 (全て: 短水路のベスト 30.50 が、記録した大会と日付つきで出る)
      const summary = screen.getByTestId("record-event-summary");
      expect(summary).toHaveTextContent("自己ベスト");
      expect(summary).toHaveTextContent("30.50");
      expect(summary).toHaveTextContent("テスト大会");
      // 年ごとの見出しと、その種目の記録の行 (大会名 タイム)
      expect(screen.getByRole("heading", { name: "2026年" })).toBeInTheDocument();
      expect(screen.getByRole("heading", { name: "2025年" })).toBeInTheDocument();
      expect(recordRow("テスト大会 30.50")).toBeInTheDocument();
      expect(recordRow("去年の大会 31.20")).toBeInTheDocument();
      // 他の種目の記録・大会ごとの行は出ない
      expect(screen.queryByText("平泳ぎ大会")).not.toBeInTheDocument();
      expect(screen.queryByTestId(/^competition-row-/)).not.toBeInTheDocument();
    });

    it("選んでいるボタンをもう一度押すと解除して、大会ごとの一覧に戻る", async () => {
      const user = userEvent.setup();
      renderClient([
        makeCompetitionRecord("r-1", "comp-1", "2026-07-01", "テスト大会"),
        makeCompetitionRecord("r-3", "comp-3", "2026-06-01", "平泳ぎ大会", {
          time: 70.0,
          style: STYLE_BR_100,
        }),
      ]);

      await user.click(screen.getByRole("button", { name: "50m Fr" }));
      expect(screen.queryByText("平泳ぎ大会")).not.toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: "50m Fr" }));

      expect(screen.getByRole("button", { name: "50m Fr" })).toHaveAttribute("aria-pressed", "false");
      expect(screen.queryByTestId("record-event-summary")).not.toBeInTheDocument();
      expect(getCompetitionRows()).toHaveLength(2);
    });

    it("種目を選んだときの記録の行を押すと、詳細モーダルが mode=record で開く", async () => {
      const user = userEvent.setup();
      renderClient([makeRecord()]);

      await user.click(screen.getByRole("button", { name: "50m Fr" }));
      await user.click(recordRow("テスト大会 30.50"));

      expect(screen.getByTestId("detail-mode")).toHaveTextContent("record");
      expect(screen.getByTestId("detail-competition-id")).toHaveTextContent("comp-1");
    });

    it("記録が 0 件の種目は選べない (ボタンが出ない) が、記録のある種目だけが並ぶ", async () => {
      renderClient([makeRecord()]);

      expect(screen.getAllByRole("button", { name: /^\d+m (Fr|Ba|Br|Fly|IM)$/ })).toHaveLength(1);
      // 種目が 4 つ以下なら「その他」は出ない
      expect(screen.queryByTestId("record-event-chip-more")).not.toBeInTheDocument();

      await waitFor(() => {
        expect(harness.deleteRecordMutateAsync).not.toHaveBeenCalled();
      });
    });

    it("「その他」のシートから、ボタンに出ていない種目を選べる", async () => {
      const user = userEvent.setup();
      renderClient([
        makeCompetitionRecord("r-1", "comp-1", "2026-07-01", "大会A", { style: STYLE_FR_50 }),
        makeCompetitionRecord("r-2", "comp-2", "2026-07-02", "大会B", { style: STYLE_BA_50 }),
        makeCompetitionRecord("r-3", "comp-3", "2026-07-03", "大会C", { style: STYLE_FR_100 }),
        makeCompetitionRecord("r-4", "comp-4", "2026-07-04", "大会D", { style: STYLE_BR_100 }),
        makeCompetitionRecord("r-5", "comp-5", "2026-07-05", "大会E", {
          style: STYLE_FR_200,
          time: 130.0,
        }),
      ]);

      // 同じ回数なら距離の短い順。上のボタンは 4 つで、200m は「その他」の中だけ
      expect(screen.queryByRole("button", { name: "200m Fr" })).not.toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: /その他/ }));

      const sheet = await screen.findByTestId("record-event-sheet");
      // 泳法ごとに、記録のある距離だけが並ぶ。記録の無い泳法は「記録なし」
      expect(within(sheet).getByRole("button", { name: "200m Fr" })).toBeInTheDocument();
      expect(within(sheet).getAllByText("記録なし").length).toBeGreaterThan(0);

      await user.click(within(sheet).getByRole("button", { name: "200m Fr" }));

      // 選んだ種目は先頭のボタンとして出て (選択中)、一覧はその種目の記録になる
      expect(screen.getByTestId("record-event-chip-4")).toHaveAttribute("aria-pressed", "true");
      expect(screen.getByTestId("record-event-summary")).toHaveTextContent("2:10.00");
      expect(recordRow("大会E 2:10.00")).toBeInTheDocument();
      expect(screen.queryByText("大会A")).not.toBeInTheDocument();
    });
  });

  // ---------------------------------------------------------------------------
  // 種目を選んだときの水路の切り替え・引き継ぎのチェック
  // ---------------------------------------------------------------------------
  describe("種目を選んだときの絞り込み", () => {
    const shortRecord = () =>
      makeCompetitionRecord("r-short", "comp-short", "2026-07-01", "短水路大会", {
        time: 30.5,
        pool_type: 0,
      });
    const longRecord = () =>
      makeCompetitionRecord("r-long", "comp-long", "2026-06-01", "長水路大会", {
        time: 31.0,
        pool_type: 1,
      });

    it("水路は「全て」から始まり、短水路・長水路の自己ベストが並ぶ。切り替えるとその水路だけになる", async () => {
      const user = userEvent.setup();
      renderClient([shortRecord(), longRecord()]);

      await user.click(screen.getByRole("button", { name: "50m Fr" }));

      const all = screen.getByRole("radio", { name: "全て" });
      expect(all).toHaveAttribute("aria-checked", "true");
      // 全て: 記録は両方並び、自己ベストは水路ごとに別々のカード
      expect(recordRow("短水路大会 30.50")).toBeInTheDocument();
      expect(recordRow("長水路大会 31.00")).toBeInTheDocument();
      const shortCard = screen.getByTestId("record-event-best-0");
      const longCard = screen.getByTestId("record-event-best-1");
      expect(shortCard).toHaveTextContent("30.50");
      expect(shortCard).not.toHaveTextContent("31.00");
      expect(longCard).toHaveTextContent("31.00");
      expect(longCard).not.toHaveTextContent("30.50");

      await user.click(screen.getByRole("radio", { name: "短水路" }));

      expect(screen.getByRole("radio", { name: "短水路" })).toHaveAttribute("aria-checked", "true");
      expect(screen.getByRole("radio", { name: "全て" })).toHaveAttribute("aria-checked", "false");
      expect(recordRow("短水路大会 30.50")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "長水路大会 31.00" })).not.toBeInTheDocument();
      expect(screen.getByTestId("record-event-summary")).not.toHaveTextContent("31.00");

      await user.click(screen.getByRole("radio", { name: "長水路" }));

      expect(recordRow("長水路大会 31.00")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "短水路大会 30.50" })).not.toBeInTheDocument();
    });

    it("水路を絞ったとき、1 年より前の記録があっても自己ベストだけを出し、1 年前との比較は出さない", async () => {
      const user = userEvent.setup();
      renderClient([
        shortRecord(),
        makeCompetitionRecord("r-old", "comp-old", "2024-01-10", "二年前の大会", {
          time: 32.0,
          pool_type: 0,
        }),
      ]);

      await user.click(screen.getByRole("button", { name: "50m Fr" }));
      await user.click(screen.getByRole("radio", { name: "短水路" }));

      const summary = screen.getByTestId("record-event-summary");
      expect(summary).toHaveTextContent("自己ベスト");
      expect(summary).toHaveTextContent("30.50");
      expect(summary).not.toHaveTextContent("32.00");
      expect(summary).not.toHaveTextContent(/1年/);
    });

    it("水路に当てはまる記録が無いときは「条件に合う記録はありません」", async () => {
      const user = userEvent.setup();
      renderClient([shortRecord()]);

      await user.click(screen.getByRole("button", { name: "50m Fr" }));
      await user.click(screen.getByRole("radio", { name: "長水路" }));

      expect(screen.getByText("条件に合う記録はありません")).toBeInTheDocument();
      expect(screen.queryByTestId("record-event-summary")).not.toBeInTheDocument();
    });

    it("「引き継ぎ」のチェックは外した状態で始まり、付けるとリレーの引き継ぎの記録だけになる (R 付き)", async () => {
      const user = userEvent.setup();
      renderClient([
        makeCompetitionRecord("r-solo", "comp-1", "2026-07-01", "個人大会", { time: 30.5 }),
        makeCompetitionRecord("r-relay", "comp-2", "2026-07-02", "リレー大会", {
          time: 25.0,
          is_relaying: true,
        }),
      ]);

      await user.click(screen.getByRole("button", { name: "50m Fr" }));

      const relay = screen.getByRole("checkbox", { name: "引き継ぎ" });
      expect(relay).not.toBeChecked();
      expect(recordRow("個人大会 30.50")).toBeInTheDocument();
      expect(screen.queryByText("リレー大会")).not.toBeInTheDocument();
      expect(screen.getByTestId("record-event-summary")).toHaveTextContent("自己ベスト");

      await user.click(relay);

      expect(relay).toBeChecked();
      expect(recordRow("リレー大会 25.00 R")).toBeInTheDocument();
      expect(screen.queryByText("個人大会")).not.toBeInTheDocument();
      expect(screen.getByTestId("record-event-summary")).toHaveTextContent("引き継ぎベスト");
      expect(screen.getByTestId("record-event-summary")).toHaveTextContent("25.00");
    });

    it("引き継ぎでしか泳いでいない種目は、チェックを付けた状態で始まる", async () => {
      const user = userEvent.setup();
      renderClient([
        makeCompetitionRecord("r-solo", "comp-1", "2026-07-01", "個人大会"),
        makeCompetitionRecord("r-relay", "comp-2", "2026-07-02", "リレー大会", {
          time: 52.0,
          style: STYLE_FR_100,
          is_relaying: true,
        }),
      ]);

      await user.click(screen.getByRole("button", { name: "100m Fr" }));

      expect(screen.getByRole("checkbox", { name: "引き継ぎ" })).toBeChecked();
      expect(recordRow("リレー大会 52.00 R")).toBeInTheDocument();
    });
  });

  describe("store リーク回帰 (useCompetitionStore は3画面共有の singleton)", () => {
    it("他画面が TabModal を開いたまま残した状態でマウントしても、mount 時に closeAll され TabModal は開かない", async () => {
      // beforeEach 実行後に、あえて「他画面 (dashboard 等) が残した」状態を再現する。
      useCompetitionStore.setState({
        isOpen: true,
        activeTab: "entry",
        editingCompetitionId: "leaked-from-other-page",
        selectedDate: new Date("2026-01-01"),
      });
      expect(useCompetitionStore.getState().isOpen).toBe(true); // 前提条件の確認

      renderClient([makeRecord()]);

      // mount 時の useLayoutEffect による closeAll() で、他画面由来の isOpen/activeTab/
      // editingCompetitionId がリセットされ、TabModal が意図せず開いた状態で描画されないこと
      expect(screen.queryByTestId("competition-tab-modal-stub")).not.toBeInTheDocument();
      expect(useCompetitionStore.getState().isOpen).toBe(false);
      expect(useCompetitionStore.getState().activeTab).toBe("competition");
      expect(useCompetitionStore.getState().editingCompetitionId).toBeNull();

      // entryOnlyItems 取得の非同期クエリが act() 外で解決しないよう待つ
      await waitFor(() => {
        expect(harness.deleteRecordMutateAsync).not.toHaveBeenCalled();
      });
    });

    it("この画面で TabModal を開いたままアンマウントすると、離脱時に closeAll され状態がリークしない", async () => {
      const user = userEvent.setup();
      const { unmount } = renderClient([makeRecord()]);

      await user.click(recordRow("テスト大会 50m自由形 30.50"));
      await user.click(screen.getByText("詳細から大会編集"));
      expect(screen.getByTestId("competition-tab-modal-stub")).toBeInTheDocument();
      expect(useCompetitionStore.getState().isOpen).toBe(true);

      unmount();

      // アンマウント時の useLayoutEffect クリーンアップで closeAll() が呼ばれ、
      // 他画面 (dashboard/practice) に isOpen=true 等がリークしないこと
      expect(useCompetitionStore.getState().isOpen).toBe(false);
      expect(useCompetitionStore.getState().editingCompetitionId).toBeNull();
    });
  });

  // ---------------------------------------------------------------------------
  // 大会未紐付けレコード（一括ベストタイム入力等。record.competition が null）分岐
  // ---------------------------------------------------------------------------
  describe("大会未紐付けレコード（一括入力）の分岐", () => {
    const bulkRowName = "(一括入力) 50m自由形 30.50";

    it("record.competition が null の行はグレー表示になり、大会名位置に「(一括入力)」と表示される", async () => {
      renderClient([makeRecord({ competition: null, competition_id: null })]);

      const bulkCell = screen.getByText("(一括入力)");
      expect(bulkCell).toBeInTheDocument();
      expect(bulkCell.className).toContain("text-gray-600");
      // utils/cn は後のクラスで前を上書きしないので、通常の色が一緒に付いていないことも確かめる
      expect(bulkCell.className).not.toContain("text-gray-900");

      // 通常の大会名テキストは表示されない
      expect(screen.queryByText("テスト大会")).not.toBeInTheDocument();

      await waitFor(() => {
        expect(harness.deleteRecordMutateAsync).not.toHaveBeenCalled();
      });
    });

    it("大会紐付けレコードの行は通常表示 (グレーではない) のまま退行しない", async () => {
      renderClient([makeRecord()]); // competition あり (デフォルトの makeRecord)

      const nameCell = screen.getByText("テスト大会");
      expect(nameCell.className).toContain("text-gray-900");
      expect(nameCell.className).not.toContain("text-gray-600");

      await waitFor(() => {
        expect(harness.deleteRecordMutateAsync).not.toHaveBeenCalled();
      });
    });

    it("[分岐] record.competition が null の行をクリックすると RecordDetailModal が開く (CompetitionDetailModal ではない)", async () => {
      const user = userEvent.setup();
      renderClient([makeRecord({ competition: null, competition_id: null })]);

      await user.click(recordRow(bulkRowName));

      expect(screen.getByTestId("record-standalone-modal-stub")).toBeInTheDocument();
      expect(screen.getByTestId("standalone-record-id")).toHaveTextContent("record-1");
      expect(screen.queryByTestId("competition-detail-modal-stub")).not.toBeInTheDocument();
    });

    it("[非退行] 大会紐付けレコードの行は引き続き CompetitionDetailModal (mode=record) が開く", async () => {
      const user = userEvent.setup();
      renderClient([makeRecord()]); // competition あり

      await user.click(recordRow("テスト大会 50m自由形 30.50"));

      expect(screen.getByTestId("competition-detail-modal-stub")).toBeInTheDocument();
      expect(screen.getByTestId("detail-mode")).toHaveTextContent("record");
      expect(screen.queryByTestId("record-standalone-modal-stub")).not.toBeInTheDocument();
    });

    it("[編集] 単体詳細モーダルの編集ボタンから RecordLogForm が開き、competitionId=\"\" が渡される", async () => {
      const user = userEvent.setup();
      renderClient([makeRecord({ competition: null, competition_id: null })]);

      await user.click(recordRow(bulkRowName));
      await user.click(screen.getByText("単体レコードを編集"));

      const formStub = screen.getByTestId("record-log-form-stub");
      expect(formStub).toBeInTheDocument();
      expect(screen.getByTestId("record-log-form-competition-id")).toHaveTextContent("");
      expect(screen.getByTestId("record-log-form-editing-id")).toHaveTextContent("record-1");
    });

    it("[保存] RecordLogForm の保存で updateRecordMutation が呼ばれ、split times も置き換えられる", async () => {
      const user = userEvent.setup();
      harness.updateRecordMutateAsync.mockResolvedValue({ id: "record-1" });
      harness.replaceSplitTimesMutateAsync.mockResolvedValue([]);
      renderClient([makeRecord({ competition: null, competition_id: null })]);

      await user.click(recordRow(bulkRowName));
      await user.click(screen.getByText("単体レコードを編集"));
      await user.click(screen.getByText("単体レコードを保存"));

      await waitFor(() => {
        expect(harness.updateRecordMutateAsync).toHaveBeenCalledWith(
          expect.objectContaining({
            id: "record-1",
            updates: expect.objectContaining({ style_id: 2, time: 31.0 }),
          }),
        );
      });
      expect(harness.replaceSplitTimesMutateAsync).toHaveBeenCalledWith(
        expect.objectContaining({ recordId: "record-1" }),
      );
    });

    it("[削除] 単体詳細モーダルの削除ボタンから deleteRecordMutation が呼ばれる (DeleteConfirmModal は RecordDetailModal 側で完結)", async () => {
      const user = userEvent.setup();
      harness.deleteRecordMutateAsync.mockResolvedValue(undefined);
      renderClient([makeRecord({ competition: null, competition_id: null })]);

      await user.click(recordRow(bulkRowName));
      await user.click(screen.getByText("単体レコードを削除"));

      await waitFor(() => {
        expect(harness.deleteRecordMutateAsync).toHaveBeenCalledWith("record-1");
      });
    });
  });
});
