/**
 * useDashboardHandlers.handleRecordLogSubmit — 実際の呼び出し元 (RecordLogForm) を
 * 通した失敗系の回帰テスト。
 *
 * 背景:
 * 「テストが1件でも『実際の呼び出し元を通した失敗系』を書いていれば、デッドコードは
 * 一撃で発覚したはず」という指摘への対応。onSubmit を無条件にモックして直接
 * resolve/reject させるだけのテストでは、useDashboardHandlers 内部の
 * catch { throw error } / closeRecordLogForm() の呼び出し位置(成功パスのみか、
 * finally で無条件かどうか)を一切通らないため、そこにデッドコード(あるいは退行)が
 * あっても検知できない。
 *
 * このテストは:
 *  - 本物の useDashboardHandlers フックを実際に呼び出す (テスト側で挙動を再実装しない)
 *  - 本物の RecordLogForm を render し、ユーザー操作(入力→保存クリック)を経由する
 *  - DB書き込み層に相当する createRecord だけをモックし、reject させる
 * という構成で、rethrow が正しく行われ、モーダルが無言で閉じないことを検証する。
 *
 * 【追記】
 * `RecordLogForm` は catch した error を `toUserFacingMessage(error, tCommon("error"))`
 * で表示用文字列に変換するようになった。生の `Error` (生の DB エラーのシミュレーション)
 * は `common.error` (「エラーが発生しました」) にフォールバックする。期待値を汎用
 * メッセージに更新し、生のエラー文字列が画面に出ないことを assert する。
 */
import { useState } from "react";
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderWithI18n } from "../../../../../../__tests__/utils/render";
import { useCompetitionStore } from "@/stores/competition/competitionStore";
import { usePracticeStore } from "@/stores/practice/practiceStore";
import { useDashboardHandlers } from "../useDashboardHandlers";
import { createInMemorySupabase } from "@apps/shared/__tests__/helpers/inMemorySupabase";
import RecordLogForm from "@/components/forms/record-log/RecordLogForm";
import type { StyleOption } from "@/components/forms/record-log/types";

// 本人の目標バッジ用フック (React Query)。この画面テストの関心外なので「目標なし」で固定する
// (QueryClientProvider を持たないテストで useQuery が落ちるのを避ける)
vi.mock("@apps/shared/hooks/queries/goalTargets", () => ({
  useGoalTargetsQuery: () => ({ data: [], isError: false, isPending: false }),
}));

vi.mock("@/contexts/AuthProvider", () => ({
  useAuth: () => ({
    supabase: {},
    user: { id: "user-1" },
    subscription: null,
  }),
}));

vi.mock("@/hooks/useBestTimes", () => ({
  useBestTimes: () => ({ bestTimes: [], loading: false, error: null, loadBestTimes: vi.fn() }),
}));

vi.mock("@/components/video/VideoUploader", () => ({ default: () => null }));

// 50m自由形 (distance=50) — findDefaultStyleId が自動選択する既定種目と一致させ、
// テスト内でユーザーが種目選択UIを操作しなくても済むようにする
const STYLE_FR50: StyleOption = { id: 1, nameJp: "50m自由形", distance: 50 };

/**
 * handleRecordLogSubmit の新規作成パスが唯一直接叩く supabase テーブル
 * (competitions.pool_type 取得) のみを実装したフェイク。createRecord 呼び出しの
 * 手前で必ず成功させ、reject/resolve の分岐が createRecord 自身に起因することを
 * はっきりさせる。
 */
function createFakeSupabase(ownRecords: Array<{ id: string; style_id: number; created_at: string | null }> = []) {
  return {
    from: (table: string) => {
      // fix5 D5: 書き込み直前に「この大会の自分の記録」を取り直す (records の select().eq().eq())
      if (table === "records") {
        return {
          select: () => ({
            eq: (_c1: string, competitionId: unknown) => ({
              eq: (_c2: string, userId: unknown) =>
                Promise.resolve({
                  data: competitionId === "comp-1" && userId === "user-1" ? ownRecords : [],
                  error: null,
                }),
            }),
          }),
        };
      }
      if (table === "competitions") {
        return {
          select: () => ({
            eq: () => ({
              single: () => Promise.resolve({ data: { pool_type: 0 }, error: null }),
            }),
          }),
        };
      }
      throw new Error(`このテストでは想定していないテーブルへのアクセス: ${table}`);
    },
  };
}

