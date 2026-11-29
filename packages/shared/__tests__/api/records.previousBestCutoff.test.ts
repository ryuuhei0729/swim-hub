/**
 * RecordAPI.getPreviousBestTime — 比べる範囲 (getPreviousBestCutoff) がクエリに渡ること
 *
 * 修正前は、大会に紐付かない記録 (recordDate = created_at) でも `.lt("competition.date", created_at)`
 * としていた。PostgREST はタイムスタンプを UTC の日付にキャストして比べるため、同じ日の大会記録と、
 * 日本時間 0〜9 時に登録したときの前日の大会記録が比較から漏れ、遅いタイムに「ベスト」が出ていた。
 */
import { describe, expect, it, vi } from "vitest";
import { RecordAPI } from "../../api/records";

function fakeSupabase() {
  const calls: Array<{ query: number; op: string; args: unknown[] }> = [];
  let queryNo = 0;
  const client = {
    auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: "me" } } }) },
    from: () => {
      const n = queryNo++;
      const chain: Record<string, unknown> = {};
      for (const op of ["select", "eq", "neq", "gt", "lt", "lte", "is", "order", "limit"]) {
        chain[op] = (...args: unknown[]) => {
          calls.push({ query: n, op, args });
          return chain;
        };
      }
      chain.then = (resolve: (v: unknown) => unknown) =>
        Promise.resolve({ data: [], error: null }).then(resolve);
      return chain;
    },
  };
  return { client, calls };
}

const dateFilters = (calls: ReturnType<typeof fakeSupabase>["calls"]) =>
  calls.filter((c) => (c.op === "lt" || c.op === "lte") && (c.args[0] === "competition.date" || c.args[0] === "created_at"));

describe("getPreviousBestTime の比べる範囲", () => {
  it("大会に紐付かない記録: 登録した日 (日本時間) 以前の大会記録と、それより前に登録した記録", async () => {
    const { client, calls } = fakeSupabase();
    // 日本時間 2026-11-21 01:30
    await new RecordAPI(client as never).getPreviousBestTime(1, 0, "r-1", false, "2026-11-20T16:30:00+00:00");

    expect(dateFilters(calls).map((c) => [c.op, ...c.args])).toEqual([
      ["lte", "competition.date", "2026-11-21"],
      ["lt", "created_at", "2026-11-20T16:30:00+00:00"],
    ]);
  });

  it("大会記録: 前日までの大会記録と、その日の日本時間 0:00 より前に登録した記録", async () => {
    const { client, calls } = fakeSupabase();
    await new RecordAPI(client as never).getPreviousBestTime(1, 0, "r-1", false, "2026-11-20");

    expect(dateFilters(calls).map((c) => [c.op, ...c.args])).toEqual([
      ["lt", "competition.date", "2026-11-20"],
      ["lt", "created_at", "2026-11-20T00:00:00.000+09:00"],
    ]);
  });
});
