/**
 * 予定タブ (TeamSchedule) の一覧取得を模した supabase モック。
 *
 * fetchTeamPractices / fetchTeamCompetitions の形だけに対応する:
 *   - 今日以降: from(table).select(...).eq("team_id", id).gte("date", today)
 *                 .order("date", asc).order("id", asc)
 *   - 過去    : from(table).select(...).eq("team_id", id).lt("date", today)
 *                 .order("date", desc).order("id", desc).range(from, to)
 *   - 1 件    : from(table).select(...).eq("team_id", id).eq("id", rowId).maybeSingle()
 *                 (外から予定の詳細を開くとき。fetchTeam*ById)
 * 行は日付で振り分け・並べ替え・切り出しを実際に行う。並べ替えは渡された order() の列で行い、
 * それでも順序が決まらない行 (同じ日付で id を並びに含めない等) は、実際の DB と同じく
 * 取得のたびに順序が変わる (OFFSET のページングで重複・欠落が出ることをテストで再現できる)。
 * `nextList` に関数を入れると、次の取得 1 回の結果をテストから制御できる (保留・失敗)。
 */
import { vi } from "vitest";

export type ScheduleTable = "practices" | "competitions";
export type ScheduleWhen = "upcoming" | "past";

export interface ScheduleMockRow {
  id: string;
  date: string;
  [key: string]: unknown;
}

export type ScheduleListResult = { data: ScheduleMockRow[] | null; error: unknown };

export interface ScheduleOrder {
  column: string;
  ascending: boolean;
}

export interface ScheduleListCall {
  table: ScheduleTable;
  when: ScheduleWhen;
  today: string;
  from?: number;
  to?: number;
  orders?: ScheduleOrder[];
}

/** 取得ごとに変わる同点の並び (決まった乱数: 文字列と取得回数のハッシュ) */
function tieBreakKey(id: string, salt: number): number {
  const text = `${salt}:${id}`;
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  // 末尾の 1 文字の違いも全体に散らす (murmur3 の fmix32)
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x85ebca6b);
  hash ^= hash >>> 13;
  hash = Math.imul(hash, 0xc2b2ae35);
  hash ^= hash >>> 16;
  return hash >>> 0;
}

export function buildScheduleSupabaseMock(initial: {
  practices?: ScheduleMockRow[];
  competitions?: ScheduleMockRow[];
}) {
  const state = {
    rows: {
      practices: initial.practices ?? [],
      competitions: initial.competitions ?? [],
    } as Record<ScheduleTable, ScheduleMockRow[]>,
    calls: [] as ScheduleListCall[],
    /** 1 件取得 (fetchTeam*ById) の呼び出し */
    byIdCalls: [] as { table: ScheduleTable; teamId: string; id: string }[],
    nextList: null as null | ((call: ScheduleListCall) => Promise<ScheduleListResult> | null),
  };

  const resolve = (call: ScheduleListCall): Promise<ScheduleListResult> => {
    state.calls.push(call);
    const override = state.nextList?.(call);
    if (override) {
      state.nextList = null;
      return override;
    }
    const orders = call.orders ?? [];
    const salt = state.calls.length;
    const rows = state.rows[call.table]
      .filter((row) => (call.when === "upcoming" ? row.date >= call.today : row.date < call.today))
      .sort((a, b) => {
        for (const { column, ascending } of orders) {
          const diff = String(a[column] ?? "").localeCompare(String(b[column] ?? ""));
          if (diff !== 0) return ascending ? diff : -diff;
        }
        return tieBreakKey(a.id, salt) - tieBreakKey(b.id, salt);
      });
    const data =
      call.from !== undefined && call.to !== undefined ? rows.slice(call.from, call.to + 1) : rows;
    return Promise.resolve({ data, error: null });
  };

  /** 今日以降: order() を何回でも連ね、await されたときに取得する */
  const upcomingBuilder = (table: ScheduleTable, today: string, orders: ScheduleOrder[]) => ({
    order: (column: string, options?: { ascending?: boolean }) =>
      upcomingBuilder(table, today, [...orders, { column, ascending: options?.ascending ?? true }]),
    then: <R1 = ScheduleListResult, R2 = never>(
      onFulfilled?: ((value: ScheduleListResult) => R1 | PromiseLike<R1>) | null,
      onRejected?: ((reason: unknown) => R2 | PromiseLike<R2>) | null,
    ) => resolve({ table, when: "upcoming", today, orders }).then(onFulfilled, onRejected),
  });

  /** 過去: order() を何回でも連ね、range() で取得する */
  const pastBuilder = (table: ScheduleTable, today: string, orders: ScheduleOrder[]) => ({
    order: (column: string, options?: { ascending?: boolean }) =>
      pastBuilder(table, today, [...orders, { column, ascending: options?.ascending ?? true }]),
    range: (start: number, end: number) =>
      resolve({ table, when: "past", today, from: start, to: end, orders }),
  });

  const from = vi.fn((table: ScheduleTable) => ({
    select: () => ({
      eq: (_teamColumn: string, teamId: string) => ({
        eq: (_idColumn: string, id: string) => ({
          maybeSingle: () => {
            state.byIdCalls.push({ table, teamId, id });
            const row = state.rows[table].find((candidate) => candidate.id === id) ?? null;
            return Promise.resolve({ data: row, error: null });
          },
        }),
        gte: (_column: string, today: string) => upcomingBuilder(table, today, []),
        lt: (_column: string, today: string) => pastBuilder(table, today, []),
      }),
    }),
  }));

  return { supabase: { from }, state };
}

export function practiceRow(id: string, title: string, date: string): ScheduleMockRow {
  return {
    id,
    user_id: "member-1",
    date,
    title,
    place: null,
    note: null,
    created_at: `${date}T00:00:00Z`,
    created_by: "member-1",
    practice_logs: [],
  };
}

export function competitionRow(id: string, title: string, date: string): ScheduleMockRow {
  return {
    id,
    user_id: "admin-1",
    team_id: "team-1",
    title,
    date,
    end_date: null,
    place: "市民プール",
    pool_type: 0,
    entry_status: null,
    note: null,
    created_at: `${date}T00:00:00Z`,
    created_by: "admin-1",
    entries: [],
  };
}
