import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  normalizeRecordFeedbackContent,
  RecordFeedbackAPI,
  summarizeRecordFeedbacks,
  toRecordFeedbackErrorCode,
} from "../../api/recordFeedbacks";

describe("toRecordFeedbackErrorCode", () => {
  it.each([
    [{ code: "23505", message: "duplicate key" }, "duplicate"],
    [{ code: "23514", message: "check constraint" }, "content_length"],
    [{ code: "P0001", message: "not_team_record" }, "not_team_record"],
    [{ code: "P0001", message: "record_not_found" }, "record_not_found"],
    [{ code: "42501", message: "new row violates row-level security policy" }, "not_authorized"],
    [new Error("not_authorized"), "not_authorized"],
    [{ code: "XX000", message: "boom" }, "unknown"],
    [null, "unknown"],
  ])("%o → %s", (error, expected) => {
    expect(toRecordFeedbackErrorCode(error)).toBe(expected);
  });
});

describe("normalizeRecordFeedbackContent", () => {
  it("前後の空白を除いた本文を返す", () => {
    expect(normalizeRecordFeedbackContent("  良かった \n")).toBe("良かった");
  });

  it("空白だけなら content_length エラー", () => {
    expect(() => normalizeRecordFeedbackContent("   ")).toThrow("content_length");
  });

  it("1000 文字は許可し 1001 文字は拒否する", () => {
    expect(normalizeRecordFeedbackContent("あ".repeat(1000))).toHaveLength(1000);
    expect(() => normalizeRecordFeedbackContent("あ".repeat(1001))).toThrow("content_length");
  });
});

describe("summarizeRecordFeedbacks", () => {
  it("記録ごとに件数・自分が書いたか・未読数を集計する", () => {
    const result = summarizeRecordFeedbacks(
      [
        { record_id: "r1", author_id: "me", read_at: null },
        { record_id: "r1", author_id: "other", read_at: "2026-11-01T00:00:00Z" },
        { record_id: "r2", author_id: null, read_at: null },
      ],
      "me",
    );
    expect(result).toEqual({
      r1: { count: 2, hasMine: true, unreadCount: 1 },
      r2: { count: 1, hasMine: false, unreadCount: 1 },
    });
  });
});

