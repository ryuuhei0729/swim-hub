/**
 * saveStyleRecords — 保存し直しても記録が増えない (B3)
 *
 * 以前は、保存が途中で失敗 (hasError) した後に同じフォームで保存し直すと、前回 INSERT できた
 * 行がもう一度 INSERT されて記録が増え続けた (総点検 2026-11-28 の repro/save/save.ts で
 * A・B の2人を新規保存 → B の split だけ失敗 → 保存し直し、で records が 2 件から 4 件)。
 * 今は画面が createdRecordIds / draftRecordIds を保存をまたいで渡し、作成済みの行は UPDATE、
 * 応答だけ失われた INSERT は主キー重複から UPDATE に切り替える (mobile と同じ)。
 *
 * 行の数を数えるため、records / split_times の中身を持つ小さな偽 DB を使う
 * (呼び出しを記録するだけの supabaseRecordSaveMock では「増えたかどうか」が分からない)。
 */
import { describe, expect, it, vi } from "vitest";
import {
  saveStyleRecords,
  SaveStyleRecordsValidationError,
  type SaveStyleRecordsParams,
} from "../../app/[locale]/(authenticated)/teams/[teamId]/competitions/[competitionId]/records/_client/saveStyleRecords";
import type {
  MemberRecord,
  StyleEntry,
} from "../../app/[locale]/(authenticated)/teams/[teamId]/competitions/[competitionId]/records/_client/buildStyleEntries";

type Row = Record<string, unknown> & { id: string };
type Filter = { kind: "eq" | "in"; column: string; value: unknown };

interface FakeDbOptions {
  /** この user_id の行は RLS で書けない (UPDATE / DELETE は0行、INSERT は違反) */
  rlsBlockedUserIds?: string[];
  /** true を返したら split_times の INSERT を失敗させる */
  failSplitInsert?: (rows: Row[]) => boolean;
  /** true を返したら、records の INSERT はサーバーに届くが応答だけ失われる */
  loseInsertResponse?: (row: Row) => boolean;
}

function createFakeDb(options: FakeDbOptions = {}) {
  const tables: Record<string, Row[]> = { records: [], split_times: [] };
  let seq = 0;
  const blocked = new Set(options.rlsBlockedUserIds ?? []);
  const isBlocked = (row: Row) => blocked.has(row.user_id as string);

  const from = (table: string) => {
    let op: "select" | "insert" | "update" | "delete" = "select";
    let payload: unknown;
    let single = false;
    const filters: Filter[] = [];
    const matches = (row: Row) =>
      filters.every((f) =>
        f.kind === "eq" ? row[f.column] === f.value : (f.value as unknown[]).includes(row[f.column]),
      );

    const run = () => {
      const rows = tables[table] ?? (tables[table] = []);
      if (op === "insert") {
        const inserted = (Array.isArray(payload) ? payload : [payload]) as Row[];
        if (table === "split_times" && options.failSplitInsert?.(inserted)) {
          return { data: null, error: { message: "split insert failed" } };
        }
        if (table === "records" && inserted.some(isBlocked)) {
          return { data: null, error: { code: "42501", message: "new row violates row-level security policy" } };
        }
        for (const row of inserted) {
          if (row.id && rows.some((r) => r.id === row.id)) {
            return {
              data: null,
              error: {
                code: "23505",
                message: 'duplicate key value violates unique constraint "records_pkey"',
              },
            };
          }
        }
        const withIds = inserted.map((row) => ({ ...row, id: row.id ?? `${table}-${++seq}` }));
        rows.push(...withIds);
        if (table === "records" && withIds.some((row) => options.loseInsertResponse?.(row))) {
          return { data: null, error: { message: "network error (response lost)" } };
        }
        return { data: single ? { id: withIds[0]!.id } : withIds, error: null };
      }
      if (op === "update") {
        const hit = rows.filter((row) => matches(row) && !isBlocked(row));
        for (const row of hit) Object.assign(row, payload);
        return { data: hit.map((row) => ({ id: row.id })), error: null };
      }
      if (op === "delete") {
        const hit = rows.filter((row) => matches(row) && !isBlocked(row));
        tables[table] = rows.filter((row) => !hit.includes(row));
        return { data: hit.map((row) => ({ id: row.id })), error: null };
      }
      return { data: rows.filter(matches), error: null };
    };

    const builder = {
      insert(p: unknown) {
        op = "insert";
        payload = p;
        return builder;
      },
      update(p: unknown) {
        op = "update";
        payload = p;
        return builder;
      },
      delete() {
        op = "delete";
        return builder;
      },
      select() {
        return builder;
      },
      eq(column: string, value: unknown) {
        filters.push({ kind: "eq", column, value });
        return builder;
      },
      in(column: string, value: unknown[]) {
        filters.push({ kind: "in", column, value });
        return builder;
      },
      single() {
        single = true;
        return Promise.resolve(run());
      },
      then(onFulfilled?: (v: unknown) => unknown, onRejected?: (e: unknown) => unknown) {
        return Promise.resolve(run()).then(onFulfilled, onRejected);
      },
    };
    return builder;
  };

  return { supabase: { from } as unknown as SaveStyleRecordsParams["supabase"], tables };
}

