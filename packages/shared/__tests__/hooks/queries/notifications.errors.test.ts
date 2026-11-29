// @vitest-environment jsdom
/**
 * useUnansweredAttendancesQuery / useUnsubmittedEntriesQuery の、取得失敗時と欠損データの扱い。
 * 絞り込み (日付・締切) は notifications.test.ts で見ている。ここでは
 * - あるチームの取得が失敗しても、そのチームを空として扱い他チームの結果は返す (全体を落とさない)
 * - 出欠の取得が要らない (受付中のイベントが無い) 種類では team_attendance を問い合わせない
 * - チーム名・タイトルが無いときの既定表示
 * - userId またはチームが無ければ取得しない
 * を検証する。応答はテーブル名と eq/in の引数から決める。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { waitFor } from "@testing-library/react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays, format } from "date-fns";
import {
  useUnansweredAttendancesQuery,
  useUnsubmittedEntriesQuery,
} from "../../../hooks/queries/notifications";
import { renderQueryHook } from "../../utils/test-utils";

const TOMORROW = format(addDays(new Date(), 1), "yyyy-MM-dd");

type Call = { table: string; filters: Record<string, unknown> };
type Resolver = (call: Call) => { data: unknown; error: unknown };

function resolverSupabase(resolve: Resolver) {
  const calls: Call[] = [];
  const from = vi.fn((table: string) => {
    const call: Call = { table, filters: {} };
    calls.push(call);
    const builder: Record<string, unknown> = {};
    const chain = (name: string) =>
      vi.fn((col: string, val: unknown) => {
        call.filters[`${name}:${col}`] = val;
        return builder;
      });
    builder.select = vi.fn(() => builder);
    builder.eq = chain("eq");
    builder.gte = chain("gte");
    builder.lte = chain("lte");
    builder.in = chain("in");
    builder.order = vi.fn(() => builder);
    builder.then = (
      onfulfilled?: ((v: unknown) => unknown) | null,
      onrejected?: ((e: unknown) => unknown) | null,
    ) => Promise.resolve(resolve(call)).then(onfulfilled, onrejected);
    return builder;
  });
  return { calls, supabase: { from } as unknown as SupabaseClient };
}

const ok = (data: unknown) => ({ data, error: null });
const fail = (message: string) => ({ data: null, error: { message } });

let errorSpy: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  errorSpy.mockRestore();
});

const TEAMS = [
  { team_id: "t-ok", team: { name: "正常チーム" } },
  { team_id: "t-ng", team: { name: "失敗チーム" } },
];

describe("useUnansweredAttendancesQuery の失敗・欠損", () => {
  it.each(["practices", "competitions"])(
    "%s の取得に失敗したチームは空として扱い、他チームの未回答は返す",
    async (failTable) => {
      const { supabase } = resolverSupabase(({ table, filters }) => {
        if (table === failTable && filters["eq:team_id"] === "t-ng") return fail("boom");
        if (table === "practices") {
          return ok([
            { id: `p-${filters["eq:team_id"]}`, title: null, date: TOMORROW, attendance_status: null },
          ]);
        }
        if (table === "competitions") return ok([]);
        return ok([]);
      });
      const { result } = renderQueryHook(() =>
        useUnansweredAttendancesQuery(supabase, "me", TEAMS),
      );
      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(result.current.data).toEqual([
        {
          teamId: "t-ok",
          teamName: "正常チーム",
          eventId: "p-t-ok",
          eventType: "practice",
          eventName: "練習",
          eventDate: TOMORROW,
        },
      ]);
      expect(errorSpy).toHaveBeenCalledWith(
        "チーム 失敗チーム のデータ取得に失敗しました:",
        expect.anything(),
      );
    },
  );

  it.each(["practice_id", "competition_id"])(
    "出欠 (%s) の取得に失敗したチームは空として扱う",
    async (failCol) => {
      const { supabase } = resolverSupabase(({ table, filters }) => {
        if (table === "practices") return ok([{ id: "p1", title: "朝練", date: TOMORROW, attendance_status: "open" }]);
        if (table === "competitions") return ok([{ id: "c1", title: "記録会", date: TOMORROW, attendance_status: null }]);
        if (table === "team_attendance" && `in:${failCol}` in filters) return fail("att-fail");
        return ok([]);
      });
      const { result } = renderQueryHook(() =>
        useUnansweredAttendancesQuery(supabase, "me", [{ team_id: "t1", team: { name: "A" } }]),
      );
      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(result.current.data).toEqual([]);
      expect(errorSpy).toHaveBeenCalledWith(
        "チーム A の出欠データ取得に失敗しました:",
        expect.anything(),
      );
    },
  );

  it("受付中のイベントが無い種類は出欠を問い合わせない。data が null でも空として扱う", async () => {
    const { calls, supabase } = resolverSupabase(({ table }) => {
      if (table === "practices") return ok(null);
      if (table === "competitions")
        return ok([{ id: "c1", title: null, date: TOMORROW, attendance_status: "open" }]);
      // 大会の出欠は data: null (未回答扱い)
      return ok(null);
    });
    const { result } = renderQueryHook(() =>
      useUnansweredAttendancesQuery(supabase, "me", [{ team_id: "t1" }]),
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    // チーム名・大会名が無いときは既定の表示
    expect(result.current.data).toEqual([
      {
        teamId: "t1",
        teamName: "チーム",
        eventId: "c1",
        eventType: "competition",
        eventName: "大会",
        eventDate: TOMORROW,
      },
    ]);
    const attendanceCalls = calls.filter((c) => c.table === "team_attendance");
    expect(attendanceCalls).toHaveLength(1);
    expect(attendanceCalls[0]!.filters).toMatchObject({ "eq:user_id": "me", "in:competition_id": ["c1"] });
  });

  it("回答済み (status あり) の大会は数えない", async () => {
    const { supabase } = resolverSupabase(({ table }) => {
      if (table === "practices") return ok([]);
      if (table === "competitions")
        return ok([
          { id: "c1", title: "A大会", date: TOMORROW, attendance_status: null },
          { id: "c2", title: "B大会", date: TOMORROW, attendance_status: null },
        ]);
      return ok([
        { competition_id: "c1", status: "present" },
        { competition_id: "c2", status: null },
      ]);
    });
    const { result } = renderQueryHook(() =>
      useUnansweredAttendancesQuery(supabase, "me", [{ team_id: "t1", team: { name: "A" } }]),
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.map((d) => d.eventId)).toEqual(["c2"]);
  });

  it.each([
    ["userId が無い", undefined, [{ team_id: "t1" }]],
    ["チームが無い", "me", []],
  ])("%s なら取得しない", (_l, userId, teams) => {
    const { calls, supabase } = resolverSupabase(() => ok([]));
    const { result } = renderQueryHook(() =>
      useUnansweredAttendancesQuery(supabase, userId, teams),
    );
    expect(result.current.fetchStatus).toBe("idle");
    expect(calls).toHaveLength(0);
  });
});

describe("useUnsubmittedEntriesQuery の失敗・欠損", () => {
  it("大会の取得に失敗したチームは空として扱い、他チームの未提出は返す", async () => {
    const { supabase } = resolverSupabase(({ table, filters }) => {
      if (table === "competitions") {
        if (filters["eq:team_id"] === "t-ng") return fail("boom");
        return ok([{ id: "c-ok", title: null, date: TOMORROW }]);
      }
      return ok(null); // entries: data null → 未提出扱い
    });
    const { result } = renderQueryHook(() => useUnsubmittedEntriesQuery(supabase, "me", TEAMS));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual([
      {
        teamId: "t-ok",
        teamName: "正常チーム",
        competitionId: "c-ok",
        competitionName: "大会",
        competitionDate: TOMORROW,
      },
    ]);
    expect(errorSpy).toHaveBeenCalledWith(
      "チーム 失敗チーム の大会データ取得に失敗しました:",
      expect.anything(),
    );
  });

  it("エントリーの取得に失敗したチームは空として扱う", async () => {
    const { supabase } = resolverSupabase(({ table }) =>
      table === "competitions"
        ? ok([{ id: "c1", title: "大会A", date: TOMORROW }])
        : fail("entries-fail"),
    );
    const { result } = renderQueryHook(() =>
      useUnsubmittedEntriesQuery(supabase, "me", [{ team_id: "t1" }]),
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual([]);
    expect(errorSpy).toHaveBeenCalledWith(
      "チーム チーム のエントリーデータ取得に失敗しました:",
      expect.anything(),
    );
  });

  it("受付中の大会が無ければ (data null) エントリーを問い合わせない", async () => {
    const { calls, supabase } = resolverSupabase(() => ok(null));
    const { result } = renderQueryHook(() =>
      useUnsubmittedEntriesQuery(supabase, "me", [{ team_id: "t1" }]),
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual([]);
    expect(calls.map((c) => c.table)).toEqual(["competitions"]);
  });

  it.each([
    ["userId が無い", undefined, [{ team_id: "t1" }]],
    ["チームが無い", "me", []],
  ])("%s なら取得しない", (_l, userId, teams) => {
    const { calls, supabase } = resolverSupabase(() => ok([]));
    const { result } = renderQueryHook(() => useUnsubmittedEntriesQuery(supabase, userId, teams));
    expect(result.current.fetchStatus).toBe("idle");
    expect(calls).toHaveLength(0);
  });
});