function Harness({
  createRecord,
  closeRecordLogFormSpy,
  updateRecord = vi.fn(),
  ownRecords = [],
  supabase,
}: {
  createRecord: (record: unknown) => Promise<unknown>;
  closeRecordLogFormSpy: () => void;
  updateRecord?: (id: string, updates: unknown) => Promise<unknown>;
  ownRecords?: Array<{ id: string; style_id: number; created_at: string | null }>;
  /** 渡せば createFakeSupabase の代わりに使う (表の中身を持つ偽物で「開いた後に増えた記録」を再現する) */
  supabase?: unknown;
}) {
  const [isOpen, setIsOpen] = useState(true);

  const { handleRecordLogSubmit } = useDashboardHandlers({
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    supabase: (supabase ?? createFakeSupabase(ownRecords)) as any,
    user: { id: "user-1" },
    styles: [],
    createPractice: vi.fn(),
    updatePractice: vi.fn(),
    // usePracticeTabSave 専用の別経路。このテストは handleRecordLogSubmit
    // (練習タブモーダルとは無関係) のみを検証するため未使用だが、
    // UseDashboardHandlersProps の必須プロパティとして満たす必要がある。
    createPracticeLogForTabSave: vi.fn(),
    updatePracticeLogForTabSave: vi.fn(),
    deletePracticeLog: vi.fn(),
    deletePractice: vi.fn(),
    deleteRecord: vi.fn(),
    deleteEntry: vi.fn(),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    createRecord: createRecord as any,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    updateRecord: updateRecord as any,
    createCompetition: vi.fn(),
    updateCompetition: vi.fn(),
    deleteCompetition: vi.fn(),
    createSplitTimes: vi.fn(),
    replaceSplitTimes: vi.fn(),
    editingData: null,
    competitionEditingData: null,
    createdCompetitionId: "comp-1",
    setPracticeLoading: vi.fn(),
    setCompetitionLoading: vi.fn(),
    closeCompetitionBasicForm: vi.fn(),
    closeEntryLogForm: vi.fn(),
    closeRecordLogForm: () => {
      closeRecordLogFormSpy();
      setIsOpen(false);
    },
    setCreatedEntries: vi.fn(),
    openEntryLogForm: vi.fn(),
    openRecordLogForm: vi.fn(),
    refreshCalendar: vi.fn(),
    closePracticeTabModal: vi.fn(),
    closeCompetitionTabModal: vi.fn(),
    setEditingPracticeId: vi.fn(),
    setEditingCompetitionId: vi.fn(),
  });

  return (
    <RecordLogForm
      isOpen={isOpen}
      onClose={() => setIsOpen(false)}
      onSubmit={handleRecordLogSubmit}
      competitionId="comp-1"
      styles={[STYLE_FR50]}
    />
  );
}

async function fillValidTimeAndSave(user: ReturnType<typeof userEvent.setup>) {
  await screen.findByTestId("record-entry-section-1");
  await user.type(screen.getByTestId("record-time-1"), "58.00");
  await user.tab();
  await user.click(screen.getByTestId("save-record-button"));
}

