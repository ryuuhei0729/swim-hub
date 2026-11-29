import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  fetchTeamPractices,
  TEAM_SCHEDULE_PAST_PAGE_SIZE,
} from "@/hooks/queries/teamPracticeQueries";
import { fetchTeamCompetitions } from "@/hooks/queries/teamCompetitionQueries";
import {
  buildScheduleSupabaseMock,
  competitionRow,
  practiceRow,
} from "@/__tests__/utils/teamScheduleSupabaseMock";

// =============================================================================
// 予定タブ「過去」のページング (OFFSET) で、同じ日付の練習・大会が重複・欠落しないこと
//
// date だけで並べると、同じ日付の行どうしの順序は DB が保証しない (取得のたびに変わりうる)。
// モックも、order() の列で順序が決まらない行は取得のたびに並びを変える。
// 2 つ目の並びキー (id) が無いと、ページをまたいで同じ行が出たり、どのページにも出ない行ができる。
// =============================================================================

const TODAY = "2026-11-29";
const PAGE = TEAM_SCHEDULE_PAST_PAGE_SIZE;

/** 5 日分・1 日 12 件 = 60 件 (午前・午後の練習、一括登録で同じ日が並ぶチームを想定) */
function sameDayRows<T>(make: (id: string, title: string, date: string) => T): T[] {
  const rows: T[] = [];
  for (let day = 1; day <= 5; day++) {
    for (let n = 0; n < 12; n++) {
      const id = `row-${day}-${String(n).padStart(2, "0")}`;
      rows.push(make(id, `予定 ${day}-${n}`, `2026-10-0${day}`));
    }
  }
  return rows;
}

async function readAllPastPages(
  fetchPage: (offset: number) => Promise<Array<{ id: string; date: string }>>,
) {
  const all: Array<{ id: string; date: string }> = [];
  for (let offset = 0; ; offset += PAGE) {
    const page = await fetchPage(offset);
    all.push(...page);
    if (page.length < PAGE) break;
  }
  return all;
}

describe("予定タブ「過去」のページング", () => {
  it("練習: 同じ日付が並んでも、全ページを合わせると全件がちょうど 1 回ずつ出る (新しい日付順)", async () => {
    const rows = sameDayRows(practiceRow);
    const { supabase, state } = buildScheduleSupabaseMock({ practices: rows });

    const all = await readAllPastPages((offset) =>
      fetchTeamPractices(supabase as unknown as SupabaseClient, "team-1", {
        when: "past",
        today: TODAY,
        offset,
        limit: PAGE,
      }),
    );

    expect(all).toHaveLength(rows.length);
    expect(new Set(all.map((p) => p.id)).size).toBe(rows.length);
    // 日付は新しい順のまま
    const dates = all.map((p) => p.date);
    expect([...dates].sort().reverse()).toEqual(dates);
    // 2 つ目の並びキーに id を使っている
    expect(state.calls[0]?.orders).toEqual([
      { column: "date", ascending: false },
      { column: "id", ascending: false },
    ]);
  });

  it("大会: 同じ日付が並んでも、全ページを合わせると全件がちょうど 1 回ずつ出る", async () => {
    const rows = sameDayRows(competitionRow);
    const { supabase } = buildScheduleSupabaseMock({ competitions: rows });

    const all = await readAllPastPages((offset) =>
      fetchTeamCompetitions(supabase as unknown as SupabaseClient, "team-1", {
        when: "past",
        today: TODAY,
        offset,
        limit: PAGE,
      }),
    );

    expect(all).toHaveLength(rows.length);
    expect(new Set(all.map((c) => c.id)).size).toBe(rows.length);
  });

  it("今日以降: 同じ日付の行の並びが、取り直しても変わらない", async () => {
    const rows = sameDayRows((id, title) => practiceRow(id, title, "2026-12-01"));
    const { supabase } = buildScheduleSupabaseMock({ practices: rows });
    const client = supabase as unknown as SupabaseClient;

    const first = await fetchTeamPractices(client, "team-1", { when: "upcoming", today: TODAY });
    const second = await fetchTeamPractices(client, "team-1", { when: "upcoming", today: TODAY });

    expect(second.map((p) => p.id)).toEqual(first.map((p) => p.id));
  });
});