describe("RecordFeedbackAPI", () => {
  function createClient(overrides: Partial<Record<string, unknown>> = {}) {
    return {
      rpc: vi.fn(),
      from: vi.fn(),
      ...overrides,
    } as unknown as SupabaseClient & { rpc: ReturnType<typeof vi.fn>; from: ReturnType<typeof vi.fn> };
  }

  it("listByRecord は get_record_feedbacks を呼ぶ", async () => {
    const client = createClient();
    client.rpc.mockResolvedValue({ data: [{ id: "f1" }], error: null });
    const api = new RecordFeedbackAPI(client);
    await expect(api.listByRecord("r1")).resolves.toEqual([{ id: "f1" }]);
    expect(client.rpc).toHaveBeenCalledWith("get_record_feedbacks", { p_record_id: "r1" });
  });

  it("listUnread は time を数値に変換する", async () => {
    const client = createClient();
    client.rpc.mockResolvedValue({ data: [{ id: "f1", time: "27.50" }], error: null });
    const api = new RecordFeedbackAPI(client);
    const rows = await api.listUnread();
    expect(rows[0]?.time).toBe(27.5);
  });

  it("listSummaryRows は ID が空なら問い合わせない", async () => {
    const client = createClient();
    const api = new RecordFeedbackAPI(client);
    await expect(api.listSummaryRows([])).resolves.toEqual([]);
    expect(client.from).not.toHaveBeenCalled();
  });

  it("listSummaryRows は重複を除き 100 件ずつ分割して問い合わせる", async () => {
    const inFn = vi.fn().mockResolvedValue({ data: [], error: null });
    const client = createClient();
    client.from.mockReturnValue({ select: vi.fn().mockReturnValue({ in: inFn }) });
    const api = new RecordFeedbackAPI(client);
    const ids = Array.from({ length: 150 }, (_, i) => `r${i}`);
    await api.listSummaryRows([...ids, "r0"]);
    expect(inFn).toHaveBeenCalledTimes(2);
    expect(inFn.mock.calls[0]?.[1]).toHaveLength(100);
    expect(inFn.mock.calls[1]?.[1]).toHaveLength(50);
  });

  it("create は本文を trim して record_id と content だけを送る", async () => {
    const insert = vi.fn().mockResolvedValue({ error: null });
    const client = createClient();
    client.from.mockReturnValue({ insert });
    const api = new RecordFeedbackAPI(client);
    await api.create("r1", "  良い泳ぎ  ");
    expect(client.from).toHaveBeenCalledWith("record_feedbacks");
    expect(insert).toHaveBeenCalledWith({ record_id: "r1", content: "良い泳ぎ" });
  });

  it("update は RLS で 0 行だったら not_authorized を投げる", async () => {
    const select = vi.fn().mockResolvedValue({ data: [], error: null });
    const client = createClient();
    client.from.mockReturnValue({
      update: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ select }) }),
    });
    const api = new RecordFeedbackAPI(client);
    await expect(api.update("f1", "本文")).rejects.toThrow("not_authorized");
  });

  it("delete は RLS で 0 行だったら not_authorized を投げる", async () => {
    const select = vi.fn().mockResolvedValue({ data: [], error: null });
    const client = createClient();
    client.from.mockReturnValue({
      delete: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ select }) }),
    });
    const api = new RecordFeedbackAPI(client);
    await expect(api.delete("f1")).rejects.toThrow("not_authorized");
  });

  it("markRead は mark_record_feedbacks_read の件数を返す", async () => {
    const client = createClient();
    client.rpc.mockResolvedValue({ data: 2, error: null });
    const api = new RecordFeedbackAPI(client);
    await expect(api.markRead("r1")).resolves.toBe(2);
    expect(client.rpc).toHaveBeenCalledWith("mark_record_feedbacks_read", { p_record_id: "r1" });
  });

  it("RPC のエラーはそのまま投げる", async () => {
    const client = createClient();
    const error = { code: "P0001", message: "auth_required" };
    client.rpc.mockResolvedValue({ data: null, error });
    const api = new RecordFeedbackAPI(client);
    await expect(api.listUnread()).rejects.toBe(error);
  });
});

