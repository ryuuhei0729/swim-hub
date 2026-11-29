// =============================================================================
// relayRankings.test.ts — TeamRelayRankingsAPI
// =============================================================================
//
// 対象: packages/shared/api/teams/relayRankings.ts
//
// 検証観点:
//   - RPC `get_team_relay_rankings` に契約どおりの引数 (期間は periodToRpcArgs 経由、
//     p_limit は TEAM_RELAY_RANKING_FETCH_LIMIT) を渡す
//   - snake_case → camelCase の写像 (12列) と、legs の legIndex 昇順への並べ直し
//   - legs が null でも行を落とさず空配列にする / 退会者 (userId=null) のレグも落とさない
//   - total_time を legs の総和で置き換えない
//   - RPC エラーは加工せず re-throw / data=null は空配列
//   - hasAnyRelayRecord: count>0 で true、0・null で false、エラーは re-throw
//
// トートロジー防止: 期待値はテスト側で手書きしたリテラルと突き合わせる。

import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  TeamRelayRankingsAPI,
  TEAM_RELAY_RANKING_FETCH_LIMIT,
} from "../../api/teams/relayRankings";
import type { TeamRelayRankingFilters } from "../../types";
import { createMockQueryBuilder, createMockSupabaseClient } from "../../__mocks__/supabase";

const TEAM_ID = "team-1";

const filters = (overrides: Partial<TeamRelayRankingFilters> = {}): TeamRelayRankingFilters => ({
  relayKind: "free",
  legDistance: 50,
  poolType: 1,
  genderCategory: "female",
  period: { kind: "allTime" },
  ...overrides,
});

const rpcRow = (overrides: Record<string, unknown> = {}) => ({
  relay_record_id: "rr-1",
  relay_kind: "free",
  leg_distance: 50,
  leg_count: 4,
  pool_type: 1,
  gender_category: "female",
  total_time: 110.5,
  competition_id: "comp-1",
  competition_title: "春季大会",
  competition_date: "2026-04-01",
  relay_created_at: "2026-04-01T10:00:00Z",
  legs: [
    { legId: "l-3", legIndex: 2, userId: "u-3", displayName: "C", styleId: 1, style: "Fr", legTime: 27.5, reactionTime: 0.3 },
    { legId: "l-1", legIndex: 0, userId: "u-1", displayName: "A", styleId: 1, style: "Fr", legTime: 28.0, reactionTime: 0.65 },
    { legId: "l-4", legIndex: 3, userId: null, displayName: null, styleId: 1, style: "Fr", legTime: 27.0, reactionTime: 0.25 },
    { legId: "l-2", legIndex: 1, userId: "u-2", displayName: "B", styleId: 1, style: "Fr", legTime: 28.1, reactionTime: null },
  ],
  ...overrides,
});

