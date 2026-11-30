/**
 * RecordAPI / aggregateBestTimes の分岐テスト (records.test.ts の補完)
 *
 * 対象: packages/shared/api/records.ts
 *
 * records.test.ts が正常系中心なのに対し、ここでは次を検証する:
 *   - aggregateBestTimes: 速い方だけ残す比較・引き継ぎありのみの種目の補完・
 *     種目名に "_" を含む場合のキー分解・水路不明の行の破棄・Unknown フォールバック
 *   - getRecordById / getBestTimes / getBestTimesForUsers / getBestTimesDetailedForUsers の
 *     認証・エラー・null データ・埋め込みリレーションの配列形状
 *   - getPreviousBestTime の入力ガード・2クエリの合成 (min / 片方のみ / 無し)・エラー
 *   - createBulkRecords のバッチ分割と部分失敗
 *   - subscribeToRecords / subscribeToCompetitions のフィルタとコールバック
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { aggregateBestTimes, RecordAPI, type BestTimeSourceRecord } from "../../api/records";
import { createSupabaseMock } from "../utils/supabase-mock";

type SupabaseMock = ReturnType<typeof createSupabaseMock>;

const USER_ID = "user-1";

const setup = () => {
  const mock = createSupabaseMock({ userId: USER_ID });
  const api = new RecordAPI(mock.client);
  return { mock, api };
};

const unauthenticate = (mock: SupabaseMock) => {
  mock.client.auth.getUser = vi.fn().mockResolvedValue({
    data: { user: null },
    error: null,
  }) as unknown as typeof mock.client.auth.getUser;
};

const src = (overrides: Partial<BestTimeSourceRecord> = {}): BestTimeSourceRecord => ({
  id: "r-1",
  time: 60,
  created_at: "2026-01-01T00:00:00Z",
  pool_type: 0,
  is_relaying: false,
  note: null,
  style_id: 1,
  styles: { name_jp: "100m自由形", distance: 100 },
  competitions: null,
  ...overrides,
});

let errorSpy: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  errorSpy.mockRestore();
});

describe("aggregateBestTimes", () => {
  it("同じ種目・水路では最速だけを残し、遅い記録で上書きしない (入力順に依存しない)", () => {
    const result = aggregateBestTimes([
      src({ id: "slow", time: 62 }),
      src({ id: "fast", time: 59.5 }),
      src({ id: "slower", time: 63 }),
    ]);

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ id: "fast", time: 59.5, is_relaying: false });
    expect(result[0]!.relayingTime).toBeUndefined();
  });

  it("水路が違えば別のベストとして返す", () => {
    const result = aggregateBestTimes([
      src({ id: "sc", pool_type: 0, time: 58 }),
      src({ id: "lc", pool_type: 1, time: 60 }),
    ]);

    expect(result.map((r) => [r.id, r.pool_type]).sort()).toEqual([
      ["lc", 1],
      ["sc", 0],
    ]);
  });

  it("引き継ぎありのベストは同じ種目・水路の relayingTime に最速だけ紐付く", () => {
    const result = aggregateBestTimes([
      src({ id: "solo", time: 60 }),
      src({ id: "relay-slow", time: 59, is_relaying: true }),
      src({
        id: "relay-fast",
        time: 58.2,
        is_relaying: true,
        note: "アンカー",
        competitions: { title: "県大会", date: "2026-05-01" },
      }),
    ]);

    expect(result).toHaveLength(1);
    expect(result[0]!.id).toBe("solo");
    expect(result[0]!.relayingTime).toEqual({
      id: "relay-fast",
      time: 58.2,
      created_at: "2026-01-01T00:00:00Z",
      note: "アンカー",
      competition: { title: "県大会", date: "2026-05-01" },
    });
  });

  it("引き継ぎありしか無い種目も is_relaying=true の行として補完する", () => {
    const result = aggregateBestTimes([
      src({
        id: "relay-only",
        time: 27.1,
        is_relaying: true,
        style_id: 5,
        pool_type: 1,
        styles: { name_jp: "50m自由形", distance: 50 },
        competitions: { title: "記録会", date: "2026-03-01" },
      }),
    ]);

    expect(result).toEqual([
      {
        id: "relay-only",
        time: 27.1,
        created_at: "2026-01-01T00:00:00Z",
        pool_type: 1,
        is_relaying: true,
        note: undefined,
        style_id: 5,
        style: { name_jp: "50m自由形", distance: 50 },
        competition: { title: "記録会", date: "2026-03-01" },
      },
    ]);
  });

  it("種目名に '_' を含んでも最後の '_' で水路を切り出して補完できる", () => {
    const result = aggregateBestTimes([
      src({
        id: "relay-underscore",
        is_relaying: true,
        pool_type: 1,
        style_id: 9,
        styles: { name_jp: "50m_自由形", distance: 50 },
      }),
    ]);

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      id: "relay-underscore",
      pool_type: 1,
      style_id: 9,
      style: { name_jp: "50m_自由形", distance: 50 },
    });
  });

  it("水路が数値でない引き継ぎありのみの行は (キーから水路を復元できないので) 捨てる", () => {
    const result = aggregateBestTimes([
      src({ id: "bad-pool", is_relaying: true, pool_type: undefined as unknown as number }),
    ]);

    expect(result).toEqual([]);
  });

  it("種目情報が無い記録は Unknown / 距離0 にフォールバックし、note の null は undefined に倒す", () => {
    const result = aggregateBestTimes([
      src({ id: "no-style", styles: null, note: null }),
      src({ id: "no-style-relay", styles: null, is_relaying: true, pool_type: 1 }),
    ]);

    const solo = result.find((r) => r.id === "no-style");
    expect(solo).toMatchObject({ style: { name_jp: "Unknown", distance: 0 }, note: undefined });
    const relayOnly = result.find((r) => r.id === "no-style-relay");
    expect(relayOnly).toMatchObject({
      is_relaying: true,
      pool_type: 1,
      style: { name_jp: "Unknown", distance: 0 },
      competition: undefined,
    });
  });
});

describe("RecordAPI.getRecordById", () => {
  it("id と自分の user_id で絞り込んで1件返す", async () => {
    const { mock, api } = setup();
    const row = { id: "rec-9", time: 61.2 };
    mock.queueTable("records", [{ data: row }]);

    await expect(api.getRecordById("rec-9")).resolves.toEqual(row);

    const builder = mock.getBuilder("records");
    expect(builder.eq).toHaveBeenCalledWith("id", "rec-9");
    expect(builder.eq).toHaveBeenCalledWith("user_id", USER_ID);
    expect(builder.maybeSingle).toHaveBeenCalled();
  });

  it("見つからなければ null", async () => {
    const { mock, api } = setup();
    mock.queueTable("records", [{ data: null }]);

    await expect(api.getRecordById("missing")).resolves.toBeNull();
  });

  it("クエリエラーはそのまま throw する", async () => {
    const { mock, api } = setup();
    const dbError = { message: "boom" };
    mock.queueTable("records", [{ data: null, error: dbError }]);

    await expect(api.getRecordById("rec-1")).rejects.toBe(dbError);
  });

  it("未認証なら問い合わせずに認証エラー", async () => {
    const { mock, api } = setup();
    unauthenticate(mock);

    await expect(api.getRecordById("rec-1")).rejects.toThrow("認証が必要です");
    expect(mock.client.from).not.toHaveBeenCalled();
  });
});

describe("RecordAPI.createBulkRecords", () => {
  const input = (n: number, withId = false) =>
    Array.from({ length: n }, (_, i) => ({
      ...(withId ? { id: `id-${i}` } : {}),
      style_id: 1,
      time: 60 + i,
      is_relaying: false,
      note: null,
      pool_type: 0,
      reaction_time: i === 0 ? 0.65 : undefined,
    }));

  it("100件ごとにバッチを分け、失敗したバッチだけ errors に積んで成功分は数える", async () => {
    const { mock, api } = setup();
    mock.queueTable("records", [
      { data: Array.from({ length: 100 }, (_, i) => ({ id: `saved-${i}` })) },
      { data: null, error: { message: "timeout" } },
    ]);

    const result = await api.createBulkRecords(input(150));

    expect(mock.getBuilderHistory("records")).toHaveLength(2);
    expect(mock.getBuilder("records", 0).insert.mock.calls[0]![0]).toHaveLength(100);
    expect(mock.getBuilder("records", 1).insert.mock.calls[0]![0]).toHaveLength(50);
    expect(result.created).toBe(100);
    expect(result.savedIds).toHaveLength(100);
    expect(result.errors).toEqual(["バッチ 2 の登録に失敗: timeout"]);
  });

  it("reaction_time は指定値を通し、未指定は null にする。大会・チームには紐づけない", async () => {
    const { mock, api } = setup();
    mock.queueTable("records", [{ data: [{ id: "a" }, { id: "b" }] }]);

    await api.createBulkRecords(input(2));

    const rows = mock.getBuilder("records").insert.mock.calls[0]![0];
    expect(rows[0]).toMatchObject({
      user_id: USER_ID,
      reaction_time: 0.65,
      competition_id: null,
      team_id: null,
    });
    expect(rows[1].reaction_time).toBeNull();
    expect(rows[0]).not.toHaveProperty("id");
  });

  it("upsert のバッチが失敗しても例外にせず errors で返す", async () => {
    const { mock, api } = setup();
    mock.queueTable("records", [{ data: null, error: { message: "conflict" } }]);

    const result = await api.createBulkRecords(input(1, true));

    expect(mock.getBuilder("records").upsert).toHaveBeenCalledWith(
      [expect.objectContaining({ id: "id-0" })],
      { onConflict: "id" },
    );
    expect(result).toEqual({
      created: 0,
      errors: ["バッチ 1 の登録に失敗: conflict"],
      savedIds: [],
    });
  });
});

describe("RecordAPI.getBestTimes (異常系・形状)", () => {
  it("クエリエラーは throw する", async () => {
    const { mock, api } = setup();
    const dbError = { message: "boom" };
    mock.queueTable("records", [{ data: null, error: dbError }]);

    await expect(api.getBestTimes("someone")).rejects.toBe(dbError);
    // userId 指定時は認証を問い合わせない
    expect(mock.client.auth.getUser).not.toHaveBeenCalled();
  });

  it("data が null なら空配列", async () => {
    const { mock, api } = setup();
    mock.queueTable("records", [{ data: null }]);

    await expect(api.getBestTimes()).resolves.toEqual([]);
    expect(mock.getBuilder("records").eq).toHaveBeenCalledWith("user_id", USER_ID);
  });

  it("埋め込みリレーションが配列でも先頭要素を使って集計する", async () => {
    const { mock, api } = setup();
    mock.queueTable("records", [
      {
        data: [
          {
            ...src({ id: "arr" }),
            styles: [{ name_jp: "200m背泳ぎ", distance: 200 }],
            competitions: [{ title: "冬季大会", date: "2026-02-01" }],
          },
          { ...src({ id: "none", style_id: 2 }), styles: [], competitions: [] },
        ],
      },
    ]);

    const result = await api.getBestTimes("u");

    expect(result.find((r) => r.id === "arr")).toMatchObject({
      style: { name_jp: "200m背泳ぎ", distance: 200 },
      competition: { title: "冬季大会", date: "2026-02-01" },
    });
    expect(result.find((r) => r.id === "none")).toMatchObject({
      style: { name_jp: "Unknown", distance: 0 },
      competition: undefined,
    });
  });
});

describe("RecordAPI.getBestTimesForUsers", () => {
  const row = (overrides: Record<string, unknown> = {}) => ({
    id: "r",
    user_id: "u-a",
    time: 60,
    created_at: "2026-01-01T00:00:00Z",
    pool_type: 1,
    is_relaying: false,
    note: null,
    style_id: 1,
    styles: { name_jp: "100m自由形", distance: 100 },
    competitions: null,
    ...overrides,
  });

  it("userIds が空なら認証もクエリもせず空 Map", async () => {
    const { mock, api } = setup();

    const result = await api.getBestTimesForUsers([], 1);

    expect(result.size).toBe(0);
    expect(mock.client.auth.getUser).not.toHaveBeenCalled();
    expect(mock.client.from).not.toHaveBeenCalled();
  });

  it("未認証ならエラー", async () => {
    const { mock, api } = setup();
    unauthenticate(mock);

    await expect(api.getBestTimesForUsers(["u-a"], 1)).rejects.toThrow("認証が必要です");
  });

  it("クエリエラーは throw / data null は空 Map", async () => {
    const { mock, api } = setup();
    const dbError = { message: "boom" };
    mock.queueTable("records", [{ data: null, error: dbError }, { data: null }]);

    await expect(api.getBestTimesForUsers(["u-a"], 1)).rejects.toBe(dbError);
    await expect(api.getBestTimesForUsers(["u-a"], 1)).resolves.toEqual(new Map());
  });

  it("ユーザー×種目ごとに非リレーの最速1件だけを返し、リレーは除外する", async () => {
    const { mock, api } = setup();
    mock.queueTable("records", [
      {
        data: [
          row({ id: "a-relay", time: 55, is_relaying: true }),
          row({ id: "a-fast", time: 58, note: "PB", competitions: [{ title: "県大会", date: "2026-06-01" }] }),
          row({ id: "a-tie", time: 58 }),
          row({ id: "a-slow", time: 61 }),
          row({ id: "a-back", style_id: 2, time: 65, styles: [{ name_jp: "100m背泳ぎ", distance: 100 }] }),
          row({ id: "b-only", user_id: "u-b", time: 70, styles: null }),
          row({ id: "c-relay-only", user_id: "u-c", is_relaying: true }),
        ],
      },
    ]);

    const result = await api.getBestTimesForUsers(["u-a", "u-b", "u-c"], 1);

    const builder = mock.getBuilder("records");
    expect(builder.in).toHaveBeenCalledWith("user_id", ["u-a", "u-b", "u-c"]);
    expect(builder.eq).toHaveBeenCalledWith("pool_type", 1);

    const a = result.get("u-a")!;
    expect(a.map((b) => b.id).sort()).toEqual(["a-back", "a-fast"]);
    expect(a.find((b) => b.id === "a-fast")).toMatchObject({
      time: 58,
      pool_type: 1,
      is_relaying: false,
      note: "PB",
      competition: { title: "県大会", date: "2026-06-01" },
    });
    expect(a.find((b) => b.id === "a-back")!.style).toEqual({ name_jp: "100m背泳ぎ", distance: 100 });

    expect(result.get("u-b")).toEqual([
      expect.objectContaining({ id: "b-only", style: { name_jp: "Unknown", distance: 0 }, note: undefined, competition: undefined }),
    ]);
    // リレーの記録しか無いユーザーはキー自体が無い
    expect(result.has("u-c")).toBe(false);
  });

  it("遅い記録が先に来ても、後から来た速い記録で置き換える", async () => {
    const { mock, api } = setup();
    mock.queueTable("records", [
      { data: [row({ id: "slow", time: 62 }), row({ id: "fast", time: 59 })] },
    ]);

    const result = await api.getBestTimesForUsers(["u-a"], 1);

    expect(result.get("u-a")!.map((b) => b.id)).toEqual(["fast"]);
  });
});

describe("RecordAPI.getBestTimesDetailedForUsers (異常系)", () => {
  it("クエリエラーは throw する", async () => {
    const { mock, api } = setup();
    const dbError = { message: "boom" };
    mock.queueTable("records", [{ data: null, error: dbError }]);

    await expect(api.getBestTimesDetailedForUsers(["u-a"])).rejects.toBe(dbError);
  });

  it("data が null なら空 Map", async () => {
    const { mock, api } = setup();
    mock.queueTable("records", [{ data: null }]);

    await expect(api.getBestTimesDetailedForUsers(["u-a"])).resolves.toEqual(new Map());
  });
});

describe("RecordAPI.getPreviousBestTime", () => {
  it("styleId が有限でない / beforeDate が空なら問い合わせずに null", async () => {
    const { mock, api } = setup();

    await expect(api.getPreviousBestTime(Number.NaN, 0, "r", false, "2026-01-01")).resolves.toBeNull();
    await expect(api.getPreviousBestTime(1, 0, "r", false, "")).resolves.toBeNull();
    expect(mock.client.auth.getUser).not.toHaveBeenCalled();
  });

  it("未認証なら throw せず null", async () => {
    const { mock, api } = setup();
    unauthenticate(mock);

    await expect(api.getPreviousBestTime(1, 0, "r", false, "2026-01-01")).resolves.toBeNull();
    expect(mock.client.from).not.toHaveBeenCalled();
  });

  it("大会記録は competition.date (前日まで)、一括登録は日本時間の当日 0:00 より前の created_at で比較する", async () => {
    const { mock, api } = setup();
    mock.queueTable("records", [{ data: [] }, { data: [] }]);

    await api.getPreviousBestTime(3, 1, "self", true, "2026-04-10");

    const comp = mock.getBuilder("records", 0);
    expect(comp.eq).toHaveBeenCalledWith("user_id", USER_ID);
    expect(comp.eq).toHaveBeenCalledWith("style_id", 3);
    expect(comp.eq).toHaveBeenCalledWith("pool_type", 1);
    expect(comp.eq).toHaveBeenCalledWith("is_relaying", true);
    expect(comp.neq).toHaveBeenCalledWith("id", "self");
    expect(comp.gt).toHaveBeenCalledWith("time", 0);
    expect(comp.lt).toHaveBeenCalledWith("competition.date", "2026-04-10");

    const bulk = mock.getBuilder("records", 1);
    expect(bulk.is).toHaveBeenCalledWith("competition_id", null);
    expect(bulk.lt).toHaveBeenCalledWith("created_at", "2026-04-10T00:00:00.000+09:00");
  });

  it.each([
    { name: "両方あれば小さい方", comp: [{ time: 61 }], bulk: [{ time: 60.5 }], expected: 60.5 },
    { name: "両方あれば小さい方 (大会側が速い)", comp: [{ time: 59 }], bulk: [{ time: 60.5 }], expected: 59 },
    { name: "大会記録だけ", comp: [{ time: 61 }], bulk: [], expected: 61 },
    { name: "一括登録だけ", comp: null, bulk: [{ time: 62 }], expected: 62 },
    { name: "どちらも無ければ null (初記録)", comp: [], bulk: null, expected: null },
  ])("$name", async ({ comp, bulk, expected }) => {
    const { mock, api } = setup();
    mock.queueTable("records", [{ data: comp }, { data: bulk }]);

    await expect(api.getPreviousBestTime(1, 0, "r", false, "2026-01-01")).resolves.toBe(expected);
  });

  it("大会記録側のクエリエラーは throw する", async () => {
    const { mock, api } = setup();
    const dbError = { message: "comp failed" };
    mock.queueTable("records", [{ data: null, error: dbError }, { data: [{ time: 1 }] }]);

    await expect(api.getPreviousBestTime(1, 0, "r", false, "2026-01-01")).rejects.toBe(dbError);
  });

  it("一括登録側のクエリエラーは throw する", async () => {
    const { mock, api } = setup();
    const dbError = { message: "bulk failed" };
    mock.queueTable("records", [{ data: [{ time: 1 }] }, { data: null, error: dbError }]);

    await expect(api.getPreviousBestTime(1, 0, "r", false, "2026-01-01")).rejects.toBe(dbError);
  });
});

describe("RecordAPI.getListBestCandidates (異常系・形状)", () => {
  it("一括登録側のクエリエラーは throw する", async () => {
    const { mock, api } = setup();
    const dbError = { message: "bulk failed" };
    mock.queueTable("records", [{ data: [] }, { data: null, error: dbError }]);

    await expect(api.getListBestCandidates(USER_ID, 1, false, 0)).rejects.toBe(dbError);
  });

  it("大会の date が取れない行は落とし、data が null なら空配列にする", async () => {
    const { mock, api } = setup();
    mock.queueTable("records", [
      {
        data: [
          { id: "ok", time: 60, competition: { date: "2026-01-01" } },
          { id: "no-comp", time: 59, competition: null },
          { id: "empty-arr", time: 58, competition: [] },
        ],
      },
      { data: null },
    ]);

    const result = await api.getListBestCandidates(USER_ID, 1, false);

    expect(result).toEqual({
      competitionRows: [{ id: "ok", time: 60, date: "2026-01-01" }],
      bulkRows: [],
    });
  });
});

describe("RecordAPI.getCompetitions (期間指定)", () => {
  it("開始日・終了日を date 列に gte/lte で掛ける", async () => {
    const { mock, api } = setup();
    mock.queueTable("competitions", [{ data: [{ id: "c-1" }] }]);

    await expect(api.getCompetitions("2026-04-01", "2027-03-31")).resolves.toEqual([{ id: "c-1" }]);

    const builder = mock.getBuilder("competitions");
    expect(builder.or).toHaveBeenCalledWith(`user_id.eq.${USER_ID},user_id.is.null`);
    expect(builder.gte).toHaveBeenCalledWith("date", "2026-04-01");
    expect(builder.lte).toHaveBeenCalledWith("date", "2027-03-31");
  });

  it("期間未指定なら日付で絞らない。エラーは throw する", async () => {
    const { mock, api } = setup();
    const dbError = { message: "boom" };
    mock.queueTable("competitions", [{ data: null, error: dbError }]);

    await expect(api.getCompetitions()).rejects.toBe(dbError);
    const builder = mock.getBuilder("competitions");
    expect(builder.gte).not.toHaveBeenCalled();
    expect(builder.lte).not.toHaveBeenCalled();
  });
});

describe("RecordAPI リアルタイム購読", () => {
  type ChannelMock = { on: ReturnType<typeof vi.fn>; subscribe: ReturnType<typeof vi.fn> };
  const lastChannel = (mock: SupabaseMock): ChannelMock =>
    (mock.client.channel as unknown as ReturnType<typeof vi.fn>).mock.results.at(-1)!.value;

  it.each([
    { method: "subscribeToRecords" as const, table: "records", channel: "records-changes" },
    { method: "subscribeToCompetitions" as const, table: "competitions", channel: "competitions-changes" },
  ])("$method: userId 指定時は user_id で絞り、new がある変更だけコールバックする", async ({ method, table, channel }) => {
    const { mock, api } = setup();
    const callback = vi.fn();

    api[method](callback, "u-9");

    expect(mock.client.channel).toHaveBeenCalledWith(channel);
    const ch = lastChannel(mock);
    const [event, config, handler] = ch.on.mock.calls[0]!;
    expect(event).toBe("postgres_changes");
    expect(config).toEqual({ event: "*", schema: "public", table, filter: "user_id=eq.u-9" });
    expect(ch.subscribe).toHaveBeenCalled();

    handler({ new: { id: "x-1" } });
    handler({ new: null });
    expect(callback).toHaveBeenCalledTimes(1);
    expect(callback).toHaveBeenCalledWith({ id: "x-1" });
  });

  it.each(["subscribeToRecords", "subscribeToCompetitions"] as const)(
    "%s: userId 未指定なら filter を付けない",
    (method) => {
      const { mock, api } = setup();

      api[method](vi.fn());

      const config = lastChannel(mock).on.mock.calls[0]![1];
      expect(config).not.toHaveProperty("filter");
    },
  );
});