const STYLES = [{ id: 2, name_jp: "自由形50m", distance: 50 }];

const row = (
  id: string,
  userId: string,
  time: number,
  splits: Array<{ distance: number; splitTime: number }> = [],
  extra: Partial<MemberRecord> = {},
): MemberRecord => ({
  id,
  memberUserId: userId,
  memberName: userId,
  time,
  timeDisplayValue: String(time),
  reactionTime: "",
  isRelaying: false,
  note: "",
  splitTimes: splits.map((st, idx) => ({ id: `${id}-s${idx}`, displayValue: "", ...st })),
  ...extra,
});

const individual = (rows: MemberRecord[]): StyleEntry[] => [
  { id: "2", styleId: 2, styleName: "自由形50m", memberRecords: rows },
];

function setup(fakeOptions: FakeDbOptions = {}) {
  const db = createFakeDb(fakeOptions);
  const relayRecordsApi = {
    replace: vi.fn(
      async (
        _scope: { relayRecordIds: readonly string[] },
        _plans: readonly unknown[],
        _insertedRecordIds: ReadonlyArray<string | null>,
      ) => ({ failed: false }),
    ),
    resolveRelayRecordIdsForRecords: vi.fn(
      async (_recordIds: readonly string[]) => new Set<string>(),
    ),
  };
  // 画面 (RecordStyleDetail) と同じく、保存をまたいで同じ Map を渡し続ける
  const createdRecordIds = new Map<string, string>();
  const draftRecordIds = new Map<string, string>();
  let uuidSeq = 0;
  const save = (
    entries: StyleEntry[],
    existingRecords: SaveStyleRecordsParams["existingRecords"] = [],
    extra: Partial<SaveStyleRecordsParams> = {},
  ) =>
    saveStyleRecords({
      supabase: db.supabase,
      relayRecordsApi,
      competitionId: "comp-1",
      teamId: "team-1",
      poolType: 0,
      entries,
      existingRecords,
      memberGenderByUserId: new Map(),
      styles: STYLES,
      createdRecordIds,
      draftRecordIds,
      generateRecordId: () => `uuid-${++uuidSeq}`,
      ...extra,
    });
  const userIdsOfRecords = () => db.tables.records!.map((r) => r.user_id).sort();
  return { db, save, relayRecordsApi, createdRecordIds, userIdsOfRecords };
}