describe("useDashboardHandlers.handleRecordLogSubmit — RecordLogForm を通した失敗系", () => {
  beforeEach(() => {
    useCompetitionStore.getState().closeAll();
    usePracticeStore.getState().closeAll();
  });

  it(
    "createRecord が reject すると rethrow され、RecordLogForm に汎用エラーメッセージが" +
      "表示されたまま (生の DB エラー文字列は露出しない) モーダルが閉じない" +
      "(closeRecordLogForm が呼ばれない)",
    async () => {
      const user = userEvent.setup();
      // 生の Error = 生の DB エラーのシミュレーション。UserFacingError ではないため
      // toUserFacingMessage は fallback (common.error) を返すはず。
      const createRecord = vi.fn().mockRejectedValue(new Error("DB書き込みに失敗しました"));
      const closeRecordLogFormSpy = vi.fn();

      renderWithI18n(
        <Harness createRecord={createRecord} closeRecordLogFormSpy={closeRecordLogFormSpy} />,
      );

      await fillValidTimeAndSave(user);

      const errorBox = await screen.findByTestId("record-form-error");
      expect(errorBox).toHaveTextContent("エラーが発生しました");

      // 最重要: 生の DB エラー文字列がそのまま画面に出ていないこと
      // (情報露出が閉じたことの回帰テスト)。
      expect(errorBox).not.toHaveTextContent("DB書き込みに失敗しました");
      expect(screen.queryByText(/DB書き込みに失敗しました/)).not.toBeInTheDocument();

      expect(createRecord).toHaveBeenCalledTimes(1);
      expect(closeRecordLogFormSpy).not.toHaveBeenCalled();
      // モーダルは DOM 上に残ったまま (無言で閉じていない)
      expect(screen.getByTestId("record-form-modal")).toBeInTheDocument();
    },
  );

  it(
    "[対照] createRecord が成功すれば closeRecordLogForm が呼ばれてモーダルが閉じる " +
      "(上のテストが実際に失敗系の差分を検知できることの確認)",
    async () => {
      const user = userEvent.setup();
      const createRecord = vi.fn().mockResolvedValue({ id: "record-1" });
      const closeRecordLogFormSpy = vi.fn();

      renderWithI18n(
        <Harness createRecord={createRecord} closeRecordLogFormSpy={closeRecordLogFormSpy} />,
      );

      await fillValidTimeAndSave(user);

      await waitFor(() => {
        expect(closeRecordLogFormSpy).toHaveBeenCalledTimes(1);
      });
      expect(screen.queryByTestId("record-form-modal")).not.toBeInTheDocument();
      expect(screen.queryByTestId("record-form-error")).not.toBeInTheDocument();
    },
  );
});

