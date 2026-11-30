/**
 * EntryAPI のアクセス拒否・エラー・空応答の経路 (entries.test.ts の補完)。
 *
 * 固定する観点:
 *  - 他人の「個人」エントリーは、チーム管理者の確認をするまでもなく取得・更新・削除を拒否する
 *  - 一覧・作成・更新・件数の Supabase エラーは握りつぶさず投げる
 *  - 一括作成: 大会・メンバーの検証クエリが失敗したら投げ、data が null なら「属していない」として拒否する
 *  - 一括削除: 0行削除の後の残存確認で data が null (=残っていない) なら削除済みとして成功にする
 *  - 重複確認・件数: 行が無い / count が null のときは null / 0
 */
import { describe, expect, it, vi } from "vitest";
import { createMockQueryBuilder } from "../../__mocks__/supabase";
import { EntryAPI } from "../../api/entries";
import { createSupabaseMock } from "../utils/supabase-mock";

const ME = "test-user-id";
const DB_ERROR = { code: "42501", message: "permission denied" };
const ADMIN = { data: { role: "admin" } };

const setup = () => {
  const supabase = createSupabaseMock({ userId: ME });
  return { supabase, api: new EntryAPI(supabase.client) };
};

describe("EntryAPI: 他人の個人エントリーへのアクセス", () => {
  const othersPersonalEntry = { id: "e1", user_id: "someone", team_id: null };

  it("取得: チーム管理者の確認をせずに拒否する", async () => {
    const { supabase, api } = setup();
    supabase.queueTable("entries", [{ data: othersPersonalEntry }]);

    await expect(api.getEntry("e1")).rejects.toThrow("アクセスが拒否されました");
    expect(supabase.getBuilderHistory("team_memberships")).toHaveLength(0);
  });

  it("更新: チーム管理者の確認をせずに拒否し、更新は送らない", async () => {
    const { supabase, api } = setup();
    supabase.queueTable("entries", [{ data: othersPersonalEntry }]);

    await expect(api.updateEntry("e1", { note: "x" })).rejects.toThrow("アクセスが拒否されました");
    expect(supabase.getBuilderHistory("team_memberships")).toHaveLength(0);
    expect(supabase.getBuilderHistory("entries")).toHaveLength(1);
  });

  it("削除: チーム管理者の確認をせずに拒否し、削除は送らない", async () => {
    const { supabase, api } = setup();
    supabase.queueTable("entries", [{ data: othersPersonalEntry }]);

    await expect(api.deleteEntry("e1")).rejects.toThrow("アクセスが拒否されました");
    expect(supabase.getBuilderHistory("team_memberships")).toHaveLength(0);
    expect(supabase.getBuilder("entries").delete).not.toHaveBeenCalled();
  });
});

describe("EntryAPI: Supabase のエラーは投げる", () => {
  it("大会別の一覧", async () => {
    const { supabase, api } = setup();
    supabase.queueTable("entries", [{ data: null, error: DB_ERROR }]);
    await expect(api.getEntriesByCompetition("c1")).rejects.toBe(DB_ERROR);
  });

  it("チーム別の一覧 (メンバー確認は通った後)", async () => {
    const { supabase, api } = setup();
    supabase.queueTable("team_memberships", [{ data: { id: "tm1" } }]);
    supabase.queueTable("entries", [{ data: null, error: DB_ERROR }]);
    await expect(api.getEntriesByTeam("t1")).rejects.toBe(DB_ERROR);
    expect(supabase.getBuilder("entries").eq).toHaveBeenCalledWith("team_id", "t1");
  });

  it("個人エントリーの作成", async () => {
    const { supabase, api } = setup();
    supabase.queueTable("entries", [{ data: null, error: DB_ERROR }]);
    await expect(
      api.createPersonalEntry({ competition_id: "c1", style_id: 1, entry_time: 60, note: null, is_relaying: false }),
    ).rejects.toBe(DB_ERROR);
    expect(supabase.getBuilder("entries").insert).toHaveBeenCalledWith(
      expect.objectContaining({ user_id: ME, team_id: null }),
    );
  });

  it("本人のエントリーの更新", async () => {
    const { supabase, api } = setup();
    supabase.queueTable("entries", [{ data: { id: "e1", user_id: ME, team_id: null } }, { data: null, error: DB_ERROR }]);
    await expect(api.updateEntry("e1", { note: "x" })).rejects.toBe(DB_ERROR);
    expect(supabase.getBuilder("entries", 1).update).toHaveBeenCalledWith({ note: "x" });
  });
});

