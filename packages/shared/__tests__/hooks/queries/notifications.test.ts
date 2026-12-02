// @vitest-environment jsdom
/**
 * useUnsubmittedEntriesQuery テスト (Reviewer Critical C-1 再評価: Phase 5b)
 *
 * 契約 (PM実測確認済み修正):
 *   `packages/shared/hooks/queries/notifications.ts` の `useUnsubmittedEntriesQuery` は
 *   大会取得クエリに `.gte("date", todayStr)` (todayStr = format(new Date(), "yyyy-MM-dd"))
 *   を追加し、過去日の大会を「エントリー未提出」催促の対象から除外する。
 *   境界は「今日は含める」= `isCompetitionDateInPast` と同じ判定基準。
 *
 * find/grep 実測: 本フックの専用テストは今回まで存在しなかった (既存の参照は
 * apps/mobile/components/dashboard/__tests__/TeamAnnouncementsSection.expandToggle.test.tsx
 * の全面モック `useUnsubmittedEntriesQuery: () => ({ data: [] })` のみで、本体の
 * クエリロジックは未検証)。そのため新規ファイルとして作成する。
 *
 * トートロジー防止:
 * - 共有モック `packages/shared/__mocks__/supabase.ts` の `createMockQueryBuilder` は
 *   `.gte()` 等のフィルタメソッドをチェーン可能にするだけで、実際にはデータを
 *   フィルタしない (常に固定の `queryData` をそのまま返す)。そのため、この共有
 *   モックをそのまま使うと「過去日を除外している」ことを一切検証せずに green に
 *   なるトートロジーに陥る。
 * - 本ファイルでは (a) `.gte("date", todayStr)` が実際に呼ばれたことをスパイで検証する
 *   のに加えて、(b) 日付文字列を実際に比較してフィルタする専用の軽量モック
 *   (`createDateFilterableSupabase`) を自前で用意し、過去日が本当にデータから
 *   除外されること・今日/未来日が実際に残ることを「返り値」で検証する。
 * - useUnsubmittedEntriesQuery の日付は `new Date()` からの相対 (subDays/addDays) で生成する。
 *   月末境界を見る useUnansweredAttendancesQuery だけは setSystemTime で今日を固定する。
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { waitFor } from "@testing-library/react";
import { addDays, format, subDays } from "date-fns";
import {
  useUnansweredAttendancesQuery,
  useUnsubmittedEntriesQuery,
} from "../../../hooks/queries/notifications";
import { renderQueryHook } from "../../utils/test-utils";

const NOW = new Date();
const TODAY_STR = format(NOW, "yyyy-MM-dd");
const YESTERDAY_STR = format(subDays(NOW, 1), "yyyy-MM-dd");
const TOMORROW_STR = format(addDays(NOW, 1), "yyyy-MM-dd");

interface CompetitionRow {
  id: string;
  title: string;
  date: string;
  team_id: string;
  entry_status: string;
}

interface FilterCall {
  table: string;
  method: string;
  args: unknown[];
}

/**
 * `.eq()`/`.gte()`/`.lte()`/`.in()` を実際にデータへ適用する軽量 Supabase モック。
 * 共有モック (`createMockQueryBuilder`) と異なり、フィルタが呼ばれた時点で
 * 保持データを実際に絞り込む。`.order()` は date 昇順ソートのみ簡易対応する。
 */
