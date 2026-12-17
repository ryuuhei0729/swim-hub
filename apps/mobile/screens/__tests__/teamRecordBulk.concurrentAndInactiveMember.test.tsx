// =============================================================================
// teamRecordBulk.concurrentAndInactiveMember.test.tsx
// チーム大会記録の代理入力の保存 (Sprint Contract fix5 D5 / OPS-32・OPS-44、mobile)
// =============================================================================
//
// OPS-32: 管理者が種目詳細を開いた後に C が同じ種目の記録を保存し、管理者が C の行 (エントリー由来の行) に
//   タイムを入れて保存すると、C の記録が2件になっていた。保存は「書き込みの直前に、同じ人・同じ種目の既存記録を
//   取り直し、あればその記録を UPDATE する」(2件目を作らない。後勝ち)。
// OPS-44: F を除名した後、F の記録がある種目で D のタイムを直して保存すると、F の記録の UPDATE が RLS で0件 →
//   INSERT に切り替わって 42501 になり、保存全体がエラーになっていた。非 active の利用者の記録は
//   フォームと保存の対象から外す (F の記録には触らない。D の更新は通る)。
//
// DB は表の中身を持つ偽物 (@apps/shared/__tests__/helpers/inMemorySupabase) で模す。問い合わせの形は実装に任せ、
// 表の最終状態と戻り値だけを見る。records の RLS は「対象の user_id がチームの現役メンバーであること」を
// UPDATE (対象にできるか) と INSERT (WITH CHECK) で模す。active の判定は team_memberships (team_id, is_active) を読む。

import { describe, expect, it, vi, beforeEach } from "vitest";
import { createInMemorySupabase, type Row } from "@apps/shared/__tests__/helpers/inMemorySupabase";
import { saveStyleRecords } from "../teamRecordBulk/saveStyleRecords";
import { loadTeamRecordCompetitionData } from "../teamRecordBulk/loadTeamRecordData";
import type { MemberRecord, StyleEntry, StyleLookup } from "../teamRecordBulk/buildStyleEntries";

const COMP = "comp-1";
const TEAM = "team-1";
const STYLES: StyleLookup[] = [{ id: 2, name_jp: "50m自由形", distance: 50 }];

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
    video_thumbnail_path: null,
    created_at: "2026-12-16T10:00:00+09:00",
    split_times: [],
    users: { id: userId, name: userId },
    ...extra,
  };
}

function membership(userId: string, isActive: boolean): Row {
  return { team_id: TEAM, user_id: userId, role: "user", is_active: isActive, status: "approved" };
}

function makeDb(tables: { records: Row[]; team_memberships: Row[]; relay_records?: Row[]; relay_record_legs?: Row[]; split_times?: Row[] }) {
  const activeUserIds = () =>
    new Set(tables.team_memberships.filter((m) => m.team_id === TEAM && m.is_active === true).map((m) => m.user_id));
  const db = createInMemorySupabase({
    tables: {
      relay_records: [],
      relay_record_legs: [],
      split_times: [],
      ...tables,
      competitions: [{ id: COMP, team_id: TEAM, title: "冬季記録会", pool_type: 0 }],
      entries: [],
      styles: STYLES.map((s) => ({ ...s, name: s.name_jp, style: "Fr" })),
    },
    policies: {
      records: {
        updatable: (r) => activeUserIds().has(r.user_id),
        checkUpdate: (next) => activeUserIds().has(next.user_id),
        checkInsert: (row) => activeUserIds().has(row.user_id),
      },
    },
  });
  return { db, tables };
}

