// supabaseFake (テスト基盤) 自体の動作確認。フェイクの評価が誤っていると、読み取りツールのテストが偽の赤・偽の緑になる。
// 期待値は PostgREST の挙動 (埋め込み・!inner・or・range・single) に合わせている。
import { describe, expect, it } from "vitest";

import { createSupabaseFake, FakeUnsupportedError, parseSelect } from "./supabaseFake";
import { buildTables, C, ME, OTHER, R } from "./swimData";

type Chain = (...args: unknown[]) => Builder;
interface Builder extends PromiseLike<{ data: unknown; error: unknown; count: number | null }> {
  select: Chain;
  eq: Chain;
  gte: Chain;
  lte: Chain;
  in: Chain;
  is: Chain;
  or: Chain;
  order: Chain;
  range: Chain;
  single: Chain;
  maybeSingle: Chain;
  insert: Chain;
}

function q(fake: ReturnType<typeof createSupabaseFake>, table: string): Builder {
  return (fake.client.from as (t: string) => Builder)(table);
}

describe("supabaseFake", () => {
  it("select の埋め込みと別名を解析する", () => {
    expect(parseSelect("id, time, style:styles(style, distance), competitions!inner(title, date)")).toEqual({
      star: false,
      columns: [
        { alias: "id", name: "id" },
        { alias: "time", name: "time" },
      ],
      embeds: [
        { alias: "style", relation: "styles", inner: false, node: { star: false, columns: [{ alias: "style", name: "style" }, { alias: "distance", name: "distance" }], embeds: [] } },
        { alias: "competitions", relation: "competitions", inner: true, node: { star: false, columns: [{ alias: "title", name: "title" }, { alias: "date", name: "date" }], embeds: [] } },
      ],
    });
  });

  it("eq で絞り、引数を記録する", async () => {
    const fake = createSupabaseFake(buildTables());
    const { data } = await q(fake, "records").select("id").eq("user_id", OTHER);
    expect((data as Array<{ id: string }>).map((r) => r.id).sort()).toEqual([R.O1, R.O2, R.O3, R.O4, R.O5].sort());
    expect(fake.findOps("records", "eq")).toEqual([{ method: "eq", args: ["user_id", OTHER] }]);
  });

  it("to-one の埋め込みと、埋め込みの列への !inner の条件", async () => {
    const fake = createSupabaseFake(buildTables());
    const { data } = await q(fake, "records")
      .select("id, styles!inner(style, distance)")
      .eq("user_id", ME)
      .eq("styles.style", "Fr");
    expect((data as Array<{ id: string }>).map((r) => r.id).sort()).toEqual([R.FR1, R.FR2, R.RELAY, R.TEAM2].sort());
  });

  it("!inner でない埋め込みへの条件は、親を落とさず埋め込みを null にする", async () => {
    const fake = createSupabaseFake(buildTables());
    const { data } = await q(fake, "records").select("id, styles(style)").eq("id", R.BR1).eq("styles.style", "Fr");
    expect(data).toEqual([{ id: R.BR1, styles: null }]);
  });

  it("to-many の埋め込みと、埋め込みの並び順", async () => {
    const fake = createSupabaseFake(buildTables());
    const { data } = await q(fake, "records")
      .select("id, split_times(distance, split_time)")
      .eq("id", R.BR1)
      .order("distance", { referencedTable: "split_times", ascending: false })
      .single();
    expect(data).toEqual({ id: R.BR1, split_times: [{ distance: 100, split_time: 62.34 }, { distance: 50, split_time: 29.5 }] });
  });

  it("order (埋め込みの列を含む) と range", async () => {
    const fake = createSupabaseFake(buildTables());
    const { data } = await q(fake, "records")
      .select("id, competitions(date)")
      .eq("user_id", ME)
      .eq("style_id", 10)
      .order("competitions(date)", { ascending: false })
      .range(0, 1);
    expect((data as Array<{ id: string }>).map((r) => r.id)).toEqual([R.BR4, R.BR1]);
  });

  it("or (and の入れ子を含む)", async () => {
    const fake = createSupabaseFake(buildTables());
    const { data } = await q(fake, "competitions")
      .select("id")
      .eq("user_id", ME)
      .or(`date.gt.2026-12-08,and(date.eq.2026-11-15,id.eq.${C.WINTER})`);
    expect((data as Array<{ id: string }>).map((r) => r.id).sort()).toEqual([C.WINTER, C.YEAR_END, C.TODAY, C.TEAM_FUTURE].sort());
  });

  it("gte / lte / in / is", async () => {
    const fake = createSupabaseFake(buildTables());
    const { data } = await q(fake, "competitions")
      .select("id")
      .gte("date", "2026-12-08")
      .lte("date", "2026-12-09")
      .in("user_id", [ME])
      .is("team_id", null);
    expect((data as Array<{ id: string }>).map((r) => r.id).sort()).toEqual([C.TODAY, C.YESTERDAY].sort());
  });

  it("single は 0件なら PGRST116、maybeSingle は null", async () => {
    const fake = createSupabaseFake(buildTables());
    const single = await q(fake, "practices").select("id").eq("id", "nope").single();
    expect(single).toMatchObject({ data: null, error: { code: "PGRST116" } });
    const maybe = await q(fake, "practices").select("id").eq("id", "nope").maybeSingle();
    expect(maybe).toMatchObject({ data: null, error: null });
  });

  it("count: exact, head: true は件数だけを返す", async () => {
    const fake = createSupabaseFake(buildTables());
    const res = await q(fake, "records").select("id", { count: "exact", head: true }).eq("user_id", ME);
    expect(res).toMatchObject({ data: null, count: 10 });
  });

  it("未対応のリレーションは FakeUnsupportedError で落ちる (黙って空を返さない)", async () => {
    const fake = createSupabaseFake(buildTables());
    await expect(q(fake, "records").select("id, teams(name)")).rejects.toBeInstanceOf(FakeUnsupportedError);
  });

  it("PostgREST の max_rows (1000) を再現する: range で多く頼んでも1回は 1000 件で黙って切られる", async () => {
    const many = Array.from({ length: 1205 }, (_, i) => ({ id: String(i).padStart(5, "0"), user_id: ME }));
    const fake = createSupabaseFake({ ...buildTables(), records: many });
    const first = await q(fake, "records").select("id").eq("user_id", ME).order("id").range(0, 1999);
    expect((first.data as unknown[]).length).toBe(1000);
    const second = await q(fake, "records").select("id").eq("user_id", ME).order("id").range(1000, 1999);
    expect((second.data as unknown[]).length).toBe(205);
    const counted = await q(fake, "records").select("id", { count: "exact", head: true }).eq("user_id", ME);
    expect(counted.count).toBe(1205);
  });

  it("書き込みは落ちる", () => {
    const fake = createSupabaseFake(buildTables());
    expect(() => q(fake, "records").insert({})).toThrow(/records に直接 insert/);
  });

  it("代役の無い rpc は落ちる (読み取りツールは rpc を使わない)", () => {
    const fake = createSupabaseFake(buildTables());
    const rpc = fake.client.rpc as (name: string, args?: unknown) => unknown;
    expect(() => rpc("mcp_create_practice_log", {})).toThrow(/代役が無い/);
    expect(fake.rpcCalls).toEqual([]);
  });

  it("代役のある rpc は引数を記録し、代役の { data, error } を返す。連鎖 (single など) を挟んでも同じ", async () => {
    const fake = createSupabaseFake(buildTables(), {
      rpc: { echo: (args) => ({ data: { got: args.p_payload }, error: null }) },
    });
    const rpc = fake.client.rpc as (name: string, args?: unknown) => PromiseLike<unknown> & { single: () => PromiseLike<unknown> };
    expect(await rpc("echo", { p_payload: { a: 1 } })).toEqual({ data: { got: { a: 1 } }, error: null });
    expect(await rpc("echo", { p_payload: { a: 2 } }).single()).toEqual({ data: { got: { a: 2 } }, error: null });
    expect(fake.rpcCalls).toEqual([
      { name: "echo", args: { p_payload: { a: 1 } } },
      { name: "echo", args: { p_payload: { a: 2 } } },
    ]);
  });
});
