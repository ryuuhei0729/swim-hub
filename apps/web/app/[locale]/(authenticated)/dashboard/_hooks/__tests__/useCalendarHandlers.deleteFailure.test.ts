// @vitest-environment jsdom
/**
 * useCalendarHandlers — ダッシュボードの日別詳細から練習ログ・大会記録を消したときの失敗の扱い
 *
 * 修正前は削除に失敗しても console.error だけで、確認ダイアログで「削除」を押したのに
 * 何も起きない状態になっていた。RLS で拒否されたときは PostgREST が error なしの 0 行を返すので、
 * それも失敗として扱い、alert で知らせる (handleDeleteItem と同じ文言)。
 */

import { renderHookWithI18n as renderHook } from "../../../../../../__tests__/utils/render";
import { act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@swim-hub/shared/types";
import { useCalendarHandlers } from "../useCalendarHandlers";

/** .from(table).delete().eq("id", id).select("id") に result を返すフェイク */
function createDeleteSupabase(result: { data: unknown[] | null; error: unknown }) {
  const tables: string[] = [];
  const from = vi.fn((table: string) => {
    tables.push(table);
    const chain = {
      delete: () => chain,
      eq: () => chain,
      select: () => Promise.resolve(result),
    };
    return chain;
  });
  return { supabase: { from } as unknown as SupabaseClient<Database>, tables };
}

function setup(supabase: SupabaseClient<Database>) {
  const refreshCalendar = vi.fn();
  const { result } = renderHook(() =>
    useCalendarHandlers({
      supabase,
      openPracticeTabModal: vi.fn(),
      openCompetitionTabModal: vi.fn(),
      openEntryLogForm: vi.fn(),
      openRecordLogForm: vi.fn(),
      setSelectedDate: vi.fn(),
      setEditingData: vi.fn(),
      setCompetitionEditingData: vi.fn(),
      handleDeleteItem: vi.fn(),
      refreshCalendar,
    }),
  );
  return { result, refreshCalendar };
}

describe("useCalendarHandlers — 削除の失敗を知らせる", () => {
  let alertSpy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    alertSpy = vi.spyOn(window, "alert").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    ["onDeletePracticeLog", "practice_logs"],
    ["onDeleteRecord", "records"],
  ] as const)("%s: RLS で 0 行 (error なし) なら失敗として alert を出し、カレンダーは更新しない", async (name, table) => {
    const { supabase, tables } = createDeleteSupabase({ data: [], error: null });
    const { result, refreshCalendar } = setup(supabase);

    await act(async () => {
      await result.current[name]("id-1");
    });

    expect(tables).toEqual([table]);
    expect(alertSpy).toHaveBeenCalledWith("削除に失敗しました");
    expect(refreshCalendar).not.toHaveBeenCalled();
  });

  it.each(["onDeletePracticeLog", "onDeleteRecord"] as const)(
    "%s: error が返ったときも alert を出す (生のメッセージは出さない)",
    async (name) => {
      const { supabase } = createDeleteSupabase({
        data: null,
        error: { message: "permission denied for table records" },
      });
      const { result } = setup(supabase);

      await act(async () => {
        await result.current[name]("id-1");
      });

      expect(alertSpy).toHaveBeenCalledWith("削除に失敗しました");
    },
  );

  it.each(["onDeletePracticeLog", "onDeleteRecord"] as const)(
    "%s: 消せたらカレンダーを更新し、alert は出さない",
    async (name) => {
      const { supabase } = createDeleteSupabase({ data: [{ id: "id-1" }], error: null });
      const { result, refreshCalendar } = setup(supabase);

      await act(async () => {
        await result.current[name]("id-1");
      });

      expect(refreshCalendar).toHaveBeenCalledTimes(1);
      expect(alertSpy).not.toHaveBeenCalled();
    },
  );
});