function save(db: ReturnType<typeof createInMemorySupabase>, entries: StyleEntry[], existingRecordIds: string[]) {
  let seq = 0;
  return saveStyleRecords({
    supabase: db as never,
    competitionId: COMP,
    teamId: TEAM,
    poolType: 0,
    entries,
    existingRecordIds: new Set(existingRecordIds),
    existingRelayRecordIds: new Set(),
    memberGenderByUserId: new Map(),
    styles: STYLES,
    isPremium: false,
    getAccessToken: async () => null,
    generateRecordId: () => `client-record-${++seq}`,
  });
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("OPS-32: 開いた後に本人が作った同じ種目の記録があれば、2件目を作らずに更新する", () => {
  it("管理者が C のエントリー由来の行にタイムを入れて保存すると、C の記録は1件のままで管理者のタイムになる", async () => {
    // 管理者が開いた時点: C の記録は無い (C の行はエントリー由来 = entries.id)。D の記録 rec-d はある
    // 保存の直前: C が自分で同じ種目の記録 rec-c (31.00) を作っている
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
  });

  it("C の記録が無ければ今までどおり新しく作る (取り直しても何も無い)", async () => {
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
    const cRecords = tables.records.filter((r) => r.user_id === "user-c" && r.style_id === 2);
    expect(cRecords).toHaveLength(1);
    expect(cRecords[0]?.time).toBe(30.0);
  });

  it("取り直しで見つけた記録は別の大会・別の種目のものを使わない (同じ大会・同じ種目・同じ人だけ)", async () => {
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

describe("OPS-44: 除名した人の記録がある種目でも、ほかの人の更新はエラーにならない", () => {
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

  it("種目詳細のデータを読み込むと、除名した F の記録はフォームの行に入らない (D の行は入る)", async () => {
    const { db } = makeDb({
      records: [recordRow("rec-f", "user-f", 35.0), recordRow("rec-d", "user-d", 33.0)],
      team_memberships: [membership("user-f", false), membership("user-d", true)],
    });

    const data = await loadTeamRecordCompetitionData({
      supabase: db as never,
      competitionId: COMP,
      teamId: TEAM,
      competitionFetchFailedMessage: "大会を読み込めませんでした",
      unknownUserLabel: "Unknown",
    });

    const rowUserIds = data.styleEntries.flatMap((e) => e.memberRecords.map((mr) => mr.memberUserId));
    expect(rowUserIds).toContain("user-d");
    expect(rowUserIds).not.toContain("user-f");
  });

  it("読み込んだ F の記録をフォームから外して保存しても、F の記録は削除されない", async () => {
    const { db, tables } = makeDb({
      records: [recordRow("rec-f", "user-f", 35.0), recordRow("rec-d", "user-d", 33.0)],
      team_memberships: [membership("user-f", false), membership("user-d", true)],
    });
    const data = await loadTeamRecordCompetitionData({
      supabase: db as never,
      competitionId: COMP,
      teamId: TEAM,
      competitionFetchFailedMessage: "大会を読み込めませんでした",
      unknownUserLabel: "Unknown",
    });
    const entries = data.styleEntries.filter((e) => e.styleId === 2);
    const edited = entries.map((e) => ({
      ...e,
      memberRecords: e.memberRecords.map((mr) => (mr.memberUserId === "user-d" ? { ...mr, time: 32.5, timeDisplayValue: "32.5" } : mr)),
    }));
    const scoped = new Set<string>();
    const rowIds = new Set(edited.flatMap((e) => e.memberRecords.map((mr) => mr.id)));
    for (const r of data.existingRecords) if (rowIds.has(r.id)) scoped.add(r.id);

    const result = await save(db, edited, [...scoped]);

    expect(result.hasError).toBe(false);
    expect(tables.records.find((r) => r.id === "rec-d")?.time).toBe(32.5);
    expect(tables.records.find((r) => r.id === "rec-f")?.time).toBe(35.0);
  });
});

// =============================================================================
// reviewer 指摘 (2026-12-17): 取り直しで割り当ててよいのは「同じ人・同じ大会・同じ種目の、このチームの個人の記録」だけ
// =============================================================================
describe("OPS-32: 取り直しで割り当てない記録", () => {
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