function createDateFilterableSupabase(tables: Record<string, object[]>) {
  const calls: FilterCall[] = [];

  const from = vi.fn((table: string) => {
    let rows = [...((tables[table] ?? []) as Record<string, unknown>[])];

    const builder: Record<string, unknown> = {};
    const record = (method: string, args: unknown[]) => calls.push({ table, method, args });

    builder.select = vi.fn(() => builder);
    builder.eq = vi.fn((col: string, val: unknown) => {
      record("eq", [col, val]);
      rows = rows.filter((r) => r[col] === val);
      return builder;
    });
    builder.gte = vi.fn((col: string, val: unknown) => {
      record("gte", [col, val]);
      rows = rows.filter((r) => (r[col] as string) >= (val as string));
      return builder;
    });
    builder.lte = vi.fn((col: string, val: unknown) => {
      record("lte", [col, val]);
      rows = rows.filter((r) => (r[col] as string) <= (val as string));
      return builder;
    });
    builder.in = vi.fn((col: string, vals: unknown[]) => {
      record("in", [col, vals]);
      rows = rows.filter((r) => vals.includes(r[col]));
      return builder;
    });
    builder.order = vi.fn((col: string, opts?: { ascending?: boolean }) => {
      record("order", [col, opts]);
      const ascending = opts?.ascending !== false;
      rows = [...rows].sort((a, b) => {
        const av = String(a[col]);
        const bv = String(b[col]);
        return ascending ? av.localeCompare(bv) : bv.localeCompare(av);
      });
      return builder;
    });
    // useUnsubmittedEntriesQuery は `await supabase.from(...)...order(...)` のように
    // クエリビルダーを直接 await する (Supabase-js のクエリビルダーは thenable)。
    builder.then = (
      onfulfilled?: ((v: { data: unknown; error: unknown }) => unknown) | null,
      onrejected?: ((e: unknown) => unknown) | null,
    ) => Promise.resolve({ data: rows, error: null }).then(onfulfilled, onrejected);

    return builder;
  });

  return { supabase: { from } as unknown as import("@supabase/supabase-js").SupabaseClient, calls };
}

const makeCompetition = (overrides: Partial<CompetitionRow> = {}): CompetitionRow => ({
  id: "c-1",
  title: "テスト大会",
  date: TODAY_STR,
  team_id: "team-1",
  entry_status: "open",
  ...overrides,
});

const TEAMS = [{ team_id: "team-1", team: { name: "テストチーム" } }];