describe("saveStyleRecords — 保存が途中で失敗した後に保存し直しても記録が増えない", () => {
  it("split_times の INSERT が1件失敗 → 保存し直しても records は2件のまま (以前は4件に増えた)", async () => {
    let failSplitForB = true;
    const { db, save, userIdsOfRecords } = setup({
      failSplitInsert: (rows) =>
        failSplitForB && rows.some((r) => db.tables.records!.find((x) => x.id === r.record_id)?.user_id === "B"),
    });
    const entries = individual([
      row("row-a", "A", 30.1, [{ distance: 25, splitTime: 14.5 }]),
      row("row-b", "B", 31.2, [{ distance: 25, splitTime: 15.0 }]),
    ]);

    const first = await save(entries);
    expect(first.hasError).toBe(true);
    expect(userIdsOfRecords()).toEqual(["A", "B"]);

    failSplitForB = false;
    const second = await save(entries);
    expect(second.hasError).toBe(false);
    expect(userIdsOfRecords()).toEqual(["A", "B"]);
    // split は1行につき1件ずつ (A の split も二重にならない)
    expect(db.tables.split_times!.map((s) => s.split_time).sort()).toEqual([14.5, 15.0]);
  });

  it("INSERT がサーバーには届いたが応答だけ失われた → 保存し直すと主キー重複から UPDATE に切り替わり、1件のまま", async () => {
    let lose = true;
    const { db, save, userIdsOfRecords } = setup({ loseInsertResponse: () => lose });
    const entries = individual([row("row-a", "A", 30.1)]);

    expect((await save(entries)).hasError).toBe(true);
    expect(userIdsOfRecords()).toEqual(["A"]);

    lose = false;
    const changed = individual([row("row-a", "A", 29.9)]);
    expect((await save(changed)).hasError).toBe(false);
    expect(userIdsOfRecords()).toEqual(["A"]);
    expect(db.tables.records![0]!.time).toBe(29.9);
  });

  it("応答だけ失われた INSERT の行をフォームから外して保存すると、サーバーに届いていた行も消す (DB に残さない)", async () => {
    let loseForB = true;
    const { db, save, userIdsOfRecords } = setup({
      loseInsertResponse: (r) => loseForB && r.user_id === "B",
    });

    const first = await save(individual([row("row-a", "A", 30.1), row("row-b", "B", 31.2)]));
    expect(first.hasError).toBe(true);
    // B の行はサーバーには届いている (画面は作成できたか分からない)
    expect(userIdsOfRecords()).toEqual(["A", "B"]);

    loseForB = false;
    const second = await save(individual([row("row-a", "A", 30.1)]));
    expect(second.hasError).toBe(false);
    expect(userIdsOfRecords()).toEqual(["A"]);
    expect(db.tables.records).toHaveLength(1);
  });

  it("届かなかった INSERT の行をフォームから外して保存しても、0行の削除をエラーにしない", async () => {
    let failForB = true;
    const { db, save, userIdsOfRecords } = setup({ rlsBlockedUserIds: [] });
    const original = db.supabase.from.bind(db.supabase);
    (db.supabase as unknown as { from: (t: string) => unknown }).from = (table: string) => {
      const builder = original(table) as unknown as Record<string, (...args: unknown[]) => unknown>;
      if (table !== "records") return builder;
      const insert = builder.insert!.bind(builder);
      builder.insert = (payload: unknown) => {
        if (failForB && (payload as { user_id?: string }).user_id === "B") {
          return {
            select: () => ({
              single: async () => ({ data: null, error: { message: "network error (not delivered)" } }),
            }),
          };
        }
        return insert(payload);
      };
      return builder;
    };

    expect((await save(individual([row("row-a", "A", 30.1), row("row-b", "B", 31.2)]))).hasError).toBe(true);
    expect(userIdsOfRecords()).toEqual(["A"]);

    failForB = false;
    const second = await save(individual([row("row-a", "A", 30.1)]));
    expect(second.hasError).toBe(false);
    expect(userIdsOfRecords()).toEqual(["A"]);
  });

  it("別セッションで消えていた行 (0行 UPDATE → INSERT に切り替え) も、保存し直したときにもう一度 INSERT しない", async () => {
    const { db, save, userIdsOfRecords } = setup();
    // rec-gone は画面を開いた時点では在ったが、保存の直前に別セッションで削除された
    const entries = individual([row("rec-gone", "A", 30.1), row("row-b", "B", 31.0)]);
    const existing = [{ id: "rec-gone", is_relaying: false }];

    await save(entries, existing);
    expect(userIdsOfRecords()).toEqual(["A", "B"]);
    await save(entries, existing);
    expect(userIdsOfRecords()).toEqual(["A", "B"]);
    // 2回目の保存で、存在しない rec-gone を消そうとしてもエラーにしない (もう無いので問題ない)
    expect(db.tables.records!.some((r) => r.id === "rec-gone")).toBe(false);
  });

  it("前回作成できた行をフォームから外して保存し直すと、その行は削除される", async () => {
    let failSplitForB = true;
    const { db, save, userIdsOfRecords } = setup({
      failSplitInsert: (rows) =>
        failSplitForB && rows.some((r) => db.tables.records!.find((x) => x.id === r.record_id)?.user_id === "B"),
    });
    await save(
      individual([row("row-a", "A", 30.1), row("row-b", "B", 31.2, [{ distance: 25, splitTime: 15 }])]),
    );
    failSplitForB = false;

    const result = await save(individual([row("row-b", "B", 31.2, [{ distance: 25, splitTime: 15 }])]));
    expect(result.hasError).toBe(false);
    expect(userIdsOfRecords()).toEqual(["B"]);
  });

  it("リレーで relay_records の差し替えだけ失敗 → 保存し直しても4レグは重複せず、作成済みのレグから辿って差し替える", async () => {
    const { db, save, relayRecordsApi } = setup();
    relayRecordsApi.replace.mockResolvedValueOnce({ failed: true });
    const legs = ["A", "B", "C", "D"].map((userId, idx) =>
      row(`leg-${idx}`, userId, 30 + idx, [], {
        isRelaying: idx > 0,
        relayLegStyleId: 2,
        cumulativeTimeSeconds: [30, 61, 93, 126][idx],
      }),
    );
    const entries: StyleEntry[] = [
      {
        id: "relay-1",
        styleId: 2,
        styleName: "",
        relayEventId: "relay_4x50_free",
        relaySplitTimes: [],
        memberRecords: legs,
      },
    ];

    expect((await save(entries)).hasError).toBe(true);
    expect(db.tables.records).toHaveLength(4);

    expect((await save(entries)).hasError).toBe(false);
    expect(db.tables.records).toHaveLength(4);
    // 2回目は、前回作成したレグの records.id から relay_records を辿る (前回の途中で残った
    // relay_records があれば一緒に置き換わる)
    const resolvedIds = relayRecordsApi.resolveRelayRecordIdsForRecords.mock.calls[1]?.[0] ?? [];
    expect([...resolvedIds].sort()).toEqual(db.tables.records!.map((r) => r.id).sort());
    // 差し替えに渡すレグの records.id も作成済みのもの (null にならない)
    const insertedIds = relayRecordsApi.replace.mock.calls[1]?.[2] ?? [];
    expect(insertedIds.every((id) => id !== null)).toBe(true);
  });
});

