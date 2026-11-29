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
    expect(fake.operations).toHaveLength(0);
  });

  it("既存の記録がある種目なら、何も書かずに確認を求める (confirmDeleteAll)", async () => {
    const fake = buildRecordSaveSupabaseMock();

    const code = await captureValidationCode(
      runSave(fake, { existingRecordIds: new Set(["rec-1", "rec-2"]) }),
    );

    expect(code).toBe("confirmDeleteAll");
    expect(fake.operations).toHaveLength(0);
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
