/**
 * useDashboardHandlers.handleEntrySubmit — エントリーの編集保存で消すのは「開いた時点で読み込んだエントリー」のうち
 * フォームで外したものだけ (Sprint Contract fix5 D4 / OPS-27、web)
 *
 * 不具合: 編集モードの保存で、この大会の自分のエントリーを全件取り直し、フォームに無いものを全部消していた。
 * C がエントリーの編集を開いた後に管理者が代理で 100m自由形 を足すと、C が何も変えずに保存しただけで消えた。
 *
 * 「開いた時点で読み込んだエントリー」= competitionEditingData.entries (DayDetailModal の編集ボタンが渡す
 * { type: "entry", competitionId, entries: [{ id, styleId, ... }] })。
 * DB (entries の表) は保存の直前の状態 (管理者が足した後) にしておき、EntryAPI.deleteEntry に渡った id を見る。
 */
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@swim-hub/shared/types";
import type { EditingData, EntryFormData } from "@/stores/types";
import { createInMemorySupabase, type Row } from "@/__tests__/utils/inMemorySupabase";

const entryApi = vi.hoisted(() => ({
  updateEntry: vi.fn(),
  deleteEntry: vi.fn(),
  checkExistingEntry: vi.fn(),
  createTeamEntry: vi.fn(),
  createPersonalEntry: vi.fn(),
}));

vi.mock("@apps/shared/api", async (importOriginal) => {
  const original = await importOriginal<typeof import("@apps/shared/api")>();
  return {
    ...original,
    EntryAPI: class {
      updateEntry = entryApi.updateEntry;
      deleteEntry = entryApi.deleteEntry;
      checkExistingEntry = entryApi.checkExistingEntry;
      createTeamEntry = entryApi.createTeamEntry;
      createPersonalEntry = entryApi.createPersonalEntry;
    },
  };
});

vi.mock("next-intl", async (importOriginal) => {
  const original = await importOriginal<typeof import("next-intl")>();
  return {
    ...original,
    useTranslations: () => ((key: string) => key) as unknown as ReturnType<typeof original.useTranslations>,
  };
});

import { useDashboardHandlers } from "../useDashboardHandlers";

const USER_ID = "user-c";
const COMP_ID = "11111111-1111-4111-8111-111111111111";
const E50 = "50505050-0000-4000-8000-000000000050";
const E100 = "50505050-0000-4000-8000-000000000100";
const E200 = "50505050-0000-4000-8000-000000000200";
const STYLES = [
  { id: 2, name_jp: "50m自由形", name: "50m Freestyle", style: "Fr", distance: 50 },
  { id: 3, name_jp: "100m自由形", name: "100m Freestyle", style: "Fr", distance: 100 },
  { id: 5, name_jp: "200m自由形", name: "200m Freestyle", style: "Fr", distance: 200 },
];

function entryRow(id: string, styleId: number): Row {
  return { id, competition_id: COMP_ID, user_id: USER_ID, style_id: styleId, entry_time: 30.5, note: null, team_id: "team-1" };
}

function setup(dbEntries: Row[], loaded: Array<{ id: string; styleId: number }>) {
  const supabase = createInMemorySupabase({
    tables: {
      competitions: [{ id: COMP_ID, team_id: "team-1", pool_type: 0 }],
      entries: dbEntries,
    },
  });
  const competitionEditingData = {
    type: "entry",
    competitionId: COMP_ID,
    entries: loaded.map((e) => ({ id: e.id, styleId: e.styleId, entryTime: 30.5, note: "" })),
  } as unknown as EditingData;

  const noop = vi.fn();
  const { result } = renderHook(() =>
    useDashboardHandlers({
      supabase: supabase as unknown as SupabaseClient<Database>,
      user: { id: USER_ID },
      styles: STYLES as unknown as Parameters<typeof useDashboardHandlers>[0]["styles"],
      createPractice: vi.fn(),
      updatePractice: vi.fn(),
      createPracticeLogForTabSave: vi.fn(),
      updatePracticeLogForTabSave: vi.fn(),
      deletePractice: vi.fn(),
      deletePracticeLog: vi.fn(),
      deleteRecord: vi.fn(),
      deleteEntry: vi.fn(),
      createRecord: vi.fn(),
      updateRecord: vi.fn(),
      createCompetition: vi.fn(),
      updateCompetition: vi.fn(),
      deleteCompetition: vi.fn(),
      createSplitTimes: vi.fn(),
      replaceSplitTimes: vi.fn(),
      editingData: null,
      competitionEditingData,
      createdCompetitionId: null,
      setPracticeLoading: noop,
      setCompetitionLoading: noop,
      closeCompetitionBasicForm: noop,
      closeEntryLogForm: noop,
      closeRecordLogForm: noop,
      setCreatedEntries: noop,
      openEntryLogForm: noop,
      openRecordLogForm: noop,
      refreshCalendar: noop,
      closePracticeTabModal: noop,
      closeCompetitionTabModal: noop,
      setEditingPracticeId: noop,
      setEditingCompetitionId: noop,
    }),
  );
  return result;
}

const formRow = (id: string, styleId: number): EntryFormData => ({
  id,
  styleId: String(styleId),
  entryTime: 30.5,
  note: "",
  isRelaying: false,
});

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(window, "alert").mockImplementation(() => {});
  entryApi.updateEntry.mockImplementation(async (id: string, data: { style_id?: number }) => ({
    id,
    competition_id: COMP_ID,
    user_id: USER_ID,
    style_id: data.style_id ?? (id === E50 ? 2 : id === E200 ? 5 : 3),
    entry_time: 30.5,
    note: null,
    team_id: "team-1",
  }));
  entryApi.deleteEntry.mockResolvedValue(undefined);
  entryApi.checkExistingEntry.mockResolvedValue(null);
});

describe("OPS-27 (web): 開いた後に管理者が足したエントリーを消さない", () => {
  it("C が何も変えずに保存しても、管理者が足した 100m自由形 は消えない", async () => {
    const result = setup([entryRow(E50, 2), entryRow(E100, 3)], [{ id: E50, styleId: 2 }]);

    await act(async () => {
      await result.current.handleEntrySubmit([formRow(E50, 2)]);
    });

    expect(window.alert).not.toHaveBeenCalled();
    expect(entryApi.deleteEntry).not.toHaveBeenCalled();
  });

  it("C が 50m自由形 を外して保存すると、消えるのは 50m自由形 だけ (100m自由形 は残る)", async () => {
    const result = setup(
      [entryRow(E50, 2), entryRow(E200, 5), entryRow(E100, 3)],
      [
        { id: E50, styleId: 2 },
        { id: E200, styleId: 5 },
      ],
    );

    await act(async () => {
      await result.current.handleEntrySubmit([formRow(E200, 5)]);
    });

    expect(window.alert).not.toHaveBeenCalled();
    expect(entryApi.deleteEntry.mock.calls.map((c) => c[0])).toEqual([E50]);
  });
});