describe("TeamRelayRankingsAPI.getRelayRankings", () => {
  it("RPC に契約どおりの引数を渡す (allTime は p_fiscal_year=null)", async () => {
    const client = createMockSupabaseClient({ queryData: [] });
    const api = new TeamRelayRankingsAPI(client as unknown as SupabaseClient);

    await api.getRelayRankings(TEAM_ID, filters());

    expect(client.rpc).toHaveBeenCalledTimes(1);
    expect(client.rpc).toHaveBeenCalledWith("get_team_relay_rankings", {
      p_team_id: TEAM_ID,
      p_relay_kind: "free",
      p_leg_distance: 50,
      p_pool_type: 1,
      p_gender_category: "female",
      p_fiscal_year: null,
      p_fiscal_year_or_earlier: false,
      p_limit: 500,
    });
    expect(TEAM_RELAY_RANKING_FETCH_LIMIT).toBe(500);
  });

  it("年度指定 (fiscalYearOrEarlier) は年と「以前」フラグを渡す", async () => {
    const client = createMockSupabaseClient({ queryData: [] });
    const api = new TeamRelayRankingsAPI(client as unknown as SupabaseClient);

    await api.getRelayRankings(
      TEAM_ID,
      filters({ relayKind: "medley", legDistance: 100, period: { kind: "fiscalYearOrEarlier", year: 2025 } }),
    );

    expect(client.rpc).toHaveBeenCalledWith(
      "get_team_relay_rankings",
      expect.objectContaining({
        p_relay_kind: "medley",
        p_leg_distance: 100,
        p_fiscal_year: 2025,
        p_fiscal_year_or_earlier: true,
      }),
    );
  });

  it("行を camelCase に写し、legs を legIndex 昇順に並べ直す (退会者のレグも落とさない)", async () => {
    const client = createMockSupabaseClient({ queryData: [rpcRow()] });
    const api = new TeamRelayRankingsAPI(client as unknown as SupabaseClient);

    const result = await api.getRelayRankings(TEAM_ID, filters());

    expect(result).toEqual([
      {
        relayRecordId: "rr-1",
        relayKind: "free",
        legDistance: 50,
        legCount: 4,
        poolType: 1,
        genderCategory: "female",
        // legs の総和 (110.6) で置き換えない
        totalTime: 110.5,
        competitionId: "comp-1",
        competitionTitle: "春季大会",
        competitionDate: "2026-04-01",
        relayCreatedAt: "2026-04-01T10:00:00Z",
        legs: [
          { legId: "l-1", legIndex: 0, userId: "u-1", displayName: "A", styleId: 1, style: "Fr", legTime: 28.0, reactionTime: 0.65 },
          { legId: "l-2", legIndex: 1, userId: "u-2", displayName: "B", styleId: 1, style: "Fr", legTime: 28.1, reactionTime: null },
          { legId: "l-3", legIndex: 2, userId: "u-3", displayName: "C", styleId: 1, style: "Fr", legTime: 27.5, reactionTime: 0.3 },
          { legId: "l-4", legIndex: 3, userId: null, displayName: null, styleId: 1, style: "Fr", legTime: 27.0, reactionTime: 0.25 },
        ],
      },
    ]);
  });

  it("入力の legs 配列を破壊的に並べ替えない", async () => {
    const row = rpcRow();
    const originalOrder = row.legs.map((leg) => leg.legIndex);
    const client = createMockSupabaseClient({ queryData: [row] });
    const api = new TeamRelayRankingsAPI(client as unknown as SupabaseClient);

    await api.getRelayRankings(TEAM_ID, filters());

    expect(row.legs.map((leg) => leg.legIndex)).toEqual(originalOrder);
  });

  it("legs=null・大会 null・relay_created_at null の行も落とさない", async () => {
    const client = createMockSupabaseClient({
      queryData: [
        rpcRow({
          relay_record_id: "rr-2",
          legs: null,
          competition_id: null,
          competition_title: null,
          competition_date: null,
          relay_created_at: null,
        }),
      ],
    });
    const api = new TeamRelayRankingsAPI(client as unknown as SupabaseClient);

    const result = await api.getRelayRankings(TEAM_ID, filters());

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      relayRecordId: "rr-2",
      competitionId: null,
      competitionTitle: null,
      competitionDate: null,
      relayCreatedAt: null,
      legs: [],
    });
  });

  it("data=null は空配列", async () => {
    const client = createMockSupabaseClient({ queryData: null });
    const api = new TeamRelayRankingsAPI(client as unknown as SupabaseClient);

    await expect(api.getRelayRankings(TEAM_ID, filters())).resolves.toEqual([]);
  });

  it("RPC エラーは加工せずそのまま re-throw する", async () => {
    const rpcError = { message: "function get_team_relay_rankings: not a member", code: "42501" };
    const client = createMockSupabaseClient({ queryData: null, queryError: rpcError });
    const api = new TeamRelayRankingsAPI(client as unknown as SupabaseClient);

    await expect(api.getRelayRankings(TEAM_ID, filters())).rejects.toBe(rpcError);
  });
});

describe("TeamRelayRankingsAPI.hasAnyRelayRecord", () => {
  const setup = (count: number | undefined, error: unknown = null) => {
    const client = createMockSupabaseClient();
    const builder = createMockQueryBuilder(null, error, count);
    client.from = ((() => builder) as unknown) as typeof client.from;
    const api = new TeamRelayRankingsAPI(client as unknown as SupabaseClient);
    return { api, builder };
  };

  it("count>0 なら true。team_id で head カウントを取る", async () => {
    const { api, builder } = setup(3);

    await expect(api.hasAnyRelayRecord(TEAM_ID)).resolves.toBe(true);
    expect(builder.select).toHaveBeenCalledWith("id", { count: "exact", head: true });
    expect(builder.eq).toHaveBeenCalledWith("team_id", TEAM_ID);
  });

  it("count=0 なら false", async () => {
    const { api } = setup(0);
    await expect(api.hasAnyRelayRecord(TEAM_ID)).resolves.toBe(false);
  });

  it("count が null (数えられなかった) なら false", async () => {
    const client = createMockSupabaseClient();
    const builder = createMockQueryBuilder(null, null);
    builder.then = ((onfulfilled: (v: unknown) => unknown) =>
      Promise.resolve({ data: null, error: null, count: null }).then(onfulfilled)) as typeof builder.then;
    client.from = ((() => builder) as unknown) as typeof client.from;
    const api = new TeamRelayRankingsAPI(client as unknown as SupabaseClient);

    await expect(api.hasAnyRelayRecord(TEAM_ID)).resolves.toBe(false);
  });

  it("エラーは re-throw する", async () => {
    const dbError = { message: "rls" };
    const { api } = setup(5, dbError);
    await expect(api.hasAnyRelayRecord(TEAM_ID)).rejects.toBe(dbError);
  });
});