// =============================================================================
// listReceived — 自分宛ての記録 FB の受信一覧 (mobile のお知らせ画面。2026-12-18 Sprint Contract v1)
// 仕様: from("record_feedbacks").select(... author:users!author_id(name), records!inner(id, competition_id, style_id,
//       competitions(title, date))).eq("recipient_id", userId).order("updated_at", { ascending: false }).limit(30)
// ★ 戻り値は1行ずつ平らにした形 (QA が決めた形。実装と食い違うときは QA に相談):
//   { id, record_id, team_id, author_id, author_name, content, read_at, created_at, updated_at,
//     competition_id, competition_title, competition_date, style_id }
// =============================================================================
describe("RecordFeedbackAPI.listReceived", () => {
  /** 呼び出し順を問わずに受け付け、最後に await された時点で result を返すクエリビルダー */
  function receivedClient(result: { data: unknown; error: unknown }) {
    const calls: Record<string, unknown[][]> = {};
    const builder: Record<string, unknown> = {};
    for (const method of ["select", "eq", "order", "limit", "in", "is", "not", "range"]) {
      builder[method] = (...args: unknown[]) => {
        (calls[method] ??= []).push(args);
        return builder;
      };
    }
    builder.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
      Promise.resolve(result).then(resolve, reject);
    const from = vi.fn(() => builder);
    const client = { from, rpc: vi.fn() } as unknown as SupabaseClient;
    return { client, from, calls };
  }

  const nestedRow = (overrides: Record<string, unknown> = {}) => ({
    id: "f1",
    record_id: "r1",
    team_id: "t1",
    recipient_id: "me",
    author_id: "coach",
    content: "後半のラップがそろってきた",
    read_at: null,
    created_at: "2026-12-17T09:00:00Z",
    updated_at: "2026-12-17T10:00:00Z",
    author: { name: "田中コーチ" },
    records: { id: "r1", competition_id: "c1", style_id: 3, competitions: { title: "秋季大会", date: "2026-11-20" } },
    ...overrides,
  });

  it("自分宛ての FB を record_feedbacks から新しい順 (updated_at の降順) に既定 30 件取る", async () => {
    const { client, from, calls } = receivedClient({ data: [], error: null });
    await new RecordFeedbackAPI(client).listReceived("me");

    expect(from).toHaveBeenCalledWith("record_feedbacks");
    expect(calls.eq).toContainEqual(["recipient_id", "me"]);
    expect(calls.order).toEqual([["updated_at", { ascending: false }]]);
    expect(calls.limit).toEqual([[30]]);
    // 記録が消えた FB を出さないため records は inner join で、作者名と大会名も一緒に取る
    const select = String(calls.select?.[0]?.[0] ?? "");
    expect(select).toMatch(/records!inner/);
    expect(select).toMatch(/users!author_id/);
    expect(select).toMatch(/competitions\s*\(/);
  });

  it("件数を渡せばその件数で取る", async () => {
    const { client, calls } = receivedClient({ data: [], error: null });
    await new RecordFeedbackAPI(client).listReceived("me", 5);
    expect(calls.limit).toEqual([[5]]);
  });

  it("作者名・大会名・大会日を平らにして返す", async () => {
    const { client } = receivedClient({ data: [nestedRow()], error: null });
    const rows = await new RecordFeedbackAPI(client).listReceived("me");
    expect(rows).toEqual([
      {
        id: "f1",
        record_id: "r1",
        team_id: "t1",
        author_id: "coach",
        author_name: "田中コーチ",
        content: "後半のラップがそろってきた",
        read_at: null,
        created_at: "2026-12-17T09:00:00Z",
        updated_at: "2026-12-17T10:00:00Z",
        competition_id: "c1",
        competition_title: "秋季大会",
        competition_date: "2026-11-20",
        style_id: 3,
      },
    ]);
  });

  it("作者が読めない (退会・チーム外で users が null) ときは author_name を null にする", async () => {
    const { client } = receivedClient({ data: [nestedRow({ author_id: null, author: null })], error: null });
    const [row] = await new RecordFeedbackAPI(client).listReceived("me");
    expect(row?.author_name).toBeNull();
    expect(row?.author_id).toBeNull();
  });

  it("大会に紐づかない記録 (competitions が null) は大会名・大会日を null にする", async () => {
    const { client } = receivedClient({
      data: [nestedRow({ records: { id: "r1", competition_id: null, style_id: 3, competitions: null } })],
      error: null,
    });
    const [row] = await new RecordFeedbackAPI(client).listReceived("me");
    expect(row?.competition_id).toBeNull();
    expect(row?.competition_title).toBeNull();
    expect(row?.competition_date).toBeNull();
  });

  it("data が null なら空配列", async () => {
    const { client } = receivedClient({ data: null, error: null });
    await expect(new RecordFeedbackAPI(client).listReceived("me")).resolves.toEqual([]);
  });

  it("エラーはそのまま投げる (RLS・埋め込みの失敗を握りつぶさない)", async () => {
    const error = { code: "PGRST200", message: "Could not find a relationship" };
    const { client } = receivedClient({ data: null, error });
    await expect(new RecordFeedbackAPI(client).listReceived("me")).rejects.toBe(error);
  });
});
