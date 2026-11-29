// =============================================================================
// relayRecords.replace.test.ts — TeamRelayRecordsAPI の書き込み経路
// =============================================================================
//
// 対象: packages/shared/api/teams/relayRecords.ts
//   - resolveRelayRecordIdsForRecords: records.id → relay_records.id の逆引き
//   - replace: insert → (全成功時のみ) 古い行の delete
//
// 検証観点:
//   - 空配列なら DB に問い合わせない / エラー時は空集合 (消さない側に倒す) / null id を落とす
//   - relay_records の insert 失敗時は legs を書かず、古い行も消さない
//   - legs の insert 失敗時は今 insert した親を id 指定で巻き戻し、古い行も消さない
//   - 巻き戻し自体が失敗しても failed=true のまま (例外にしない)
//   - 全成功時のみ staleIds を `in("id", ...)` で消す。delete 失敗は failed=true
//   - plans が空でも staleIds は消す / staleIds が空なら delete を発行しない
//   - legs の record_id は insertedRecordIds[validRecordIndex] (範囲外は null)

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { TeamRelayRecordsAPI, type RelayRecordReplaceScope } from "../../api/teams/relayRecords";
import type { RelaySavePlan } from "../../utils/relayRecordSave";
import { createSupabaseMock } from "../utils/supabase-mock";

const SCOPE: RelayRecordReplaceScope = {
  teamId: "team-1",
  competitionId: "comp-1",
  poolType: 1,
  relayRecordIds: ["rr-old-1", "rr-old-2"],
};

const makePlan = (overrides: Partial<RelaySavePlan> = {}): RelaySavePlan => ({
  relayEventId: "relay_4x100_medley",
  totalTime: 240.12,
  legCount: 4,
  genderCategory: "male",
  legs: [
    { legIndex: 0, userId: "u-1", styleId: 2, legTime: 62.1, reactionTime: 0.61, validRecordIndex: 0 },
    { legIndex: 1, userId: "u-2", styleId: 3, legTime: 63.2, reactionTime: null, validRecordIndex: 1 },
    { legIndex: 2, userId: "u-3", styleId: 4, legTime: 58.4, reactionTime: null, validRecordIndex: 2 },
    { legIndex: 3, userId: "u-4", styleId: 1, legTime: 56.42, reactionTime: null, validRecordIndex: 9 },
  ],
  ...overrides,
});

describe("TeamRelayRecordsAPI.resolveRelayRecordIdsForRecords", () => {
  let errorSpy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    errorSpy.mockRestore();
  });

  it("空配列なら DB に問い合わせずに空集合を返す", async () => {
    const mock = createSupabaseMock();
    const api = new TeamRelayRecordsAPI(mock.client as unknown as SupabaseClient);

    const result = await api.resolveRelayRecordIdsForRecords([]);

    expect(result.size).toBe(0);
    expect(mock.client.from).not.toHaveBeenCalled();
  });

  it("record_id で絞り込み、relay_record_id の null を落として重複を畳む", async () => {
    const mock = createSupabaseMock();
    mock.queueTable("relay_record_legs", [
      {
        data: [
          { relay_record_id: "rr-1" },
          { relay_record_id: null },
          { relay_record_id: "rr-1" },
          { relay_record_id: "rr-2" },
        ],
      },
    ]);
    const api = new TeamRelayRecordsAPI(mock.client as unknown as SupabaseClient);

    const result = await api.resolveRelayRecordIdsForRecords(["rec-1", "rec-2"]);

    expect([...result].sort()).toEqual(["rr-1", "rr-2"]);
    const builder = mock.getBuilder("relay_record_legs");
    expect(builder.select).toHaveBeenCalledWith("relay_record_id");
    expect(builder.in).toHaveBeenCalledWith("record_id", ["rec-1", "rec-2"]);
  });

  it("data が null でも空集合を返す", async () => {
    const mock = createSupabaseMock();
    mock.queueTable("relay_record_legs", [{ data: null }]);
    const api = new TeamRelayRecordsAPI(mock.client as unknown as SupabaseClient);

    const result = await api.resolveRelayRecordIdsForRecords(["rec-1"]);

    expect(result.size).toBe(0);
  });

  it("取得エラー時は throw せず空集合を返す (古い行を消さない側に倒す)", async () => {
    const mock = createSupabaseMock();
    mock.queueTable("relay_record_legs", [
      { data: [{ relay_record_id: "rr-1" }], error: { message: "permission denied" } },
    ]);
    const api = new TeamRelayRecordsAPI(mock.client as unknown as SupabaseClient);

    const result = await api.resolveRelayRecordIdsForRecords(["rec-1"]);

    expect(result.size).toBe(0);
    expect(errorSpy).toHaveBeenCalled();
  });
});

