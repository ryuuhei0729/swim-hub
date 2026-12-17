/**
 * useCompetitionTabSave テスト
 *
 * dashboard / /competition 履歴タブの双方から共有される大会タブモーダル一括保存ロジック。
 * ダッシュボードの旧 handleCompetitionTabSave から挙動を変えずに切り出したフックであるため、
 * 「親(competition) INSERT/UPDATE 分岐」「エントリー diff (個人/チーム経路の分岐)」
 * 「記録 diff の ADD/UPDATE/DELETE」という既存契約を回帰させないことを検証する。
 */

import { act, renderHook, waitFor } from "@testing-library/react";
import { NextIntlClientProvider, type AbstractIntlMessages } from "next-intl";
import type { ReactNode } from "react";
import { describe, expect, it, vi, type Mock } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@swim-hub/shared/types";
import messages from "@apps/shared/messages/ja.json";
import type { Style } from "@apps/shared/types";
import type { CompetitionTabSaveParams } from "@/components/forms/CompetitionTabModal";
import { useCompetitionTabSave } from "@/hooks/useCompetitionTabSave";

const mocks = vi.hoisted(() => ({
  createPersonalEntry: vi.fn(),
  createTeamEntry: vi.fn(),
  updateEntry: vi.fn(),
  uploadCompetitionImage: vi.fn(),
  deleteCompetitionImage: vi.fn(),
}));

vi.mock("@apps/shared/api", () => ({
  EntryAPI: class {
    createPersonalEntry = mocks.createPersonalEntry;
    createTeamEntry = mocks.createTeamEntry;
    updateEntry = mocks.updateEntry;
  },
  CompetitionAPI: class {
    uploadCompetitionImage = mocks.uploadCompetitionImage;
    deleteCompetitionImage = mocks.deleteCompetitionImage;
  },
}));

vi.mock("@/lib/video-upload-client", () => ({
  uploadVideoClient: vi.fn().mockResolvedValue(undefined),
}));

// processCompetitionImage は canvas/Image 読み込みを伴う重い処理のため、jsdom 環境で
// 実物を動かさずダミーの処理結果を返すよう差し替える (usePracticeTabSave.test.tsx と同型)。
vi.mock("@/utils/imageUtils", () => ({
  processCompetitionImage: vi.fn().mockResolvedValue({
    original: new File(["o"], "original.webp"),
    thumbnail: new File(["t"], "thumb.webp"),
  }),
}));

const wrapper = ({ children }: { children: ReactNode }) => (
  <NextIntlClientProvider locale="ja" messages={messages as unknown as AbstractIntlMessages}>
    {children}
  </NextIntlClientProvider>
);

const styles: Style[] = [
  { id: 2, name_jp: "50m自由形", distance: 50 } as unknown as Style,
];

const baseParams = (overrides: Partial<CompetitionTabSaveParams> = {}): CompetitionTabSaveParams =>
  ({
    basicData: { date: "2026-07-10", endDate: "", title: "", place: "", poolType: 0, note: "" },
    imageData: undefined,
    entries: [],
    records: [],
    editingCompetitionId: null,
    originalEntryIds: [],
    originalRecordIds: [],
    // Sprint Contract D-3: CompetitionTabModal が実際に渡すフィールド。このファイルの既存テスト群は
    // 「大会本体が正常に解決されている」通常フローを検証する契約なので true をデフォルトにする
    // (D-3 ガード自体の contract テストは __tests__/hooks/useCompetitionTabSave.poolType.test.tsx)。
    competitionRowResolved: true,
    ...overrides,
  }) as CompetitionTabSaveParams;

interface OwnRecordRow {
  id: string;
  style_id: number;
  created_at: string | null;
  competition_id?: string;
  user_id?: string;
}

/**
 * competitions の select().eq().single() と、本人の記録の取り直し (fix5 D5: records の select().eq().eq()) に答える。
 * records は eq の条件 (competition_id / user_id) で ownRecords を実際に絞る (条件を捨てると別の大会・別の人の記録が混ざっても通るため)
 */
