// =============================================================================
// teamRecordBulk.deleteAllRecords.test.ts
// 既存の記録がある種目を0件で保存する (= その種目の記録の全削除) を、確認付きで許す
// =============================================================================
//
// 背景: 保存が種目単位になってから、0件の保存は「少なくとも1つの記録を入力してください」で
// 止まり、種目の最後の1件 (リレーは最後の1組) を消せなくなっていた。管理者が他人の
// チーム大会記録を消す手段はこの画面しか無い。
//
//   1. 既存の記録が無い種目で0件なら、これまでどおり atLeastOneRecord
//   2. 既存の記録がある種目で0件なら、何も書かずに confirmDeleteAll (確認待ち) を投げる
//   3. 確認済み (confirmedDeleteAll) なら、その種目の既存の記録とスプリットを全部消す
//   4. リレーは relay_records も消す

import { describe, expect, it } from "vitest";
import {
  saveStyleRecords,
  SaveStyleRecordsValidationError,
} from "../teamRecordBulk/saveStyleRecords";
import type { StyleEntry, StyleLookup } from "../teamRecordBulk/buildStyleEntries";
import { buildRecordSaveSupabaseMock, type RecordSaveSupabaseMock } from "./supabaseRecordSaveMock";

const STYLES: StyleLookup[] = [{ id: 2, name_jp: "自由形50m", distance: 50 }];

/** 選手を全員外した (または全員のタイムを空にした) 個人種目 */
const EMPTY_ENTRY: StyleEntry = {
  id: "entry-style",
  styleId: 2,
  styleName: "自由形50m",
  memberRecords: [],
};

function runSave(
  fake: RecordSaveSupabaseMock,
  options: {
    existingRecordIds?: Set<string>;
    existingRelayRecordIds?: Set<string>;
    confirmedDeleteAll?: boolean;
    entries?: StyleEntry[];
  } = {},
) {
  return saveStyleRecords({
    supabase: fake.supabase as never,
    competitionId: "comp-1",
    teamId: "team-1",
    poolType: 0,
    entries: options.entries ?? [EMPTY_ENTRY],
    existingRecordIds: options.existingRecordIds ?? new Set(),
    existingRelayRecordIds: options.existingRelayRecordIds ?? new Set(),
    memberGenderByUserId: new Map(),
    styles: STYLES,
    isPremium: false,
    getAccessToken: async () => null,
    confirmedDeleteAll: options.confirmedDeleteAll,
  });
}

/**
 * 書き込み (insert / update / delete) の操作だけ。確認待ちで「何も書かない」ことを見るのに使う。
 * 読み取り (fix5 OPS-44 の team_memberships の確認など) は数えない
 */
function writeOperations(fake: RecordSaveSupabaseMock) {
  return fake.operations.filter((op) => op.op !== "select");
}

async function captureValidationCode(promise: Promise<unknown>): Promise<string | null> {
  try {
    await promise;
    return null;
  } catch (err) {
    if (err instanceof SaveStyleRecordsValidationError) return err.code;
    throw err;
  }
}

describe("種目の記録を0件で保存する", () => {
  it("既存の記録が無い種目なら、これまでどおり「少なくとも1つ」で止める", async () => {
    const fake = buildRecordSaveSupabaseMock();

    expect(await captureValidationCode(runSave(fake))).toBe("atLeastOneRecord");
    expect(writeOperations(fake)).toHaveLength(0);
  });

  it("既存の記録がある種目なら、何も書かずに確認を求める (confirmDeleteAll)", async () => {
    const fake = buildRecordSaveSupabaseMock();

    const code = await captureValidationCode(
      runSave(fake, { existingRecordIds: new Set(["rec-1", "rec-2"]) }),
    );

    expect(code).toBe("confirmDeleteAll");
    expect(writeOperations(fake)).toHaveLength(0);
  });

  it("確認済みなら、その種目の既存の記録とスプリットを全部消す", async () => {
    const fake = buildRecordSaveSupabaseMock();

    const result = await runSave(fake, {
      existingRecordIds: new Set(["rec-1", "rec-2"]),
      confirmedDeleteAll: true,
    });

    expect(result.hasError).toBe(false);
    const deletedRecordIds = fake.inCalls.find(
      (c) => c.table === "records" && c.op === "delete",
    )?.values;
    expect(new Set(deletedRecordIds)).toEqual(new Set(["rec-1", "rec-2"]));
    const deletedSplitRecordIds = fake.inCalls.find(
      (c) => c.table === "split_times" && c.op === "delete",
    )?.values;
    expect(new Set(deletedSplitRecordIds)).toEqual(new Set(["rec-1", "rec-2"]));
    expect(fake.insertCalls.filter((c) => c.table === "records")).toHaveLength(0);
  });

  it("リレーで最後の組を空にして確認済みで保存すると、relay_records も消す", async () => {
    const fake = buildRecordSaveSupabaseMock();
    const relayEntry: StyleEntry = {
      id: "relay-group-1",
      styleId: 2,
      styleName: "4×50mフリーリレー",
      relayEventId: "fr_4x50",
      memberRecords: [],
      relaySplitTimes: [],
    } as unknown as StyleEntry;

    const code = await captureValidationCode(
      runSave(fake, {
        entries: [relayEntry],
        existingRecordIds: new Set(["leg-1", "leg-2", "leg-3", "leg-4"]),
        existingRelayRecordIds: new Set(["relay-1"]),
      }),
    );
    expect(code).toBe("confirmDeleteAll");

    const confirmed = buildRecordSaveSupabaseMock();
    const result = await runSave(confirmed, {
      entries: [relayEntry],
      existingRecordIds: new Set(["leg-1", "leg-2", "leg-3", "leg-4"]),
      existingRelayRecordIds: new Set(["relay-1"]),
      confirmedDeleteAll: true,
    });
    expect(result.hasError).toBe(false);
    expect(
      confirmed.operations.some((op) => op.table === "relay_records" && op.op === "delete"),
    ).toBe(true);
  });
});

