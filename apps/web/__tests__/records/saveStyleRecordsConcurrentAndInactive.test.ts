/**
 * saveStyleRecords (web) — 同じ人・同じ種目の記録を2件にしない / 除名した人の記録で保存全体を失敗させない
 * (Sprint Contract fix5 D5 / OPS-32・OPS-44。mobile は apps/mobile/screens/__tests__/teamRecordBulk.concurrentAndInactiveMember.test.tsx)
 *
 * OPS-32: 管理者が種目詳細を開いた後に C が同じ種目の記録を保存し、管理者が C の行 (エントリー由来) にタイムを入れて
 *   保存すると、C の記録が2件になっていた。書き込みの直前に同じ人・同じ種目の既存記録を取り直し、あれば UPDATE する。
 * OPS-44: 除名した F の記録がフォームに残っていると、F の UPDATE が RLS で0件 → INSERT が 42501 → hasError になり、
 *   D の更新も失敗扱いになっていた。非 active の利用者の記録は保存の対象から外す (F の記録には触らない)。
 *
 * DB は表の中身を持つ偽物 (@apps/shared/__tests__/helpers/inMemorySupabase)。active の判定は team_memberships を読む。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createInMemorySupabase, type Row } from "@apps/shared/__tests__/helpers/inMemorySupabase";
import { saveStyleRecords } from "../../app/[locale]/(authenticated)/teams/[teamId]/competitions/[competitionId]/records/_client/saveStyleRecords";
import type {
  MemberRecord,
  StyleEntry,
} from "../../app/[locale]/(authenticated)/teams/[teamId]/competitions/[competitionId]/records/_client/buildStyleEntries";

const COMP = "comp-1";
const TEAM = "team-1";
const STYLES = [{ id: 2, name_jp: "50m自由形", distance: 50 }];

function memberRecord(id: string, userId: string, name: string, time: number): MemberRecord {
  return {
    id,
    memberUserId: userId,
    memberName: name,
    time,
    timeDisplayValue: time > 0 ? String(time) : "",
    reactionTime: "",
    isRelaying: false,
    note: "",
    splitTimes: [],
  };
}

function styleEntry(records: MemberRecord[]): StyleEntry {
  return { id: "style-2", styleId: 2, styleName: "50m自由形", memberRecords: records };
}

function recordRow(id: string, userId: string, time: number, extra: Row = {}): Row {
  return {
    id,
    competition_id: COMP,
    team_id: TEAM,
    user_id: userId,
    style_id: 2,
    time,
    is_relaying: false,
    note: null,
    pool_type: 0,
    reaction_time: null,
    video_path: null,
    created_at: "2026-12-16T10:00:00+09:00",
    ...extra,
  };
}

function membership(userId: string, isActive: boolean): Row {
  return { team_id: TEAM, user_id: userId, role: "user", is_active: isActive, status: "approved" };
}

function makeDb(tables: { records: Row[]; team_memberships: Row[]; relay_records?: Row[]; relay_record_legs?: Row[]; split_times?: Row[] }) {
  const active = () =>
    new Set(tables.team_memberships.filter((m) => m.team_id === TEAM && m.is_active === true).map((m) => m.user_id));
  const db = createInMemorySupabase({
    tables: { relay_records: [], relay_record_legs: [], split_times: [], ...tables },
    policies: {
      records: {
        updatable: (r) => active().has(r.user_id),
        checkUpdate: (next) => active().has(next.user_id),
        checkInsert: (row) => active().has(row.user_id),
      },
    },
  });
  return { db, tables };
}

function save(db: ReturnType<typeof createInMemorySupabase>, entries: StyleEntry[], existingRecordIds: string[]) {
  let seq = 0;
  return saveStyleRecords({
    supabase: db as unknown as SupabaseClient,
    relayRecordsApi: {
      replace: vi.fn(async () => ({ failed: false })),
      resolveRelayRecordIdsForRecords: vi.fn(async () => new Set<string>()),
    } as never,
    competitionId: COMP,
    teamId: TEAM,
    poolType: 0,
    entries,
    existingRecords: existingRecordIds.map((id) => ({ id, is_relaying: false })),
    memberGenderByUserId: new Map(),
    styles: STYLES,
    generateRecordId: () => `client-record-${++seq}`,
  });
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("OPS-32 (web): 開いた後に本人が作った同じ種目の記録があれば、2件目を作らずに更新する", () => {
  it("管理者が C のエントリー由来の行にタイムを入れて保存すると、C の記録は1件のままで管理者のタイムになる", async () => {
    const { db, tables } = makeDb({
      records: [recordRow("rec-d", "user-d", 33.0), recordRow("rec-c", "user-c", 31.0, { created_at: "2026-12-17T09:00:00+09:00" })],
      team_memberships: [membership("user-c", true), membership("user-d", true)],
    });

    const result = await save(
      db,
      [styleEntry([memberRecord("entry-c", "user-c", "C", 30.0), memberRecord("rec-d", "user-d", "D", 33.0)])],
      ["rec-d"],
    );

    expect(result.hasError).toBe(false);
    const cRecords = tables.records.filter((r) => r.user_id === "user-c" && r.style_id === 2);
    expect(cRecords.map((r) => [r.id, r.time])).toEqual([["rec-c", 30.0]]);
    expect(result.savedRecordIdByRowId.get("entry-c")).toBe("rec-c");
  });

  it("C の記録が無ければ今までどおり新しく作る", async () => {
    const { db, tables } = makeDb({
      records: [recordRow("rec-d", "user-d", 33.0)],
      team_memberships: [membership("user-c", true), membership("user-d", true)],
    });

    const result = await save(
      db,
      [styleEntry([memberRecord("entry-c", "user-c", "C", 30.0), memberRecord("rec-d", "user-d", "D", 33.0)])],
      ["rec-d"],
    );

    expect(result.hasError).toBe(false);
    expect(tables.records.filter((r) => r.user_id === "user-c" && r.style_id === 2).map((r) => r.time)).toEqual([30.0]);
  });

  it("取り直しで見つける記録は、同じ大会・同じ種目・同じ人のものだけ", async () => {
    const { db, tables } = makeDb({
      records: [
        recordRow("rec-c-other-comp", "user-c", 29.0, { competition_id: "comp-other" }),
        recordRow("rec-c-other-style", "user-c", 65.0, { style_id: 3 }),
      ],
      team_memberships: [membership("user-c", true)],
    });

    const result = await save(db, [styleEntry([memberRecord("entry-c", "user-c", "C", 30.0)])], []);

    expect(result.hasError).toBe(false);
    expect(tables.records.find((r) => r.id === "rec-c-other-comp")?.time).toBe(29.0);
    expect(tables.records.find((r) => r.id === "rec-c-other-style")?.time).toBe(65.0);
    expect(tables.records.filter((r) => r.user_id === "user-c" && r.style_id === 2 && r.competition_id === COMP)).toHaveLength(1);
  });
});

describe("OPS-44 (web): 除名した人の記録がある種目でも、ほかの人の更新はエラーにならない", () => {
  it("F (除名済み) の記録がフォームに残っていても、D のタイムを直して保存するとエラーにならず、F の記録は変わらない", async () => {
    const { db, tables } = makeDb({
      records: [recordRow("rec-f", "user-f", 35.0), recordRow("rec-d", "user-d", 33.0)],
      team_memberships: [membership("user-f", false), membership("user-d", true)],
    });

    const result = await save(
      db,
      [styleEntry([memberRecord("rec-f", "user-f", "Unknown", 35.0), memberRecord("rec-d", "user-d", "D", 32.5)])],
      ["rec-f", "rec-d"],
    );

    expect(result.hasError).toBe(false);
    expect(tables.records.find((r) => r.id === "rec-d")?.time).toBe(32.5);
    expect(tables.records.filter((r) => r.user_id === "user-f").map((r) => [r.id, r.time])).toEqual([["rec-f", 35.0]]);
  });

  it("F の行をフォームから外して保存しても (既存記録の範囲には入っている)、F の記録は削除されない", async () => {
    const { db, tables } = makeDb({
      records: [recordRow("rec-f", "user-f", 35.0), recordRow("rec-d", "user-d", 33.0)],
      team_memberships: [membership("user-f", false), membership("user-d", true)],
    });

    const result = await save(db, [styleEntry([memberRecord("rec-d", "user-d", "D", 32.5)])], ["rec-f", "rec-d"]);

    expect(result.hasError).toBe(false);
    expect(tables.records.find((r) => r.id === "rec-f")?.time).toBe(35.0);
    expect(tables.records.find((r) => r.id === "rec-d")?.time).toBe(32.5);
  });
});

// =============================================================================
// reviewer 指摘 (2026-12-17): 取り直しで割り当ててよいのは「同じ人・同じ大会・同じ種目の、このチームの個人の記録」だけ
// =============================================================================
describe("OPS-32 (web): 取り直しで割り当てない記録", () => {
  it("D のリレーの脚の記録 (relay_record_legs にある 27.5) があっても、D の 50m自由形 (個人) の新規行 26.0 は新しい記録として作る", async () => {
    const { db, tables } = makeDb({
      records: [recordRow("leg-D", "user-d", 27.5, { is_relaying: true })],
      team_memberships: [membership("user-d", true)],
      relay_records: [{ id: "relay-1", team_id: TEAM, competition_id: COMP, total_time: 110.0 }],
      relay_record_legs: [{ id: "leg-row-1", relay_record_id: "relay-1", record_id: "leg-D", leg_index: 0, user_id: "user-d" }],
    });

    const result = await save(db, [styleEntry([memberRecord("row-d", "user-d", "D", 26.0)])], []);

    expect(result.hasError).toBe(false);
    const leg = tables.records.find((r) => r.id === "leg-D");
    expect([leg?.time, leg?.is_relaying]).toEqual([27.5, true]);
    const individual = tables.records.filter((r) => r.user_id === "user-d" && r.id !== "leg-D");
    expect(individual.map((r) => [r.time, r.is_relaying])).toEqual([[26.0, false]]);
  });

  it("D の同じ大会・同じ種目でも team_id が NULL の本人の記録は割り当てず、チームの記録を新しく作る", async () => {
    const { db, tables } = makeDb({
      records: [recordRow("rec-d-personal", "user-d", 27.0, { team_id: null })],
      team_memberships: [membership("user-d", true)],
    });

    const result = await save(db, [styleEntry([memberRecord("row-d", "user-d", "D", 26.0)])], []);

    expect(result.hasError).toBe(false);
    expect(tables.records.find((r) => r.id === "rec-d-personal")?.time).toBe(27.0);
    expect(tables.records.find((r) => r.id === "rec-d-personal")?.team_id).toBeNull();
    const teamRecords = tables.records.filter((r) => r.user_id === "user-d" && r.team_id === TEAM);
    expect(teamRecords.map((r) => r.time)).toEqual([26.0]);
  });
});

// =============================================================================
// 2026-12-17 追加: 取り直しで既存の記録に割り当てたとき、フォームの行にスプリットがあるときだけ置き換え、無ければ既存を残す
// =============================================================================
describe("OPS-32: 割り当てた既存の記録のスプリット", () => {
  it("フォームの行にスプリットが無ければ、割り当てた記録 (本人が入れた) のスプリットを消さない", async () => {
    const { db, tables } = makeDb({
      records: [recordRow("rec-c", "user-c", 31.0)],
      team_memberships: [membership("user-c", true)],
      split_times: [{ id: "s-own", record_id: "rec-c", distance: 25, split_time: 15.2 }],
    });

    const result = await save(db, [styleEntry([memberRecord("entry-c", "user-c", "C", 30.0)])], []);

    expect(result.hasError).toBe(false);
    expect(tables.records.find((r) => r.id === "rec-c")?.time).toBe(30.0);
    expect((tables.split_times as Row[]).filter((st) => st.record_id === "rec-c").map((st) => st.split_time)).toEqual([15.2]);
  });

  it("フォームの行にスプリットがあれば、割り当てた記録のスプリットを置き換える", async () => {
    const { db, tables } = makeDb({
      records: [recordRow("rec-c", "user-c", 31.0)],
      team_memberships: [membership("user-c", true)],
      split_times: [{ id: "s-own", record_id: "rec-c", distance: 25, split_time: 15.2 }],
    });

    const row = { ...memberRecord("entry-c", "user-c", "C", 30.0), splitTimes: [{ id: "s-new", distance: 25, splitTime: 14.0, displayValue: "14.00" }] };
    const result = await save(db, [styleEntry([row])], []);

    expect(result.hasError).toBe(false);
    expect((tables.split_times as Row[]).filter((st) => st.record_id === "rec-c").map((st) => st.split_time)).toEqual([14.0]);
  });
});
