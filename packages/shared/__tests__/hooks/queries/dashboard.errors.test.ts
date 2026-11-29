// @vitest-environment jsdom
/**
 * ダッシュボードのクエリの、統計 (useDashboardStatsQuery) と各取得段階の失敗・欠損データの扱い。
 * 絞り込み自体は dashboard.test.ts (実際にフィルタする軽量モック) で見ている。ここでは
 * テーブルごとに返す {data, error, count} を順番に決め、エラーの伝播・null 時の既定値・
 * userId が無いときに取得しないことを検証する。
 */
import { describe, expect, it, vi } from "vitest";
import { waitFor } from "@testing-library/react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays, format, subDays } from "date-fns";
import { createMockQueryBuilder } from "../../../__mocks__/supabase";
import {
  useDashboardStatsQuery,
  useLastPracticeQuery,
  useNextCompetitionQuery,
  usePracticeSoonQuery,
  useUnrecordedCompetitionsQuery,
} from "../../../hooks/queries/dashboard";
import { renderQueryHook } from "../../utils/test-utils";

type Response = { data?: unknown; error?: unknown; count?: number };

const NOW = new Date();
const day = (offset: number) =>
  format(offset >= 0 ? addDays(NOW, offset) : subDays(NOW, -offset), "yyyy-MM-dd");

/** テーブルごとに呼ばれた順で response を返す。未指定なら data: [] */
function queuedSupabase(queues: Record<string, Response[]>) {
  const from = vi.fn((table: string) => {
    const res = queues[table]?.shift() ?? { data: [] };
    return createMockQueryBuilder(res.data ?? null, res.error ?? null, res.count);
  });
  return { from, supabase: { from } as unknown as SupabaseClient };
}

const pgError = (message: string, details?: string) => ({ message, details });

describe("useDashboardStatsQuery", () => {
  it("今月の練習回数と記録数を返す", async () => {
    const { supabase } = queuedSupabase({
      practices: [{ count: 4 }],
      records: [{ count: 12 }],
    });
    const { result } = renderQueryHook(() => useDashboardStatsQuery(supabase, "me"));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual({ practiceCount: 4, recordCount: 12 });
  });

  it("count が返らなければ 0 とする", async () => {
    const { supabase } = queuedSupabase({ practices: [{}], records: [{}] });
    const { result } = renderQueryHook(() => useDashboardStatsQuery(supabase, "me"));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual({ practiceCount: 0, recordCount: 0 });
  });

  it("両方失敗したら、details の有無に応じて両方のメッセージをまとめて投げる", async () => {
    const { supabase } = queuedSupabase({
      practices: [{ error: pgError("timeout", "statement canceled") }],
      records: [{ error: pgError("denied") }],
    });
    const { result } = renderQueryHook(() => useDashboardStatsQuery(supabase, "me"));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe(
      "ダッシュボード統計の取得に失敗しました: practices: timeout (statement canceled); records: denied",
    );
  });

  it("片方だけ失敗してもエラーにする (records だけ details 付き)", async () => {
    const { supabase } = queuedSupabase({
      practices: [{ count: 1 }],
      records: [{ error: pgError("boom", "detail-x") }],
    });
    const { result } = renderQueryHook(() => useDashboardStatsQuery(supabase, "me"));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe(
      "ダッシュボード統計の取得に失敗しました: records: boom (detail-x)",
    );
  });

  it("userId が無ければ取得しない", () => {
    const { from, supabase } = queuedSupabase({});
    const { result } = renderQueryHook(() => useDashboardStatsQuery(supabase, undefined));
    expect(result.current.fetchStatus).toBe("idle");
    expect(from).not.toHaveBeenCalled();
  });
});