// =============================================================================
// Sprint Contract v2 D4 (2026-12-14): 行は残っているのにタイムを空にした既存記録
//   保存すると削除されるので、書き込む前に確認を求める。全員分を消すときの確認と 1 つのダイアログにまとめる。
//   (QA が Phase A で決めた形)
//     - 一部の既存記録のタイムが空 → SaveStyleRecordsValidationError("confirmDeleteCleared")
//     - 全員のタイムが空 (= 種目の全削除) → 今までどおり "confirmDeleteAll"
//     - どちらも error.memberNames に、削除される選手名 (行の順・重複なし) を持たせる。
//       画面は summarizeNamesForConfirm (shared) で「5 名 + ほか N 名」にして出す
//     - 確認済み (confirmedDeleteAll: true。1 つのダイアログなので確認のフラグも 1 つ) なら保存し、空にした記録を消す
//   リレー (総合タイムを空にした組) は Developer の実装に合わせて後で足す。
// =============================================================================
describe("タイムを空にした既存記録の確認 (v2 D4)", () => {
  const memberRecord = (id: string, memberName: string, time: number) => ({
    id,
    memberUserId: `user-${id}`,
    memberName,
    time,
    timeDisplayValue: time > 0 ? String(time) : "",
    reactionTime: "",
    isRelaying: false,
    note: "",
    splitTimes: [],
  });

  async function captureValidationError(promise: Promise<unknown>) {
    try {
      await promise;
      return null;
    } catch (err) {
      if (err instanceof SaveStyleRecordsValidationError) return err;
      throw err;
    }
  }

  it("一部の既存記録のタイムを空にして保存すると、何も書かずに確認を求め、削除される選手名を渡す", async () => {
    const fake = buildRecordSaveSupabaseMock();
    const entry: StyleEntry = {
      ...EMPTY_ENTRY,
      memberRecords: [memberRecord("rec-1", "佐藤", 0), memberRecord("rec-2", "田中", 30.12)],
    };

    const err = await captureValidationError(
      runSave(fake, { entries: [entry], existingRecordIds: new Set(["rec-1", "rec-2"]) }),
    );

    expect(err?.code).toBe("confirmDeleteCleared");
    expect((err as unknown as { memberNames: string[] }).memberNames).toEqual(["佐藤"]);
    expect(writeOperations(fake)).toHaveLength(0);
  });

  it("確認済みなら保存し、タイムを空にした記録だけを消して、他は更新する", async () => {
    const fake = buildRecordSaveSupabaseMock();
    const entry: StyleEntry = {
      ...EMPTY_ENTRY,
      memberRecords: [memberRecord("rec-1", "佐藤", 0), memberRecord("rec-2", "田中", 30.12)],
    };

    const result = await runSave(fake, {
      entries: [entry],
      existingRecordIds: new Set(["rec-1", "rec-2"]),
      confirmedDeleteAll: true,
    });

    expect(result.hasError).toBe(false);
    const deleted = fake.inCalls.find((c) => c.table === "records" && c.op === "delete")?.values;
    expect(deleted).toEqual(["rec-1"]);
    expect(fake.updateCalls.filter((c) => c.table === "records").map((c) => c.eq)).toEqual([
      [{ column: "id", value: "rec-2" }],
    ]);
  });

  it("全員のタイムを空にしたとき (種目の全削除) は confirmDeleteAll の 1 つの確認にまとめ、選手名も渡す", async () => {
    const fake = buildRecordSaveSupabaseMock();
    const entry: StyleEntry = {
      ...EMPTY_ENTRY,
      memberRecords: [memberRecord("rec-1", "佐藤", 0), memberRecord("rec-2", "田中", 0)],
    };

    const err = await captureValidationError(
      runSave(fake, { entries: [entry], existingRecordIds: new Set(["rec-1", "rec-2"]) }),
    );

    expect(err?.code).toBe("confirmDeleteAll");
    expect((err as unknown as { memberNames: string[] }).memberNames).toEqual(["佐藤", "田中"]);
    expect(writeOperations(fake)).toHaveLength(0);
  });

  it("新規の行 (既存記録でない) のタイムが空なのは確認しない (今までどおり無視して保存)", async () => {
    const fake = buildRecordSaveSupabaseMock();
    const entry: StyleEntry = {
      ...EMPTY_ENTRY,
      memberRecords: [memberRecord("entry-9", "鈴木", 0), memberRecord("rec-2", "田中", 30.12)],
    };

    const result = await runSave(fake, { entries: [entry], existingRecordIds: new Set(["rec-2"]) });

    expect(result.hasError).toBe(false);
    expect(fake.inCalls.find((c) => c.table === "records" && c.op === "delete")).toBeUndefined();
  });

  it("行ごと外した既存記録だけなら (タイムを空にした行が無い)、今までどおり確認なしで消す", async () => {
    const fake = buildRecordSaveSupabaseMock();
    const entry: StyleEntry = { ...EMPTY_ENTRY, memberRecords: [memberRecord("rec-2", "田中", 30.12)] };

    const result = await runSave(fake, { entries: [entry], existingRecordIds: new Set(["rec-1", "rec-2"]) });

    expect(result.hasError).toBe(false);
    expect(fake.inCalls.find((c) => c.table === "records" && c.op === "delete")?.values).toEqual(["rec-1"]);
  });
});