describe("useUnsubmittedEntriesQuery (Reviewer C-1 再評価)", () => {
  it("過去日の大会 (entry_status=open) は返さない", async () => {
    const { supabase } = createDateFilterableSupabase({
      competitions: [makeCompetition({ id: "c-past", date: YESTERDAY_STR })],
      entries: [],
    });

    const { result } = renderQueryHook(() =>
      useUnsubmittedEntriesQuery(supabase, "user-1", TEAMS),
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(result.current.data).toEqual([]);
  });

  it("今日の大会 (境界値) は返す (今日は過去扱いしない)", async () => {
    const { supabase } = createDateFilterableSupabase({
      competitions: [makeCompetition({ id: "c-today", date: TODAY_STR })],
      entries: [],
    });

    const { result } = renderQueryHook(() =>
      useUnsubmittedEntriesQuery(supabase, "user-1", TEAMS),
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(result.current.data).toHaveLength(1);
    expect(result.current.data?.[0]).toMatchObject({ competitionId: "c-today" });
  });

  it("未来日 + entry_status=open は従来通り返す", async () => {
    const { supabase } = createDateFilterableSupabase({
      competitions: [makeCompetition({ id: "c-future", date: TOMORROW_STR })],
      entries: [],
    });

    const { result } = renderQueryHook(() =>
      useUnsubmittedEntriesQuery(supabase, "user-1", TEAMS),
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(result.current.data).toHaveLength(1);
    expect(result.current.data?.[0]).toMatchObject({ competitionId: "c-future" });
  });

  it("過去日・今日・未来日が混在するとき、今日と未来日のみ返す (過去日のみ除外)", async () => {
    const { supabase } = createDateFilterableSupabase({
      competitions: [
        makeCompetition({ id: "c-past", date: YESTERDAY_STR }),
        makeCompetition({ id: "c-today", date: TODAY_STR }),
        makeCompetition({ id: "c-future", date: TOMORROW_STR }),
      ],
      entries: [],
    });

    const { result } = renderQueryHook(() =>
      useUnsubmittedEntriesQuery(supabase, "user-1", TEAMS),
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    const ids = (result.current.data ?? []).map((d) => d.competitionId).sort();
    expect(ids).toEqual(["c-future", "c-today"]);
  });

  it("既にエントリー済みの大会は日付に関わらず除外される (既存の未提出フィルタは非退行)", async () => {
    const { supabase } = createDateFilterableSupabase({
      competitions: [
        makeCompetition({ id: "c-today-submitted", date: TODAY_STR }),
        makeCompetition({ id: "c-future-unsubmitted", date: TOMORROW_STR }),
      ],
      entries: [{ competition_id: "c-today-submitted", user_id: "user-1" }],
    });

    const { result } = renderQueryHook(() =>
      useUnsubmittedEntriesQuery(supabase, "user-1", TEAMS),
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    const ids = (result.current.data ?? []).map((d) => d.competitionId);
    expect(ids).toEqual(["c-future-unsubmitted"]);
  });

  // .gte 呼び出しそのものの配線確認 (共有モックが .gte を無視してもすり抜けないよう、
  // 実際の引数まで固定日付ハードコードなしで検証する)
  it("大会クエリに .gte('date', 今日の日付文字列) が呼ばれる", async () => {
    const { supabase, calls } = createDateFilterableSupabase({
      competitions: [makeCompetition({ id: "c-1", date: TODAY_STR })],
      entries: [],
    });

    const { result } = renderQueryHook(() =>
      useUnsubmittedEntriesQuery(supabase, "user-1", TEAMS),
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    const gteCall = calls.find((c) => c.table === "competitions" && c.method === "gte");
    expect(gteCall, ".gte が competitions クエリで呼ばれていない").toBeDefined();
    expect(gteCall?.args).toEqual(["date", TODAY_STR]);
  });
});

describe("useUnansweredAttendancesQuery (受付中で未回答)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const practice = (id: string, date: string, attendance_status: string | null = "open") => ({
    id,
    title: "練習",
    date,
    team_id: "team-1",
    attendance_status,
  });

  it("今日〜12 か月先の月末までの受付中の未回答を返す (昨日以前・それより先は含めない。出欠タブと同じ範囲)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 10, 28, 9, 0, 0));

    const { supabase, calls } = createDateFilterableSupabase({
      practices: [
        practice("p-yesterday", "2026-11-27"),
        practice("p-today", "2026-11-28"),
        practice("p-month-end", "2026-11-30"),
        practice("p-next-month", "2026-12-01"),
        practice("p-12-months-end", "2027-11-30"),
        practice("p-13-months", "2027-12-01"),
      ],
      competitions: [],
      team_attendance: [],
    });

    const { result } = renderQueryHook(() =>
      useUnansweredAttendancesQuery(supabase, "user-1", TEAMS),
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect((result.current.data ?? []).map((d) => d.eventId)).toEqual([
      "p-today",
      "p-month-end",
      "p-next-month",
      "p-12-months-end",
    ]);
    expect(calls.filter((c) => c.method === "lte").map((c) => c.args)).toContainEqual([
      "date",
      "2027-11-30",
    ]);
  });

  it("締切のイベントは数えず、未設定 (null) は受付中として数える", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 10, 28, 9, 0, 0));

    const { supabase } = createDateFilterableSupabase({
      practices: [
        practice("p-closed", "2026-11-29", "closed"),
        practice("p-unset", "2026-11-29", null),
        practice("p-open", "2026-11-30", "open"),
      ],
      competitions: [],
      team_attendance: [],
    });

    const { result } = renderQueryHook(() =>
      useUnansweredAttendancesQuery(supabase, "user-1", TEAMS),
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect((result.current.data ?? []).map((d) => d.eventId)).toEqual(["p-unset", "p-open"]);
  });

  it("自分が答えたイベントは数えない (行があっても status が null なら未回答)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 10, 28, 9, 0, 0));

    const { supabase } = createDateFilterableSupabase({
      practices: [practice("p-answered", "2026-11-29"), practice("p-null-row", "2026-11-30")],
      competitions: [],
      team_attendance: [
        { user_id: "user-1", practice_id: "p-answered", status: "present" },
        { user_id: "user-1", practice_id: "p-null-row", status: null },
      ],
    });

    const { result } = renderQueryHook(() =>
      useUnansweredAttendancesQuery(supabase, "user-1", TEAMS),
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect((result.current.data ?? []).map((d) => d.eventId)).toEqual(["p-null-row"]);
  });
});