// =============================================================================
// fix5 D5 / OPS-32 (Contract v2): 本人の記録フォームの保存では、フォームを開いた「後」に作られた同じ大会・同じ種目の
// 自分の記録 (管理者の代理入力など) だけを割り当てて UPDATE する。開く前からあった記録 (予選など) は割り当てず、
// 新しい記録 (決勝など) を作る。
// DB は表の中身を持つ偽物。「開いた後に作られた」は、描画の後・保存の前に records へ行を足して再現する
// =============================================================================
describe("useDashboardHandlers.handleRecordLogSubmit — 開いた後に作られた自分の記録だけを更新する (fix5 D5)", () => {
  beforeEach(() => {
    useCompetitionStore.getState().closeAll();
    usePracticeStore.getState().closeAll();
  });

  function ownRecordRow(id: string, extra: Record<string, unknown> = {}) {
    return {
      id,
      user_id: "user-1",
      competition_id: "comp-1",
      team_id: null,
      style_id: Number(STYLE_FR50.id),
      time: 59.0,
      is_relaying: false,
      created_at: "2026-12-17T09:00:00+09:00",
      ...extra,
    };
  }

  /** 新規で記録フォームを開く (実装はこの時点の自分のその大会の記録 id を控える)。控えの読み込みが終わるまで待つ */
  async function openRecordFormInStore() {
    await act(async () => {
      useCompetitionStore.getState().openRecordForm("comp-1");
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
  }

  function makeDb(
    records: Record<string, unknown>[],
    failSelect?: (table: string, nth: number) => { message: string; code?: string } | null,
  ) {
    const tables = {
      competitions: [{ id: "comp-1", pool_type: 0, team_id: null }],
      records,
      relay_record_legs: [] as Record<string, unknown>[],
    };
    return { db: createInMemorySupabase({ tables, failSelect }), tables };
  }

  it("フォームを開いた後に作られた同じ種目の自分の記録があれば、createRecord せずにその記録を updateRecord する", async () => {
    const user = userEvent.setup();
    const createRecord = vi.fn().mockResolvedValue({ id: "record-new" });
    const updateRecord = vi.fn().mockResolvedValue({ id: "rec-by-admin" });
    const closeRecordLogFormSpy = vi.fn();
    const { db, tables } = makeDb([]);

    renderWithI18n(
      <Harness createRecord={createRecord} updateRecord={updateRecord} closeRecordLogFormSpy={closeRecordLogFormSpy} supabase={db} />,
    );
    await screen.findByTestId("record-entry-section-1");
    await openRecordFormInStore();
    // 開いた後に、管理者が代理で同じ種目の記録を作った
    tables.records.push(ownRecordRow("rec-by-admin", { team_id: "team-1" }));

    await fillValidTimeAndSave(user);

    await waitFor(() => expect(closeRecordLogFormSpy).toHaveBeenCalledTimes(1));
    expect(createRecord).not.toHaveBeenCalled();
    expect(updateRecord).toHaveBeenCalledWith("rec-by-admin", expect.objectContaining({ style_id: Number(STYLE_FR50.id), time: 58 }));
  });

  it("フォームを開く前からあった同じ種目の自分の記録 (予選) は割り当てず、新しい記録 (決勝) を作る", async () => {
    const user = userEvent.setup();
    const createRecord = vi.fn().mockResolvedValue({ id: "record-final" });
    const updateRecord = vi.fn().mockResolvedValue({ id: "x" });
    const closeRecordLogFormSpy = vi.fn();
    const { db } = makeDb([ownRecordRow("rec-heat", { created_at: "2026-12-10T09:00:00+09:00" })]);

    renderWithI18n(
      <Harness createRecord={createRecord} updateRecord={updateRecord} closeRecordLogFormSpy={closeRecordLogFormSpy} supabase={db} />,
    );
    await screen.findByTestId("record-entry-section-1");
    await openRecordFormInStore();
    await fillValidTimeAndSave(user);

    await waitFor(() => expect(closeRecordLogFormSpy).toHaveBeenCalledTimes(1));
    expect(createRecord).toHaveBeenCalledTimes(1);
    expect(createRecord).toHaveBeenCalledWith(expect.objectContaining({ style_id: Number(STYLE_FR50.id), time: 58 }));
    expect(updateRecord).not.toHaveBeenCalledWith("rec-heat", expect.anything());
  });

  it("別の種目の自分の記録しか無ければ、今までどおり新しく作る", async () => {
    const user = userEvent.setup();
    const createRecord = vi.fn().mockResolvedValue({ id: "record-new" });
    const updateRecord = vi.fn().mockResolvedValue({ id: "x" });
    const closeRecordLogFormSpy = vi.fn();
    const { db, tables } = makeDb([]);

    renderWithI18n(
      <Harness createRecord={createRecord} updateRecord={updateRecord} closeRecordLogFormSpy={closeRecordLogFormSpy} supabase={db} />,
    );
    await screen.findByTestId("record-entry-section-1");
    await openRecordFormInStore();
    tables.records.push(ownRecordRow("rec-other-style", { style_id: 999 }));
    await fillValidTimeAndSave(user);

    await waitFor(() => expect(closeRecordLogFormSpy).toHaveBeenCalledTimes(1));
    expect(createRecord).toHaveBeenCalledTimes(1);
    expect(updateRecord).not.toHaveBeenCalled();
  });

  it("フォームを開いたときの自分の記録の控えの取得が失敗しても、保存は失敗せず新しい記録を作る (控えが無い扱い = 割り当てない)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const user = userEvent.setup();
    const createRecord = vi.fn().mockResolvedValue({ id: "record-new" });
    const updateRecord = vi.fn().mockResolvedValue({ id: "x" });
    const closeRecordLogFormSpy = vi.fn();
    // records の最初の SELECT (開いたときの控え) だけ失敗させる。保存のときの読み込みは成功する
    const { db, tables } = makeDb([ownRecordRow("rec-heat", { created_at: "2026-12-10T09:00:00+09:00" })], (table, nth) =>
      table === "records" && nth === 1 ? { message: "TypeError: Failed to fetch" } : null,
    );

    renderWithI18n(
      <Harness createRecord={createRecord} updateRecord={updateRecord} closeRecordLogFormSpy={closeRecordLogFormSpy} supabase={db} />,
    );
    await screen.findByTestId("record-entry-section-1");
    await openRecordFormInStore();
    tables.records.push(ownRecordRow("rec-by-admin", { team_id: "team-1" }));
    await fillValidTimeAndSave(user);

    await waitFor(() => expect(closeRecordLogFormSpy).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId("record-form-error")).not.toBeInTheDocument();
    expect(createRecord).toHaveBeenCalledTimes(1);
    expect(createRecord).toHaveBeenCalledWith(expect.objectContaining({ style_id: Number(STYLE_FR50.id), time: 58 }));
    expect(updateRecord).not.toHaveBeenCalled();
  });
});