describe("TeamRelayRecordsAPI.replace", () => {
  let errorSpy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    errorSpy.mockRestore();
  });

  it("全成功時: 親を分解済みの列で insert し、legs を record_id 付きで insert し、古い行を id 指定で消す", async () => {
    const mock = createSupabaseMock();
    mock.queueTable("relay_records", [
      { data: { id: "rr-new" } }, // insert
      { data: null }, // delete stale
    ]);
    mock.queueTable("relay_record_legs", [{ data: null }]);
    const api = new TeamRelayRecordsAPI(mock.client as unknown as SupabaseClient);

    const result = await api.replace(SCOPE, [makePlan()], ["rec-a", null, "rec-c"]);

    expect(result).toEqual({ failed: false });

    const insertBuilder = mock.getBuilder("relay_records", 0);
    expect(insertBuilder.insert).toHaveBeenCalledWith({
      team_id: "team-1",
      competition_id: "comp-1",
      relay_kind: "medley",
      leg_distance: 100,
      leg_count: 4,
      pool_type: 1,
      gender_category: "male",
      total_time: 240.12,
    });

    const legRows = mock.getBuilder("relay_record_legs").insert.mock.calls[0]![0];
    expect(legRows).toEqual([
      { relay_record_id: "rr-new", leg_index: 0, user_id: "u-1", style_id: 2, leg_time: 62.1, reaction_time: 0.61, record_id: "rec-a" },
      // insert に失敗した位置 (null) はそのまま null
      { relay_record_id: "rr-new", leg_index: 1, user_id: "u-2", style_id: 3, leg_time: 63.2, reaction_time: null, record_id: null },
      { relay_record_id: "rr-new", leg_index: 2, user_id: "u-3", style_id: 4, leg_time: 58.4, reaction_time: null, record_id: "rec-c" },
      // 範囲外の添字 (undefined) も null に倒す
      { relay_record_id: "rr-new", leg_index: 3, user_id: "u-4", style_id: 1, leg_time: 56.42, reaction_time: null, record_id: null },
    ]);

    const deleteBuilder = mock.getBuilder("relay_records", 1);
    expect(deleteBuilder.delete).toHaveBeenCalled();
    expect(deleteBuilder.in).toHaveBeenCalledWith("id", ["rr-old-1", "rr-old-2"]);
  });

  it("relay_records の insert エラー時は legs を書かず、古い行も消さず failed=true", async () => {
    const mock = createSupabaseMock();
    mock.queueTable("relay_records", [{ data: null, error: { message: "check violation" } }]);
    const api = new TeamRelayRecordsAPI(mock.client as unknown as SupabaseClient);

    const result = await api.replace(SCOPE, [makePlan()], []);

    expect(result).toEqual({ failed: true });
    expect(mock.getBuilderHistory("relay_record_legs")).toHaveLength(0);
    // insert の1回だけ。delete は発行されない
    expect(mock.getBuilderHistory("relay_records")).toHaveLength(1);
    expect(mock.getBuilder("relay_records").delete).not.toHaveBeenCalled();
  });

  it("insert がエラー無しで data=null を返しても失敗として扱う", async () => {
    const mock = createSupabaseMock();
    mock.queueTable("relay_records", [{ data: null }]);
    const api = new TeamRelayRecordsAPI(mock.client as unknown as SupabaseClient);

    const result = await api.replace(SCOPE, [makePlan()], []);

    expect(result.failed).toBe(true);
    expect(mock.getBuilderHistory("relay_record_legs")).toHaveLength(0);
  });

  it("1本目が失敗しても2本目は書くが、古い行は消さない", async () => {
    const mock = createSupabaseMock();
    mock.queueTable("relay_records", [
      { data: null, error: { message: "boom" } },
      { data: { id: "rr-second" } },
    ]);
    mock.queueTable("relay_record_legs", [{ data: null }]);
    const api = new TeamRelayRecordsAPI(mock.client as unknown as SupabaseClient);

    const result = await api.replace(
      SCOPE,
      [makePlan(), makePlan({ relayEventId: "relay_4x50_free", genderCategory: "mixed" })],
      [],
    );

    expect(result.failed).toBe(true);
    expect(mock.getBuilder("relay_records", 1).insert).toHaveBeenCalledWith(
      expect.objectContaining({ relay_kind: "free", leg_distance: 50, gender_category: "mixed" }),
    );
    expect(mock.getBuilder("relay_record_legs").insert.mock.calls[0]![0][0].relay_record_id).toBe(
      "rr-second",
    );
    // insert 2回のみ (delete 無し)
    expect(mock.getBuilderHistory("relay_records")).toHaveLength(2);
  });

  it("legs の insert エラー時は今 insert した親を id 指定で巻き戻し、古い行は消さない", async () => {
    const mock = createSupabaseMock();
    mock.queueTable("relay_records", [
      { data: { id: "rr-new" } }, // insert
      { data: null }, // rollback
    ]);
    mock.queueTable("relay_record_legs", [{ data: null, error: { message: "fk violation" } }]);
    const api = new TeamRelayRecordsAPI(mock.client as unknown as SupabaseClient);

    const result = await api.replace(SCOPE, [makePlan()], []);

    expect(result).toEqual({ failed: true });
    const history = mock.getBuilderHistory("relay_records");
    expect(history).toHaveLength(2);
    const rollback = history[1]!;
    expect(rollback.delete).toHaveBeenCalled();
    expect(rollback.eq).toHaveBeenCalledWith("id", "rr-new");
    // 古い行の一括 delete (`in("id", staleIds)`) は発行されない
    expect(rollback.in).not.toHaveBeenCalled();
  });

  it("巻き戻し自体が失敗しても throw せず failed=true を返し、エラーを記録する", async () => {
    const mock = createSupabaseMock();
    mock.queueTable("relay_records", [
      { data: { id: "rr-new" } },
      { data: null, error: { message: "rollback failed" } },
    ]);
    mock.queueTable("relay_record_legs", [{ data: null, error: { message: "fk violation" } }]);
    const api = new TeamRelayRecordsAPI(mock.client as unknown as SupabaseClient);

    const result = await api.replace(SCOPE, [makePlan()], []);

    expect(result.failed).toBe(true);
    expect(errorSpy).toHaveBeenCalledWith("リレー記録の巻き戻しエラー:", { message: "rollback failed" });
    expect(mock.getBuilderHistory("relay_records")).toHaveLength(2);
  });

  it("古い行の delete が失敗したら failed=true", async () => {
    const mock = createSupabaseMock();
    mock.queueTable("relay_records", [
      { data: { id: "rr-new" } },
      { data: null, error: { message: "delete denied" } },
    ]);
    mock.queueTable("relay_record_legs", [{ data: null }]);
    const api = new TeamRelayRecordsAPI(mock.client as unknown as SupabaseClient);

    const result = await api.replace(SCOPE, [makePlan()], []);

    expect(result).toEqual({ failed: true });
    expect(mock.getBuilder("relay_records", 1).in).toHaveBeenCalledWith("id", [
      "rr-old-1",
      "rr-old-2",
    ]);
  });

  it("plans が空でも staleIds は消す (フォームからリレーを全部消した場合)", async () => {
    const mock = createSupabaseMock();
    mock.queueTable("relay_records", [{ data: null }]);
    const api = new TeamRelayRecordsAPI(mock.client as unknown as SupabaseClient);

    const result = await api.replace(SCOPE, [], []);

    expect(result.failed).toBe(false);
    const history = mock.getBuilderHistory("relay_records");
    expect(history).toHaveLength(1);
    expect(history[0]!.insert).not.toHaveBeenCalled();
    expect(history[0]!.in).toHaveBeenCalledWith("id", ["rr-old-1", "rr-old-2"]);
  });

  it("staleIds が空なら delete を発行しない", async () => {
    const mock = createSupabaseMock();
    const api = new TeamRelayRecordsAPI(mock.client as unknown as SupabaseClient);

    const result = await api.replace({ ...SCOPE, relayRecordIds: [] }, [], []);

    expect(result.failed).toBe(false);
    expect(mock.client.from).not.toHaveBeenCalled();
  });
});