describe("useNextCompetitionQuery の失敗・欠損", () => {
  const comp = {
    id: "c1",
    title: "大会",
    date: day(3),
    end_date: null,
    place: null,
    pool_type: 1,
    team_id: null,
    entry_status: "before",
  };

  it("大会の取得に失敗したらエラー", async () => {
    const { supabase } = queuedSupabase({ competitions: [{ error: new Error("c-fail") }] });
    const { result } = renderQueryHook(() => useNextCompetitionQuery(supabase, "me"));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe("c-fail");
  });

  it("大会の data が null なら null", async () => {
    const { from, supabase } = queuedSupabase({ competitions: [{ data: null }] });
    const { result } = renderQueryHook(() => useNextCompetitionQuery(supabase, "me"));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toBeNull();
    expect(from).not.toHaveBeenCalledWith("entries");
  });

  it("エントリーの取得に失敗したらエラー", async () => {
    const { supabase } = queuedSupabase({
      competitions: [{ data: [comp] }],
      entries: [{ error: new Error("e-fail") }],
    });
    const { result } = renderQueryHook(() => useNextCompetitionQuery(supabase, "me"));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe("e-fail");
  });

  it("エントリーの data が null なら、大会だけ返し目標は取りに行かない", async () => {
    const { from, supabase } = queuedSupabase({
      competitions: [{ data: [comp] }],
      entries: [{ data: null }],
    });
    const { result } = renderQueryHook(() => useNextCompetitionQuery(supabase, "me"));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual({ competition: comp, entries: [], goals: [] });
    expect(from).not.toHaveBeenCalledWith("goals");
  });

  it("埋め込みの style が配列なら先頭を、空配列なら null を使う。目標の失敗はエラー", async () => {
    const style = { id: 2, name_jp: "100m自由形", distance: 100, style: "Fr" };
    const entries = [
      {
        id: "e1",
        competition_id: "c1",
        style_id: 2,
        entry_time: 60,
        is_relaying: false,
        style: [style],
      },
      {
        id: "e2",
        competition_id: "c1",
        style_id: 3,
        entry_time: null,
        is_relaying: false,
        style: [],
      },
    ];
    const ok = queuedSupabase({
      competitions: [{ data: [comp] }],
      entries: [{ data: entries }],
      goals: [{ data: null }],
    });
    const { result } = renderQueryHook(() => useNextCompetitionQuery(ok.supabase, "me"));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.entries.map((e) => e.style)).toEqual([style, null]);
    expect(result.current.data?.goals).toEqual([]);

    const ng = queuedSupabase({
      competitions: [{ data: [comp] }],
      entries: [{ data: entries }],
      goals: [{ error: new Error("g-fail") }],
    });
    const { result: r2 } = renderQueryHook(() => useNextCompetitionQuery(ng.supabase, "me"));
    await waitFor(() => expect(r2.current.isError).toBe(true));
    expect(r2.current.error?.message).toBe("g-fail");
  });

  it("userId が無ければ取得しない", () => {
    const { from, supabase } = queuedSupabase({});
    const { result } = renderQueryHook(() => useNextCompetitionQuery(supabase, undefined));
    expect(result.current.fetchStatus).toBe("idle");
    expect(from).not.toHaveBeenCalled();
  });
});

describe("useLastPracticeQuery の失敗・欠損", () => {
  it("取得に失敗したらエラー", async () => {
    const { supabase } = queuedSupabase({ practices: [{ error: new Error("p-fail") }] });
    const { result } = renderQueryHook(() => useLastPracticeQuery(supabase, "me"));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe("p-fail");
  });

  it("data が null なら null", async () => {
    const { supabase } = queuedSupabase({ practices: [{ data: null }] });
    const { result } = renderQueryHook(() => useLastPracticeQuery(supabase, "me"));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toBeNull();
  });
});