describe("saveStyleRecords — RLS で消せない・書けない行", () => {
  it("削除が RLS で0行になったら (行がまだ見える)、保存失敗として知らせる (以前は無言で成功扱い)", async () => {
    const { db, save } = setup({ rlsBlockedUserIds: ["LEFT"] });
    db.tables.records!.push({ id: "rec-left", user_id: "LEFT", style_id: 2 });

    const result = await save(individual([row("row-a", "A", 30.1)]), [
      { id: "rec-left", is_relaying: false },
    ]);
    expect(result.hasError).toBe(true);
    expect(db.tables.records!.some((r) => r.id === "rec-left")).toBe(true);
  });
});

describe("saveStyleRecords — 種目の最後の1件を消す", () => {
  it("保存する行が0件で既存の記録があるとき、確認なしでは何も書き込まず deleteAllNeedsConfirmation を throw する", async () => {
    const { db, save } = setup();
    db.tables.records!.push({ id: "rec-1", user_id: "A", style_id: 2 });

    const error = await save(individual([]), [{ id: "rec-1", is_relaying: false }]).catch((e) => e);
    expect(error).toBeInstanceOf(SaveStyleRecordsValidationError);
    expect((error as SaveStyleRecordsValidationError).code).toBe("deleteAllNeedsConfirmation");
    expect((error as SaveStyleRecordsValidationError).params).toEqual({ count: 1 });
    expect(db.tables.records).toHaveLength(1);
  });

  it("確認で了承したら (allowDeleteAll) その種目の記録を消す。タイムを空にした最後の1件も同じ", async () => {
    const { db, save } = setup();
    db.tables.records!.push({ id: "rec-1", user_id: "A", style_id: 2 });

    const result = await save(individual([row("rec-1", "A", 0)]), [{ id: "rec-1", is_relaying: false }], {
      allowDeleteAll: true,
    });
    expect(result.hasError).toBe(false);
    expect(db.tables.records).toHaveLength(0);
  });

  it("リレーの最後の1組を消すと、relay_records も置き換え (古い行の削除) に回る", async () => {
    const { save, relayRecordsApi } = setup();
    relayRecordsApi.resolveRelayRecordIdsForRecords.mockResolvedValueOnce(new Set(["relay-rec-1"]));
    const emptyGroup: StyleEntry = {
      id: "fresh",
      styleId: 2,
      styleName: "",
      relayEventId: "relay_4x50_free",
      relaySplitTimes: [],
      memberRecords: [0, 1, 2, 3].map((idx) =>
        row(`fresh-${idx}`, "", 0, [], { isRelaying: idx > 0, cumulativeTimeSeconds: 0 }),
      ),
    };
    const existing = [0, 1, 2, 3].map((idx) => ({ id: `leg-${idx}`, is_relaying: idx > 0 }));

    await save([emptyGroup], existing, { allowDeleteAll: true });
    expect(relayRecordsApi.replace).toHaveBeenCalledTimes(1);
    const call = relayRecordsApi.replace.mock.calls[0]!;
    expect(call[0].relayRecordIds).toEqual(["relay-rec-1"]);
    expect(call[1]).toEqual([]);
  });

  it("既存の記録も保存する行も無いときは、従来どおり atLeastOneRecord", async () => {
    const { save } = setup();
    const error = await save(individual([row("row-a", "A", 0)])).catch((e) => e);
    expect((error as SaveStyleRecordsValidationError).code).toBe("atLeastOneRecord");
  });
});