function createFakeSupabase(
  opts: { teamId?: string | null; poolType?: 0 | 1; ownRecords?: OwnRecordRow[]; legRecordIds?: string[] } = {},
) {
  const single = vi.fn().mockResolvedValue({
    data: { team_id: opts.teamId ?? null, pool_type: opts.poolType ?? 0, image_paths: [] },
  });
  const chain = {
    select: () => ({ eq: () => ({ single }) }),
    update: () => ({ eq: vi.fn().mockResolvedValue({ data: null, error: null }) }),
    delete: () => ({ eq: vi.fn().mockResolvedValue({ data: null, error: null }) }),
  };
  const recordsChain = () => {
    const filters: Array<[string, unknown]> = [];
    const builder = {
      select: () => builder,
      eq: (column: string, value: unknown) => {
        filters.push([column, value]);
        return builder;
      },
      then: (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
        Promise.resolve({
          data: (opts.ownRecords ?? []).filter((r) =>
            filters.every(([c, v]) => (r as unknown as Record<string, unknown>)[c] === undefined || (r as unknown as Record<string, unknown>)[c] === v),
          ),
          error: null,
        }).then(resolve, reject),
    };
    return builder;
  };
  // リレーの脚 (relay_record_legs.record_id)。取り直しの候補から脚の記録を外すために引かれる。既定は空
  const legsChain = () => ({
    select: () => ({
      in: (_column: string, ids: string[]) =>
        Promise.resolve({
          data: (opts.legRecordIds ?? []).filter((id) => ids.includes(id)).map((id) => ({ record_id: id })),
          error: null,
        }),
    }),
  });
  return {
    from: vi.fn((table: string) =>
      table === "records" ? recordsChain() : table === "relay_record_legs" ? legsChain() : chain,
    ),
  };
}

describe("useCompetitionTabSave", () => {
  let createCompetition: Mock;
  let updateCompetition: Mock;
  let createRecord: Mock;
  let updateRecord: Mock;
  let deleteRecord: Mock;
  let deleteEntry: Mock;
  let createSplitTimes: Mock;
  let replaceSplitTimes: Mock;
  let setCompetitionLoading: Mock;
  let setEditingCompetitionId: Mock;
  let setCreatedEntries: Mock;
  let closeCompetitionTabModal: Mock;
  let onSaved: Mock;

  const setup = (
    user: { id: string } | null = { id: "user-1" },
    supabaseOpts: { teamId?: string | null; poolType?: 0 | 1; ownRecords?: OwnRecordRow[] } = {},
    options: { allowParentUpdate?: boolean } = {},
  ) => {
    const supabase = createFakeSupabase(supabaseOpts);
    createCompetition = vi.fn().mockResolvedValue({ id: "new-comp-id" });
    updateCompetition = vi.fn().mockResolvedValue({ id: "comp-1" });
    createRecord = vi.fn().mockResolvedValue({ id: "new-record-id" });
    updateRecord = vi.fn().mockResolvedValue({ id: "record-1" });
    deleteRecord = vi.fn().mockResolvedValue(undefined);
    deleteEntry = vi.fn().mockResolvedValue(undefined);
    createSplitTimes = vi.fn().mockResolvedValue([]);
    replaceSplitTimes = vi.fn().mockResolvedValue([]);
    setCompetitionLoading = vi.fn();
    setEditingCompetitionId = vi.fn();
    setCreatedEntries = vi.fn();
    closeCompetitionTabModal = vi.fn();
    onSaved = vi.fn();

    const { result } = renderHook(
      () =>
        useCompetitionTabSave({
          supabase: supabase as unknown as SupabaseClient<Database>,
          user,
          styles,
          createCompetition,
          updateCompetition,
          createRecord,
          updateRecord,
          deleteRecord,
          deleteEntry,
          createSplitTimes,
          replaceSplitTimes,
          setCompetitionLoading,
          setEditingCompetitionId,
          setCreatedEntries,
          closeCompetitionTabModal,
          onSaved,
          ...options,
        }),
      { wrapper },
    );
    return result;
  };

  it("user が null の場合は認証エラーを投げ、createCompetition/updateCompetition は呼ばれない", async () => {
    const result = setup(null);

    let caught: unknown = null;
    await act(async () => {
      try {
        await result.current(baseParams());
      } catch (e) {
        caught = e;
      }
    });

    expect(caught).toBeInstanceOf(Error);
    expect(createCompetition).not.toHaveBeenCalled();
    expect(updateCompetition).not.toHaveBeenCalled();
  });

  it("editingCompetitionId が null の場合は createCompetition が呼ばれる", async () => {
    const result = setup();

    await act(async () => {
      await result.current(
        baseParams({
          basicData: { date: "2026-07-10", endDate: "", title: "テスト大会", place: "会場A", poolType: 1, note: "" },
        }),
      );
    });

    expect(createCompetition).toHaveBeenCalledWith(
      expect.objectContaining({ date: "2026-07-10", title: "テスト大会", place: "会場A", pool_type: 1 }),
    );
    expect(updateCompetition).not.toHaveBeenCalled();
    expect(setEditingCompetitionId).toHaveBeenCalledWith("new-comp-id");
  });

  it("editingCompetitionId が指定されている場合は updateCompetition が呼ばれる", async () => {
    const result = setup();

    await act(async () => {
      await result.current(baseParams({ editingCompetitionId: "comp-1" }));
    });

    expect(updateCompetition).toHaveBeenCalledWith("comp-1", expect.objectContaining({ date: "2026-07-10" }));
    expect(createCompetition).not.toHaveBeenCalled();
  });

  it("個人大会 (team_id なし) のエントリー追加は createPersonalEntry を使う", async () => {
    const result = setup({ id: "user-1" }, { teamId: null });
    mocks.createPersonalEntry.mockResolvedValue({
      id: "entry-new",
      competition_id: "comp-1",
      user_id: "user-1",
      style_id: 2,
      entry_time: null,
      note: null,
      team_id: null,
    });

    await act(async () => {
      await result.current(
        baseParams({
          editingCompetitionId: "comp-1",
          entries: [{ id: "temp-1", styleId: "2", entryTime: 0, note: "", isRelaying: false }],
          originalEntryIds: [],
        }),
      );
    });

    expect(mocks.createPersonalEntry).toHaveBeenCalledTimes(1);
    expect(mocks.createTeamEntry).not.toHaveBeenCalled();
    expect(setCreatedEntries).toHaveBeenCalled();
  });

  it("チーム大会 (team_id あり) のエントリー追加は createTeamEntry を使う", async () => {
    const result = setup({ id: "user-1" }, { teamId: "team-1" });
    mocks.createTeamEntry.mockResolvedValue({
      id: "entry-new",
      competition_id: "comp-1",
      user_id: "user-1",
      style_id: 2,
      entry_time: null,
      note: null,
      team_id: "team-1",
    });

    await act(async () => {
      await result.current(
        baseParams({
          editingCompetitionId: "comp-1",
          entries: [{ id: "temp-1", styleId: "2", entryTime: 0, note: "", isRelaying: false }],
          originalEntryIds: [],
        }),
      );
    });

    expect(mocks.createTeamEntry).toHaveBeenCalledWith(
      "team-1",
      "user-1",
      expect.objectContaining({ competition_id: "comp-1", style_id: 2 }),
    );
    expect(mocks.createPersonalEntry).not.toHaveBeenCalled();
  });

  it("記録 diff の ADD/UPDATE/DELETE がそれぞれ正しい API 呼び出しに変換される", async () => {
    const result = setup();

    await act(async () => {
      await result.current(
        baseParams({
          editingCompetitionId: "comp-1",
          originalRecordIds: ["22222222-2222-2222-2222-222222222222", "record-to-delete"],
          records: [
            {
              id: "22222222-2222-2222-2222-222222222222",
              styleId: "2",
              time: 30.0,
              note: "",
              isRelaying: false,
              videoPath: "",
              reactionTime: "",
              splitTimes: [],
            },
            {
              id: "temp-new",
              styleId: "2",
              time: 60.0,
              note: "",
              isRelaying: false,
              videoPath: "",
              reactionTime: "",
              splitTimes: [],
            },
          ],
        }),
      );
    });

    expect(updateRecord).toHaveBeenCalledTimes(1);
    expect(updateRecord).toHaveBeenCalledWith(
      "22222222-2222-2222-2222-222222222222",
      expect.objectContaining({ style_id: 2, time: 30.0 }),
    );

    expect(createRecord).toHaveBeenCalledTimes(1);
    expect(createRecord).toHaveBeenCalledWith(
      expect.objectContaining({ style_id: 2, time: 60.0, competition_id: "comp-1" }),
    );

    expect(deleteRecord).toHaveBeenCalledWith("record-to-delete");
  });

  it("全成功後に setEditingCompetitionId(null) / closeCompetitionTabModal / onSaved が呼ばれる", async () => {
    const result = setup();

    await act(async () => {
      await result.current(baseParams({ editingCompetitionId: "comp-1" }));
    });

    await waitFor(() => {
      expect(closeCompetitionTabModal).toHaveBeenCalledTimes(1);
    });
    expect(setEditingCompetitionId).toHaveBeenCalledWith(null);
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(setCompetitionLoading).toHaveBeenCalledWith(false);
  });

  // -------------------------------------------------------------------------
  // Sprint Contract 2 (編集禁止) D2: 親子分離。allowParentUpdate=false のとき、
  // 親 (competitions) の UPDATE と image_paths 書き込みをスキップし、子 (records)
  // の保存は継続する。SC2 (既存のチーム大会に自分の記録を追加できる) の核心。
  // -------------------------------------------------------------------------
  describe("allowParentUpdate (Sprint Contract 2 D2: 親子分離)", () => {
    it("[SC2-web-1] allowParentUpdate=false のとき、updateCompetition は呼ばれないが記録の保存は継続する", async () => {
      const result = setup({ id: "user-1" }, {}, { allowParentUpdate: false });

      await act(async () => {
        await result.current(
          baseParams({
            editingCompetitionId: "comp-1",
            basicData: {
              date: "2026-07-10",
              endDate: "",
              title: "他人のチーム大会",
              place: "",
              poolType: 0,
              note: "",
            },
            records: [
              {
                id: "temp-new",
                styleId: "2",
                time: 60.0,
                note: "",
                isRelaying: false,
                videoPath: "",
                reactionTime: "",
                splitTimes: [],
              },
            ],
          }),
        );
      });

      expect(updateCompetition).not.toHaveBeenCalled();
      expect(createRecord).toHaveBeenCalledTimes(1);
      expect(createRecord).toHaveBeenCalledWith(
        expect.objectContaining({ style_id: 2, time: 60.0, competition_id: "comp-1" }),
      );
      await waitFor(() => {
        expect(closeCompetitionTabModal).toHaveBeenCalledTimes(1);
      });
      expect(onSaved).toHaveBeenCalledTimes(1);
    });

    it("[SC2-web-2] allowParentUpdate を省略した場合は従来どおり updateCompetition が呼ばれる (デフォルト true・チームタブ向け非退行)", async () => {
      const result = setup(); // options 省略

      await act(async () => {
        await result.current(baseParams({ editingCompetitionId: "comp-1" }));
      });

      expect(updateCompetition).toHaveBeenCalledWith(
        "comp-1",
        expect.objectContaining({ date: "2026-07-10" }),
      );
    });

    it(
      "[SC6-web] allowParentUpdate=false のとき、画像を変更していても uploadCompetitionImage 自体が" +
        "呼ばれない (アップロード後にスキップすると孤児ファイルが残るため、アップロード前に" +
        "スキップしなければならない)",
      async () => {
        const result = setup({ id: "user-1" }, {}, { allowParentUpdate: false });
        const file = new File(["dummy"], "photo.png", { type: "image/png" });

        await act(async () => {
          await result.current(
            baseParams({
              editingCompetitionId: "comp-1",
              imageData: {
                newFiles: [{ id: "img-1", file, previewUrl: "blob://x" }],
                deletedIds: [],
              },
            }),
          );
        });

        expect(mocks.uploadCompetitionImage).not.toHaveBeenCalled();
        expect(updateCompetition).not.toHaveBeenCalled();
        await waitFor(() => {
          expect(closeCompetitionTabModal).toHaveBeenCalledTimes(1);
        });
      },
    );
  });
});

// =============================================================================
// fix5 D5 / OPS-32 (Contract v2): 本人の大会フォームの記録の保存でも、開いた後に作られた同じ大会・同じ種目の
// 自分の記録 (管理者の代理入力など) があれば、2件目を作らずにその記録を UPDATE する
// =============================================================================
describe("useCompetitionTabSave — 開いた後に作られた自分の記録を取り直して更新する (fix5 D5)", () => {
  const newRow = (styleId: string, time: number) => ({
    id: "temp-new",
    styleId,
    time,
    note: "",
    isRelaying: false,
    videoPath: "",
    reactionTime: "",
    splitTimes: [],
  });

  function setupWith(ownRecords: OwnRecordRow[], legRecordIds: string[] = []) {
    const supabase = createFakeSupabase({ ownRecords, legRecordIds });
    const createRecord = vi.fn().mockResolvedValue({ id: "new-record-id" });
    const updateRecord = vi.fn().mockResolvedValue({ id: "updated" });
    const replaceSplitTimes = vi.fn().mockResolvedValue([]);
    const { result } = renderHook(
      () =>
        useCompetitionTabSave({
          supabase: supabase as unknown as SupabaseClient<Database>,
          user: { id: "user-1" },
          styles,
          createCompetition: vi.fn().mockResolvedValue({ id: "new-comp-id" }),
          updateCompetition: vi.fn().mockResolvedValue({ id: "comp-1" }),
          createRecord,
          updateRecord,
          deleteRecord: vi.fn().mockResolvedValue(undefined),
          deleteEntry: vi.fn().mockResolvedValue(undefined),
          createSplitTimes: vi.fn().mockResolvedValue([]),
          replaceSplitTimes,
          setCompetitionLoading: vi.fn(),
          setEditingCompetitionId: vi.fn(),
          setCreatedEntries: vi.fn(),
          closeCompetitionTabModal: vi.fn(),
          onSaved: vi.fn(),
        }),
      { wrapper },
    );
    return { result, createRecord, updateRecord, replaceSplitTimes };
  }

  it("同じ大会・同じ種目の自分の記録 (管理者が代理で作った) があれば、新しく作らずその記録を更新する", async () => {
    const { result, createRecord, updateRecord } = setupWith([
      { id: "rec-by-admin", style_id: 2, created_at: "2026-12-17T09:00:00+09:00", competition_id: "comp-1", user_id: "user-1" },
    ]);

    await act(async () => {
      await result.current(baseParams({ editingCompetitionId: "comp-1", records: [newRow("2", 30.0)] }));
    });

    expect(createRecord).not.toHaveBeenCalled();
    expect(updateRecord).toHaveBeenCalledWith("rec-by-admin", expect.objectContaining({ style_id: 2, time: 30.0 }));
  });

  it("フォームを開いた時点で読み込んでいた記録・別の種目の記録・別の大会の記録は使わず、新しく作る", async () => {
    const { result, createRecord, updateRecord } = setupWith([
      { id: "33333333-3333-4333-8333-333333333333", style_id: 2, created_at: "2026-12-10T09:00:00+09:00", competition_id: "comp-1", user_id: "user-1" },
      { id: "other-style", style_id: 3, created_at: "2026-12-17T09:00:00+09:00", competition_id: "comp-1", user_id: "user-1" },
      { id: "other-comp", style_id: 2, created_at: "2026-12-17T09:00:00+09:00", competition_id: "comp-other", user_id: "user-1" },
    ]);

    await act(async () => {
      await result.current(
        baseParams({
          editingCompetitionId: "comp-1",
          originalRecordIds: ["33333333-3333-4333-8333-333333333333"],
          records: [{ ...newRow("2", 31.0), id: "33333333-3333-4333-8333-333333333333" }, newRow("2", 30.0)],
        }),
      );
    });

    expect(updateRecord.mock.calls.map((c) => c[0])).toEqual(["33333333-3333-4333-8333-333333333333"]);
    expect(createRecord).toHaveBeenCalledTimes(1);
    expect(createRecord).toHaveBeenCalledWith(expect.objectContaining({ style_id: 2, time: 30.0, competition_id: "comp-1" }));
  });

  it("同じ大会・同じ種目でもリレーの脚の記録 (relay_record_legs にある) は割り当てず、新しく作る", async () => {
    const { result, createRecord, updateRecord } = setupWith(
      [{ id: "leg-rec", style_id: 2, created_at: "2026-12-17T09:00:00+09:00", competition_id: "comp-1", user_id: "user-1" }],
      ["leg-rec"],
    );

    await act(async () => {
      await result.current(baseParams({ editingCompetitionId: "comp-1", records: [newRow("2", 30.0)] }));
    });

    expect(updateRecord).not.toHaveBeenCalledWith("leg-rec", expect.anything());
    expect(createRecord).toHaveBeenCalledWith(expect.objectContaining({ style_id: 2, time: 30.0, competition_id: "comp-1" }));
  });

  it("割り当てた記録は、フォームの行にスプリットが無ければスプリットを置き換えず (既存を残す)、あれば置き換える", async () => {
    const own = { id: "rec-by-admin", style_id: 2, created_at: "2026-12-17T09:00:00+09:00", competition_id: "comp-1", user_id: "user-1" };
    const noSplit = setupWith([own]);
    await act(async () => {
      await noSplit.result.current(baseParams({ editingCompetitionId: "comp-1", records: [newRow("2", 30.0)] }));
    });
    expect(noSplit.updateRecord).toHaveBeenCalledWith("rec-by-admin", expect.anything());
    expect(noSplit.replaceSplitTimes).not.toHaveBeenCalledWith(expect.objectContaining({ recordId: "rec-by-admin" }));

    const withSplit = setupWith([own]);
    await act(async () => {
      await withSplit.result.current(
        baseParams({
          editingCompetitionId: "comp-1",
          records: [{ ...newRow("2", 30.0), splitTimes: [{ distance: 25, splitTime: 14.0 }] }] as never,
        }),
      );
    });
    expect(withSplit.replaceSplitTimes).toHaveBeenCalledWith(expect.objectContaining({ recordId: "rec-by-admin" }));
  });
});