describe("EntryAPI.createBulkEntries の検証クエリ", () => {
  const entries = [{ userId: "u2", competitionId: "c1", styleId: 1 }];

  it("大会の検証クエリが失敗したら投げ、upsert しない", async () => {
    const { supabase, api } = setup();
    supabase.queueTable("team_memberships", [ADMIN, { data: [{ user_id: "u2" }] }]);
    supabase.queueTable("competitions", [{ data: null, error: DB_ERROR }]);

    await expect(api.createBulkEntries("t1", entries)).rejects.toBe(DB_ERROR);
    expect(supabase.getBuilderHistory("entries")).toHaveLength(0);
  });

  it("メンバーの検証クエリが失敗したら投げ、upsert しない", async () => {
    const { supabase, api } = setup();
    supabase.queueTable("team_memberships", [ADMIN, { data: null, error: DB_ERROR }]);
    supabase.queueTable("competitions", [{ data: [{ id: "c1" }] }]);

    await expect(api.createBulkEntries("t1", entries)).rejects.toBe(DB_ERROR);
    expect(supabase.getBuilderHistory("entries")).toHaveLength(0);
  });

  it("検証クエリの data が null なら「このチームに属していない」として拒否する", async () => {
    const noComps = setup();
    noComps.supabase.queueTable("team_memberships", [ADMIN, { data: [{ user_id: "u2" }] }]);
    noComps.supabase.queueTable("competitions", [{ data: null }]);
    await expect(noComps.api.createBulkEntries("t1", entries)).rejects.toThrow(
      "指定された大会はこのチームに属していません",
    );

    const noMembers = setup();
    noMembers.supabase.queueTable("team_memberships", [ADMIN, { data: null }]);
    noMembers.supabase.queueTable("competitions", [{ data: [{ id: "c1" }] }]);
    await expect(noMembers.api.createBulkEntries("t1", entries)).rejects.toThrow(
      "指定されたユーザーはこのチームのメンバーではありません",
    );
  });
});

describe("EntryAPI.deleteBulkEntries の 0 行削除", () => {
  it("残存確認の data が null (=残っていない) なら削除済みとして成功にする", async () => {
    const { supabase, api } = setup();
    supabase.queueTable("team_memberships", [ADMIN]);
    supabase.queueTable("entries", [{ data: [] }, { data: null }]);

    await expect(api.deleteBulkEntries("t1", ["e1", "e2"])).resolves.toBeUndefined();
    const recheck = supabase.getBuilder("entries", 1);
    expect(recheck.eq).toHaveBeenCalledWith("team_id", "t1");
    expect(recheck.in).toHaveBeenCalledWith("id", ["e1", "e2"]);
  });
});

describe("EntryAPI: 重複確認と件数", () => {
  it("checkExistingEntry: 大会・選手・種目で1件を探し、無ければ null、エラーは投げる", async () => {
    const found = setup();
    found.supabase.queueTable("entries", [{ data: null }]);
    await expect(found.api.checkExistingEntry("c1", "u2", 3)).resolves.toBeNull();
    const builder = found.supabase.getBuilder("entries");
    expect(builder.eq).toHaveBeenCalledWith("competition_id", "c1");
    expect(builder.eq).toHaveBeenCalledWith("user_id", "u2");
    expect(builder.eq).toHaveBeenCalledWith("style_id", 3);

    const failing = setup();
    failing.supabase.queueTable("entries", [{ data: null, error: DB_ERROR }]);
    await expect(failing.api.checkExistingEntry("c1", "u2", 3)).rejects.toBe(DB_ERROR);
  });

  it("getEntryCount: count を返し、null なら 0、エラーは投げる", async () => {
    const withCount = (count: number | undefined, error: unknown = null) => {
      const { supabase, api } = setup();
      supabase.client.from = vi.fn(() => createMockQueryBuilder(null, error, count)) as unknown as typeof supabase.client.from;
      return api;
    };

    await expect(withCount(5).getEntryCount("c1")).resolves.toBe(5);
    await expect(withCount(undefined).getEntryCount("c1")).resolves.toBe(0);
    await expect(withCount(undefined, DB_ERROR).getEntryCount("c1")).rejects.toBe(DB_ERROR);
  });
});