describe("saveStyleRecords — リアクションタイムの範囲", () => {
  it.each(["2.5", "-1.5", "abc", "0.65abc"])(
    "範囲外・数値でない RT (%s) は書き込む前に reactionTimeOutOfRange で止める",
    async (reactionTime) => {
      const { db, save } = setup();
      const error = await save(individual([row("row-a", "A", 30.1, [], { reactionTime })])).catch((e) => e);
      expect((error as SaveStyleRecordsValidationError).code).toBe("reactionTimeOutOfRange");
      expect((error as SaveStyleRecordsValidationError).params).toEqual({ min: -1, max: 2 });
      expect(db.tables.records).toHaveLength(0);
    },
  );

  it("範囲内の RT は小数第2位に丸めて保存する (-1 と 2 は範囲内)", async () => {
    const { db, save } = setup();
    await save(
      individual([
        row("row-a", "A", 30.1, [], { reactionTime: "0.654" }),
        row("row-b", "B", 30.2, [], { reactionTime: "-1" }),
        row("row-c", "C", 30.3, [], { reactionTime: "2" }),
      ]),
    );
    const rtByUser = Object.fromEntries(db.tables.records!.map((r) => [r.user_id, r.reaction_time]));
    expect(rtByUser).toEqual({ A: 0.65, B: -1, C: 2 });
  });
});