describe("usePracticeSoonQuery の失敗・欠損", () => {
  it("練習の取得に失敗したらエラー", async () => {
    const { supabase } = queuedSupabase({ practices: [{ error: new Error("p-fail") }] });
    const { result } = renderQueryHook(() => usePracticeSoonQuery(supabase, "me"));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe("p-fail");
  });

  it("練習の data が null なら false", async () => {
    const { supabase } = queuedSupabase({ practices: [{ data: null }] });
    const { result } = renderQueryHook(() => usePracticeSoonQuery(supabase, "me"));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toBe(false);
  });

  it("欠席の取得に失敗したらエラー。欠席の data が null なら欠席なしとして true", async () => {
    const teamPractice = [{ id: "p1", team_id: "t1" }];
    const ng = queuedSupabase({
      practices: [{ data: teamPractice }],
      team_attendance: [{ error: new Error("a-fail") }],
    });
    const { result } = renderQueryHook(() => usePracticeSoonQuery(ng.supabase, "me"));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe("a-fail");

    const ok = queuedSupabase({
      practices: [{ data: teamPractice }],
      team_attendance: [{ data: null }],
    });
    const { result: r2 } = renderQueryHook(() => usePracticeSoonQuery(ok.supabase, "me"));
    await waitFor(() => expect(r2.current.isSuccess).toBe(true));
    expect(r2.current.data).toBe(true);
  });
});

describe("useUnrecordedCompetitionsQuery の失敗・欠損", () => {
  const finished = { id: "c1", title: null, date: day(-3), end_date: null };

  it("大会の取得に失敗したらエラー。data が null なら空配列", async () => {
    const ng = queuedSupabase({ competitions: [{ error: new Error("c-fail") }] });
    const { result } = renderQueryHook(() => useUnrecordedCompetitionsQuery(ng.supabase, "me"));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe("c-fail");

    const empty = queuedSupabase({ competitions: [{ data: null }] });
    const { result: r2 } = renderQueryHook(() =>
      useUnrecordedCompetitionsQuery(empty.supabase, "me"),
    );
    await waitFor(() => expect(r2.current.isSuccess).toBe(true));
    expect(r2.current.data).toEqual([]);
    expect(empty.from).not.toHaveBeenCalledWith("entries");
  });

  it("最終日が今日以降の複数日大会は、開始日が過去でも終わっていないので除く", async () => {
    const { from, supabase } = queuedSupabase({
      competitions: [{ data: [{ ...finished, end_date: day(0) }] }],
    });
    const { result } = renderQueryHook(() => useUnrecordedCompetitionsQuery(supabase, "me"));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual([]);
    expect(from).not.toHaveBeenCalledWith("entries");
  });

  it.each([
    ["entries", { entries: [{ error: new Error("x-fail") }], records: [{ data: [] }] }],
    [
      "records",
      { entries: [{ data: [{ competition_id: "c1" }] }], records: [{ error: new Error("x-fail") }] },
    ],
  ])("%s の取得に失敗したらエラー", async (_t, rest) => {
    const { supabase } = queuedSupabase({ competitions: [{ data: [finished] }], ...rest });
    const { result } = renderQueryHook(() => useUnrecordedCompetitionsQuery(supabase, "me"));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe("x-fail");
  });

  it("タイトルが null の大会は空文字の名前で返す。records の data が null なら未記録扱い", async () => {
    const { supabase } = queuedSupabase({
      competitions: [{ data: [finished] }],
      entries: [{ data: [{ competition_id: "c1" }] }],
      records: [{ data: null }],
    });
    const { result } = renderQueryHook(() => useUnrecordedCompetitionsQuery(supabase, "me"));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual([
      { competitionId: "c1", competitionName: "", competitionDate: finished.date },
    ]);
  });

  it("entries の data が null ならエントリーなしとして空配列", async () => {
    const { supabase } = queuedSupabase({
      competitions: [{ data: [finished] }],
      entries: [{ data: null }],
      records: [{ data: [] }],
    });
    const { result } = renderQueryHook(() => useUnrecordedCompetitionsQuery(supabase, "me"));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual([]);
  });
});