// =============================================================================
// Sprint Contract v2 D4 (2026-12-14): 行は残っているのにタイムを空にした既存記録 (保存すると削除される)
//   書き込む前に確認を求める。全員分を消すときの確認 (deleteAllNeedsConfirmation) と 1 つのダイアログにまとめる。
//   (QA が Phase A で決めた形。mobile は teamRecordBulk.deleteAllRecords.test.ts)
//     - 一部の既存記録のタイムが空 → SaveStyleRecordsValidationError("deleteClearedNeedsConfirmation")
//     - 全部消える → 今までどおり "deleteAllNeedsConfirmation" (params.count)
//     - どちらも error.memberNames に、削除される選手名 (行の順・重複なし) を持たせる
//     - 確認のフラグは 1 つ (allowDeleteAll) のまま
// =============================================================================
describe("saveStyleRecords — タイムを空にした既存記録の確認 (v2 D4)", () => {
  const named = (id: string, name: string, time: number) => ({ ...row(id, `u-${id}`, time), memberName: name });

  it("一部の既存記録のタイムを空にして保存すると、何も書かずに確認を求め、削除される選手名を渡す", async () => {
    const { db, save } = setup();
    db.tables.records!.push({ id: "rec-1", user_id: "u-rec-1", style_id: 2 }, { id: "rec-2", user_id: "u-rec-2", style_id: 2 });

    const error = await save(individual([named("rec-1", "佐藤", 0), named("rec-2", "田中", 30.1)]), [
      { id: "rec-1", is_relaying: false },
      { id: "rec-2", is_relaying: false },
    ]).catch((e) => e);

    expect(error).toBeInstanceOf(SaveStyleRecordsValidationError);
    expect((error as SaveStyleRecordsValidationError).code).toBe("deleteClearedNeedsConfirmation");
    expect((error as unknown as { memberNames: string[] }).memberNames).toEqual(["佐藤"]);
    expect(db.tables.records).toHaveLength(2);
  });

  it("確認で了承したら (allowDeleteAll) タイムを空にした記録だけを消し、他は残す", async () => {
    const { db, save } = setup();
    db.tables.records!.push({ id: "rec-1", user_id: "u-rec-1", style_id: 2 }, { id: "rec-2", user_id: "u-rec-2", style_id: 2 });

    const result = await save(
      individual([named("rec-1", "佐藤", 0), named("rec-2", "田中", 30.1)]),
      [
        { id: "rec-1", is_relaying: false },
        { id: "rec-2", is_relaying: false },
      ],
      { allowDeleteAll: true },
    );

    expect(result.hasError).toBe(false);
    expect(db.tables.records!.map((r) => r.id)).toEqual(["rec-2"]);
  });

  it("全員のタイムを空にしたときは deleteAllNeedsConfirmation の 1 つの確認にまとめ、選手名も渡す", async () => {
    const { db, save } = setup();
    db.tables.records!.push({ id: "rec-1", user_id: "u-rec-1", style_id: 2 }, { id: "rec-2", user_id: "u-rec-2", style_id: 2 });

    const error = await save(individual([named("rec-1", "佐藤", 0), named("rec-2", "田中", 0)]), [
      { id: "rec-1", is_relaying: false },
      { id: "rec-2", is_relaying: false },
    ]).catch((e) => e);

    expect((error as SaveStyleRecordsValidationError).code).toBe("deleteAllNeedsConfirmation");
    expect((error as unknown as { memberNames: string[] }).memberNames).toEqual(["佐藤", "田中"]);
    expect(db.tables.records).toHaveLength(2);
  });

  it("新規の行のタイムが空なのは確認しない (今までどおり無視して保存)", async () => {
    const { db, save } = setup();
    db.tables.records!.push({ id: "rec-2", user_id: "u-rec-2", style_id: 2 });

    const result = await save(individual([named("row-new", "鈴木", 0), named("rec-2", "田中", 30.1)]), [
      { id: "rec-2", is_relaying: false },
    ]);

    expect(result.hasError).toBe(false);
    expect(db.tables.records!.map((r) => r.id)).toEqual(["rec-2"]);
  });
});
