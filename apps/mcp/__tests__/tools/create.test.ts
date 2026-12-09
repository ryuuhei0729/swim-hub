/**
 * 作成ツール 2本 (apps/mcp/src/tools/create/<ツール名>.ts の handler) — 完了条件 A3 (書き込みの入力)・A4・A5・A6・A7 (書き込み)・A9・A2
 *
 * 仕様: docs/specs/mcp-server.md 2章 (料金・無料プランの上限・Premium の判定)・4章「共通」「作成」・13章 (PR2 の細部)
 *   - 書き込みは RPC mcp_create_practice_log / mcp_create_competition_result だけで行う (表へ直接 insert しない)
 *   - 冪等: 親の id = UUIDv5(namespace, userId + ":" + request_id)、子の id = UUIDv5(親の id, 子の通し番号)
 *   - 無料の上限: 練習タイム 18件/ログ・ラップ 3件/記録 (ゴール = 種目の距離のラップは数えない。DB のトリガと
 *     アプリの countBillableSplitTimes と同じ)。超える依頼は何も書かずに plan_limit。Premium は上限なし。判定は呼び出しのたび
 *   - エラーの code: invalid_input (field つき)・plan_limit・not_found・read_only_account・(既存の rate_limited)
 *   - 返り値: 表示形式の要約・作った行の id・already_saved。大会の記録はベストを更新したか
 *
 * RPC の代役は fixtures/createRpcFake.ts (payload と返り値の形はそのファイルの冒頭)。本物の SQL は pgTAP 43 番で見る。
 * 期待値は固定の値で書き、テストの中で計算し直さない。id の期待値だけは、本番の uuidV5 (RFC の既知の値で別に検証する) と
 * Contract の式で作る。
 *
 * ★ QA が決めた形 (Developer はこれに合わせる):
 *   モジュール   src/tools/create/create_practice_log.ts・create_competition_result.ts (definition と handler)
 *               src/tools/create/ids.ts — export const MCP_ID_NAMESPACE (UUID の文字列)・export function uuidV5(namespace, name)
 *               (Promise を返してもよい)。子の通し番号の name は "1", "2", ... (10進の文字列、1 始まり)。
 *               練習はログとタイム、大会は記録とラップを1つの通し番号で数える (順番は問わない)
 *   入力         create_practice_log:
 *                 { request_id: UUID, date: yyyy-MM-dd, title?, place?, note?,
 *                   logs: [{ style, swim_category? (Swim|Pull|Kick、既定 Swim), distance, rep_count, set_count,
 *                            circle? (秒の数値), note?, times? (["1:02.34" | "62.34", ...] セット1の1本目から順) }] (1件以上) }
 *                 times の i 番目 (0 始まり) は set_number = floor(i / rep_count) + 1、rep_number = i % rep_count + 1。
 *                 times の件数は rep_count × set_count 以下
 *               create_competition_result:
 *                 { request_id, competition: { id } | { title, date, end_date?, place?, pool },
 *                   results: [{ style, distance, time, splits? ([{ distance, time }]), reaction_time? (秒の数値), note? }] (1件以上) }
 *               入れ子のオブジェクトも知らないキーを拒否する (例: results[].pool。水路は大会の属性)
 *               件数の上限 (13.1 裁定6): logs・results は 50 件、1ログの times は 200 件、1記録の splits は 100 件。超えたら invalid_input
 *               タイムは小数第2位まで (13.1 裁定7: 62.345 は拒否)。request_id は小文字に揃えてから id を作る (裁定10)
 *               練習ログの distance は 1〜10000、rep_count は 1〜200、set_count は 1〜50 (13.2)
 *   structuredContent
 *     create_practice_log       { already_saved, practice: { id, date, title, place, note },
 *                                 logs: [{ id, style, swim_category, distance, rep_count, set_count, circle, note,
 *                                          times: [{ set_number, rep_number, time }] }] }
 *     create_competition_result { already_saved, competition: { id, title, date, end_date, place, pool },
 *                                 results: [{ id, event, time, reaction_time, splits: [{ distance, time }], note,
 *                                             is_best, previous_best }] }
 *       is_best       … 保存した後のベスト (shared の aggregateBestTimes。同じ種目・水路・引き継ぎ除外) がこの記録。
 *                       前のベストと同タイムは更新にしない (false)。同じ呼び出しに同じ種目が複数あれば、true は保存後のベストの1本だけ
 *                       (Contract 13.1 裁定3)
 *       previous_best … この呼び出しの前のベスト (表示形式)。無ければ null
 *     エラー  { code, field?, message } (既存の errorResult)。invalid_input は field = 入力の最上位のキー
 *            (入れ子は "logs" / "logs.0.times" のどちらでもよい)。not_found の field は "competition"
 */
import { describe, expect, it } from "vitest";

import { createRpcFake, PRACTICE_TIME_LIMIT_ERROR, RLS_ERROR, SPLIT_TIME_LIMIT_ERROR } from "../fixtures/createRpcFake";
import type { RpcError, Tables } from "../fixtures/supabaseFake";
import {
  buildCreateTables,
  C,
  FREE,
  ME,
  OTHER,
  PREMIUM,
  PREMIUM_CANCELED,
  PREMIUM_EXPIRED,
  PREMIUM_TRIAL,
  type SubscriptionRow,
} from "../fixtures/swimData";
import {
  callTool,
  callToolRaw,
  DEFAULT_NOW,
  expectEveryQueryFilteredByOwner,
  expectNoInternalData,
  hasToken,
  makeCtx,
  textOf,
  type ToolResult,
} from "../fixtures/toolHarness";
import { MCP_ID_NAMESPACE, uuidV5 } from "../../src/tools/create/ids";

type Obj = Record<string, unknown>;

const REQ1 = "aaaaaaaa-0000-4000-8000-000000000001";
const REQ2 = "aaaaaaaa-0000-4000-8000-000000000002";
const REQ3 = "aaaaaaaa-0000-4000-8000-000000000003";
/** REQ1 の大文字 (13.1 裁定10: 小文字に揃えてから id を作る) */
const REQ1_UPPER = "AAAAAAAA-0000-4000-8000-000000000001";
const JAPANESE = /[ぁ-んァ-ヶ一-龠]/;
const RAW_ERROR = /PGRST|violates|row-level|syntax error|ZodError|invalid_type|Expected |Invalid input|relation "|42501|23514|P0002|PREMIUM_REQUIRED/;
const UUID_V5 = /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const PRACTICE_RPC = "mcp_create_practice_log";
const COMPETITION_RPC = "mcp_create_competition_result";


function setup(
  sub: SubscriptionRow | null = FREE,
  rpc: Parameters<typeof createRpcFake>[0] = {},
  userId: string = ME,
) {
  const tables = buildCreateTables(sub);
  const { fake, ctx } = makeCtx(tables, DEFAULT_NOW, { rpc: createRpcFake({ userId, ...rpc }), userId });
  return { tables, fake, ctx };
}

function rpcCallsOf(fake: ReturnType<typeof setup>["fake"], name: string) {
  return fake.rpcCalls.filter((c) => c.name === name);
}

function payloadOf(fake: ReturnType<typeof setup>["fake"], name: string, index = 0): Obj {
  const call = rpcCallsOf(fake, name)[index];
  if (!call) throw new Error(`${name} が ${index + 1} 回目に呼ばれていない: ${JSON.stringify(fake.rpcCalls.map((c) => c.name))}`);
  expect(Object.keys(call.args)).toEqual(["p_payload"]);
  return call.args.p_payload as Obj;
}

/** id のキーを再帰的に外す (id 以外の payload の中身を厳密一致で比べるため) */
function withoutIds(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutIds);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).filter(([k]) => k !== "id").map(([k, v]) => [k, withoutIds(v)]));
  }
  return value;
}

/** 入れ子を含む全部の id (payload の中の行の id) */
function allIds(value: unknown, out: string[] = []): string[] {
  if (Array.isArray(value)) value.forEach((v) => allIds(v, out));
  else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      if (k === "id" && typeof v === "string") out.push(v);
      else allIds(v, out);
    }
  }
  return out;
}

function ok(result: ToolResult): Obj {
  expect({ isError: result.isError ?? false, sc: result.structuredContent }).toMatchObject({ isError: false });
  return result.structuredContent as Obj;
}

function counts(tables: Tables) {
  return Object.fromEntries(
    ["practices", "practice_logs", "practice_times", "competitions", "records", "split_times"].map((t) => [t, (tables[t] ?? []).length]),
  );
}

function expectError(result: ToolResult, code: string): Obj {
  expect(result.isError).toBe(true);
  const sc = (result.structuredContent ?? {}) as Obj;
  expect(sc.code).toBe(code);
  const text = textOf(result);
  expect(text).toMatch(JAPANESE);
  expect(text).not.toMatch(RAW_ERROR);
  expect(JSON.stringify(sc)).not.toMatch(RAW_ERROR);
  return sc;
}

// -----------------------------------------------------------------------------
// 入力の基準 (仕様どおりの正しい入力)
// -----------------------------------------------------------------------------
const PRACTICE_INPUT = {
  request_id: REQ1,
  date: "2026-12-09",
  title: "朝練",
  place: "市民プール",
  logs: [
    {
      style: "Fr", swim_category: "Swim", distance: 100, rep_count: 4, set_count: 2, circle: 90, note: "ハード",
      times: ["1:10.12", "1:11.00", "1:10.50", "1:09.98", "1:12.30", "1:11.85", "1:11.20", "1:10.05"],
    },
    { style: "Br", swim_category: "Kick", distance: 50, rep_count: 4, set_count: 1 },
  ],
};

/** 1つのログに n 件のタイム (rep_count = n、set_count = 1) */
function practiceWithTimes(n: number, requestId = REQ1, extraLogs: Obj[] = []) {
  return {
    request_id: requestId,
    date: "2026-12-09",
    logs: [
      { style: "Fr", distance: 50, rep_count: n, set_count: 1, times: Array.from({ length: n }, (_, i) => `${30 + (i % 10)}.50`) },
      ...extraLogs,
    ],
  };
}

const COMPETITION_INPUT = {
  request_id: REQ2,
  competition: { title: "冬季公認記録会", date: "2026-12-06", place: "辰巳", pool: "25m" },
  results: [
    {
      style: "Br", distance: 100, time: "1:02.00", reaction_time: 0.65,
      splits: [{ distance: 50, time: "29.50" }, { distance: 100, time: "1:02.00" }],
    },
    { style: "Fr", distance: 50, time: "26.70" },
    { style: "Fr", distance: 100, time: "59.00", note: "後半失速" },
    { style: "Fr", distance: 200, time: "2:10.00" },
    { style: "Fly", distance: 50, time: "28.50" },
  ],
};

function competitionWithSplits(distance: number, splits: number[], requestId = REQ2, style = "Fr") {
  return {
    request_id: requestId,
    competition: { title: "ラップの大会", date: "2026-12-06", pool: "25m" },
    results: [{ style, distance, time: "2:30.00", splits: splits.map((d, i) => ({ distance: d, time: `${30 + i}.00` })) }],
  };
}

// =============================================================================
// create_practice_log — 保存の内容と返り値
// =============================================================================
describe("create_practice_log — 保存と返り値", () => {
  it("RPC mcp_create_practice_log を1回だけ呼び、payload は仕様どおり (タイムは秒・セットと本数は並び順から)", async () => {
    const { fake, ctx } = setup();
    ok(await callTool("create_practice_log", PRACTICE_INPUT, ctx));
    expect(fake.rpcCalls.map((c) => c.name).filter((n) => n.startsWith("mcp_create_"))).toEqual([PRACTICE_RPC]);
    expect(withoutIds(payloadOf(fake, PRACTICE_RPC))).toEqual({
      practice: { date: "2026-12-09", title: "朝練", place: "市民プール", note: null },
      logs: [
        {
          style: "Fr", swim_category: "Swim", distance: 100, rep_count: 4, set_count: 2, circle: 90, note: "ハード",
          times: [
            { set_number: 1, rep_number: 1, time: 70.12 },
            { set_number: 1, rep_number: 2, time: 71 },
            { set_number: 1, rep_number: 3, time: 70.5 },
            { set_number: 1, rep_number: 4, time: 69.98 },
            { set_number: 2, rep_number: 1, time: 72.3 },
            { set_number: 2, rep_number: 2, time: 71.85 },
            { set_number: 2, rep_number: 3, time: 71.2 },
            { set_number: 2, rep_number: 4, time: 70.05 },
          ],
        },
        { style: "Br", swim_category: "Kick", distance: 50, rep_count: 4, set_count: 1, circle: null, note: null, times: [] },
      ],
    });
  });

  it("payload に user_id・team_id・created_via を入れない (本人と作成元は RPC が auth.uid() と 'mcp' で書く)", async () => {
    const { fake, ctx } = setup();
    await callTool("create_practice_log", PRACTICE_INPUT, ctx);
    const keys = JSON.stringify(payloadOf(fake, PRACTICE_RPC));
    for (const k of ["user_id", "team_id", "created_via", "created_by"]) expect({ k, found: keys.includes(`"${k}"`) }).toEqual({ k, found: false });
  });

  it("表へ直接書かない (書き込みは RPC だけ。フェイクは insert / update / delete で落ちる)", async () => {
    const { fake, ctx } = setup();
    ok(await callTool("create_practice_log", PRACTICE_INPUT, ctx));
    const writes = fake.calls.flatMap((q) => q.ops.filter((o) => ["insert", "update", "upsert", "delete"].includes(o.method)));
    expect(writes).toEqual([]);
  });

  it("swim_category を省くと Swim", async () => {
    const { fake, ctx } = setup();
    ok(await callTool("create_practice_log", { request_id: REQ1, date: "2026-12-09", logs: [{ style: "IM", distance: 200, rep_count: 1, set_count: 1 }] }, ctx));
    const logs = payloadOf(fake, PRACTICE_RPC).logs as Obj[];
    expect(withoutIds(logs)).toEqual([
      { style: "IM", swim_category: "Swim", distance: 200, rep_count: 1, set_count: 1, circle: null, note: null, times: [] },
    ]);
  });

  it("structuredContent は保存した内容を表示形式で返す (練習・ログの id つき、already_saved: false)", async () => {
    const { fake, ctx } = setup();
    const sc = ok(await callTool("create_practice_log", PRACTICE_INPUT, ctx));
    const payload = payloadOf(fake, PRACTICE_RPC);
    const pid = (payload.practice as Obj).id;
    const [l0, l1] = (payload.logs as Obj[]).map((l) => l.id);
    expect(sc).toEqual({
      already_saved: false,
      practice: { id: pid, date: "2026-12-09", title: "朝練", place: "市民プール", note: null },
      logs: [
        {
          id: l0, style: "Fr", swim_category: "Swim", distance: 100, rep_count: 4, set_count: 2, circle: 90, note: "ハード",
          times: [
            { set_number: 1, rep_number: 1, time: "1:10.12" },
            { set_number: 1, rep_number: 2, time: "1:11.00" },
            { set_number: 1, rep_number: 3, time: "1:10.50" },
            { set_number: 1, rep_number: 4, time: "1:09.98" },
            { set_number: 2, rep_number: 1, time: "1:12.30" },
            { set_number: 2, rep_number: 2, time: "1:11.85" },
            { set_number: 2, rep_number: 3, time: "1:11.20" },
            { set_number: 2, rep_number: 4, time: "1:10.05" },
          ],
        },
        { id: l1, style: "Br", swim_category: "Kick", distance: 50, rep_count: 4, set_count: 1, circle: null, note: null, times: [] },
      ],
    });
  });

  it("本文に練習の ID・日付・各タイムが表示形式で出て、生の秒数は出ない", async () => {
    const { fake, ctx } = setup();
    const result = await callTool("create_practice_log", PRACTICE_INPUT, ctx);
    const text = textOf(result);
    const pid = String((payloadOf(fake, PRACTICE_RPC).practice as Obj).id);
    expect(hasToken(text, pid)).toBe(true);
    expect(hasToken(text, "2026-12-09")).toBe(true);
    for (const t of ["1:10.12", "1:11.00", "1:09.98", "1:10.05"]) expect({ t, found: hasToken(text, t) }).toEqual({ t, found: true });
    for (const raw of ["70.12", "69.98", "70.05"]) expect({ raw, found: hasToken(text, raw) }).toEqual({ raw, found: false });
  });

  it("内部列・本人の ID を返さない (A2)", async () => {
    const { ctx } = setup();
    expectNoInternalData(await callTool("create_practice_log", PRACTICE_INPUT, ctx), [ME]);
  });

  it("タイムは 1:02.34 と 62.34 のどちらの形でも同じ秒数で保存する", async () => {
    const { fake, ctx } = setup();
    ok(await callTool("create_practice_log", { request_id: REQ1, date: "2026-12-09", logs: [{ style: "Br", distance: 100, rep_count: 2, set_count: 1, times: ["1:02.34", "62.34"] }] }, ctx));
    const times = ((payloadOf(fake, PRACTICE_RPC).logs as Obj[])[0]?.times ?? []) as Obj[];
    expect(times.map((t) => t.time)).toEqual([62.34, 62.34]);
  });

  it("タイムの件数が rep_count × set_count ちょうどなら保存する (境界)", async () => {
    const { fake, ctx } = setup();
    ok(await callTool("create_practice_log", { request_id: REQ1, date: "2026-12-09", logs: [{ style: "Fr", distance: 50, rep_count: 2, set_count: 2, times: ["31.00", "31.10", "31.20", "31.30"] }] }, ctx));
    expect(rpcCallsOf(fake, PRACTICE_RPC)).toHaveLength(1);
  });
});

// =============================================================================
// create_competition_result — 保存の内容・返り値・ベストの判定
// =============================================================================
describe("create_competition_result — 保存と返り値", () => {
  it("新しい大会: RPC mcp_create_competition_result の payload は仕様どおり (style_id は styles の id・タイムは秒)", async () => {
    const { fake, ctx } = setup();
    ok(await callTool("create_competition_result", COMPETITION_INPUT, ctx));
    expect(fake.rpcCalls.map((c) => c.name).filter((n) => n.startsWith("mcp_create_"))).toEqual([COMPETITION_RPC]);
    expect(withoutIds(payloadOf(fake, COMPETITION_RPC))).toEqual({
      competition: { mode: "new", title: "冬季公認記録会", date: "2026-12-06", end_date: null, place: "辰巳", pool_type: 0 },
      records: [
        { style_id: 10, time: 62, reaction_time: 0.65, note: null, splits: [{ distance: 50, split_time: 29.5 }, { distance: 100, split_time: 62 }] },
        { style_id: 2, time: 26.7, reaction_time: null, note: null, splits: [] },
        { style_id: 3, time: 59, reaction_time: null, note: "後半失速", splits: [] },
        { style_id: 4, time: 130, reaction_time: null, note: null, splits: [] },
        { style_id: 17, time: 28.5, reaction_time: null, note: null, splits: [] },
      ],
    });
  });

  it("新しい大会の水路 50m は pool_type 1", async () => {
    const { fake, ctx } = setup();
    ok(await callTool("create_competition_result", { ...COMPETITION_INPUT, competition: { title: "長水路の大会", date: "2026-12-06", pool: "50m" }, results: [{ style: "Br", distance: 100, time: "1:03.50" }] }, ctx));
    expect((payloadOf(fake, COMPETITION_RPC).competition as Obj).pool_type).toBe(1);
  });

  it("既存の大会 ({id}): payload の competition は { mode: existing, id } だけ (大会の行を書き換えない)", async () => {
    const { fake, ctx } = setup();
    ok(await callTool("create_competition_result", { request_id: REQ2, competition: { id: C.JAPAN }, results: [{ style: "Br", distance: 100, time: "1:03.50" }] }, ctx));
    expect(payloadOf(fake, COMPETITION_RPC).competition).toEqual({ mode: "existing", id: C.JAPAN });
  });

  it("structuredContent: 大会と各種目の結果 (表示形式)・ID・ベストの更新 (他人・引き継ぎ・別の水路の記録は比べない)", async () => {
    const { fake, ctx } = setup();
    const sc = ok(await callTool("create_competition_result", COMPETITION_INPUT, ctx));
    const payload = payloadOf(fake, COMPETITION_RPC);
    const cid = (payload.competition as Obj).id;
    const rids = (payload.records as Obj[]).map((r) => r.id);
    expect(sc).toEqual({
      already_saved: false,
      competition: { id: cid, title: "冬季公認記録会", date: "2026-12-06", end_date: null, place: "辰巳", pool: "短水路" },
      results: [
        // 前のベストは 1:02.34 (R_BR1)。他人の 59.99 は比べない
        {
          id: rids[0], event: "100m Br", time: "1:02.00", reaction_time: "0.65",
          splits: [{ distance: 50, time: "29.50" }, { distance: 100, time: "1:02.00" }], note: null, is_best: true, previous_best: "1:02.34",
        },
        // 前のベストは 26.80。引き継ぎの 26.50・他人の 24.00 は比べない
        { id: rids[1], event: "50m Fr", time: "26.70", reaction_time: null, splits: [], note: null, is_best: true, previous_best: "26.80" },
        // 本人のチームの記録 58.50 (R_TEAM2) がベスト。他人の 55.00・56.00 は比べない
        { id: rids[2], event: "100m Fr", time: "59.00", reaction_time: null, splits: [], note: "後半失速", is_best: false, previous_best: "58.50" },
        // 初めての種目
        { id: rids[3], event: "200m Fr", time: "2:10.00", reaction_time: null, splits: [], note: null, is_best: true, previous_best: null },
        // 引き継ぎの記録 (28.00) しか無い種目は、前のベスト無し
        { id: rids[4], event: "50m Fly", time: "28.50", reaction_time: null, splits: [], note: null, is_best: true, previous_best: null },
      ],
    });
  });

  it("既存の長水路の大会に入れると、長水路の記録とだけ比べる (前のベスト 1:04.00)", async () => {
    const { fake, ctx } = setup();
    const sc = ok(await callTool("create_competition_result", { request_id: REQ2, competition: { id: C.JAPAN }, results: [{ style: "Br", distance: 100, time: "1:03.50" }] }, ctx));
    const rid = (payloadOf(fake, COMPETITION_RPC).records as Obj[])[0]?.id;
    expect(sc).toEqual({
      already_saved: false,
      competition: { id: C.JAPAN, title: "日本選手権予選", date: "2026-07-20", end_date: null, place: "横浜国際プール", pool: "長水路" },
      results: [{ id: rid, event: "100m Br", time: "1:03.50", reaction_time: null, splits: [], note: null, is_best: true, previous_best: "1:04.00" }],
    });
  });

  it("ベストより遅ければ is_best: false で、前のベストを返す", async () => {
    const { ctx } = setup();
    const sc = ok(await callTool("create_competition_result", { request_id: REQ2, competition: { id: C.WINTER }, results: [{ style: "Br", distance: 100, time: "1:05.00" }] }, ctx));
    expect((sc.results as Obj[]).map((r) => ({ is_best: r.is_best, previous_best: r.previous_best }))).toEqual([{ is_best: false, previous_best: "1:02.34" }]);
  });

  // ---- 13.1 裁定3: 同タイムは更新にしない。同じ種目が複数あれば、保存後のベストの1本だけが true
  const bestFlags = (sc: Obj) => (sc.results as Obj[]).map((r) => ({ time: r.time, is_best: r.is_best, previous_best: r.previous_best }));
  const winterBr = (times: string[]) => ({
    request_id: REQ2,
    competition: { title: "予選と決勝の大会", date: "2026-12-06", pool: "25m" },
    results: times.map((time) => ({ style: "Br", distance: 100, time })),
  });

  it("前のベストと同タイム (1:02.34) は更新にしない (is_best: false)", async () => {
    const { ctx } = setup();
    const sc = ok(await callTool("create_competition_result", { request_id: REQ2, competition: { id: C.WINTER }, results: [{ style: "Br", distance: 100, time: "1:02.34" }] }, ctx));
    expect(bestFlags(sc)).toEqual([{ time: "1:02.34", is_best: false, previous_best: "1:02.34" }]);
  });

  it("予選 1:02.20・決勝 1:02.10 (どちらも前のベストより速い) は、決勝だけが is_best: true", async () => {
    const { ctx } = setup();
    const sc = ok(await callTool("create_competition_result", winterBr(["1:02.20", "1:02.10"]), ctx));
    expect(bestFlags(sc)).toEqual([
      { time: "1:02.20", is_best: false, previous_best: "1:02.34" },
      { time: "1:02.10", is_best: true, previous_best: "1:02.34" },
    ]);
  });

  it("速い方が先 (予選 1:02.10・決勝 1:02.20) なら、先の1本だけが is_best: true (並び順ではなくタイムで決まる)", async () => {
    const { ctx } = setup();
    const sc = ok(await callTool("create_competition_result", winterBr(["1:02.10", "1:02.20"]), ctx));
    expect(bestFlags(sc)).toEqual([
      { time: "1:02.10", is_best: true, previous_best: "1:02.34" },
      { time: "1:02.20", is_best: false, previous_best: "1:02.34" },
    ]);
  });

  it("2本とも前のベストより遅ければ、どちらも is_best: false", async () => {
    const { ctx } = setup();
    const sc = ok(await callTool("create_competition_result", winterBr(["1:03.00", "1:02.90"]), ctx));
    expect(bestFlags(sc)).toEqual([
      { time: "1:03.00", is_best: false, previous_best: "1:02.34" },
      { time: "1:02.90", is_best: false, previous_best: "1:02.34" },
    ]);
  });

  it("前のベストより速い同タイムの2本 (1:02.00・1:02.00) は、is_best: true がちょうど1本", async () => {
    const { ctx } = setup();
    const sc = ok(await callTool("create_competition_result", winterBr(["1:02.00", "1:02.00"]), ctx));
    const flags = bestFlags(sc);
    expect(flags.filter((f) => f.is_best === true)).toHaveLength(1);
    expect(flags.map((f) => f.previous_best)).toEqual(["1:02.34", "1:02.34"]);
  });

  it("初めての種目を2本 (2:12.00・2:10.00) 入れると、速い方だけが is_best: true で、前のベストは null", async () => {
    const { ctx } = setup();
    const sc = ok(await callTool("create_competition_result", {
      request_id: REQ2,
      competition: { title: "予選と決勝の大会", date: "2026-12-06", pool: "25m" },
      results: [{ style: "Fr", distance: 200, time: "2:12.00" }, { style: "Fr", distance: 200, time: "2:10.00" }],
    }, ctx));
    expect(bestFlags(sc)).toEqual([
      { time: "2:12.00", is_best: false, previous_best: null },
      { time: "2:10.00", is_best: true, previous_best: null },
    ]);
  });

  it("ベストの判定に読むのは本人の記録だけ (records への問い合わせに user_id = 本人。A7)", async () => {
    const { fake, ctx, tables } = setup();
    ok(await callTool("create_competition_result", COMPETITION_INPUT, ctx));
    const mine = (tables.records ?? []).filter((r) => r.user_id === ME).map((r) => String(r.id));
    expectEveryQueryFilteredByOwner(fake, mine);
  });

  it("本文に大会名・各種目・タイム・記録の ID が出て、生の秒数は出ない", async () => {
    const { fake, ctx } = setup();
    const result = await callTool("create_competition_result", COMPETITION_INPUT, ctx);
    const text = textOf(result);
    const rids = (payloadOf(fake, COMPETITION_RPC).records as Obj[]).map((r) => String(r.id));
    expect(text).toContain("冬季公認記録会");
    for (const token of ["100m Br", "1:02.00", "50m Fr", "26.70", "2:10.00", ...rids]) {
      expect({ token, found: hasToken(text, token) }).toEqual({ token, found: true });
    }
    for (const raw of ["62.00", "130.00"]) expect({ raw, found: hasToken(text, raw) }).toEqual({ raw, found: false });
  });

  it("内部列・本人の ID を返さない (A2)", async () => {
    const { ctx } = setup();
    expectNoInternalData(await callTool("create_competition_result", COMPETITION_INPUT, ctx), [ME]);
  });
});

// =============================================================================
// 13章: 他人の大会・チームの大会には付けられない (A7 の書き込み)
// =============================================================================
describe("create_competition_result — 使えない大会は not_found", () => {
  it.each([
    ["他人の個人の大会", C.OTHERS],
    ["本人が作ったチームの大会 (user_id は本人だが team_id あり)", C.TEAM_MEET],
    ["他人が作ったチームの大会", C.TEAM_BY_OTHER],
    ["存在しない大会", "c0000000-0000-4000-8000-999999999999"],
  ])("%s の id は not_found で、何も書かない", async (_label, competitionId) => {
    const { ctx, tables } = setup();
    const before = counts(tables);
    const sc = expectError(
      await callTool("create_competition_result", { request_id: REQ2, competition: { id: competitionId }, results: [{ style: "Br", distance: 100, time: "1:03.00" }] }, ctx),
      "not_found",
    );
    expect(sc.field).toBe("competition");
    expect(counts(tables)).toEqual(before);
  });

  it("本人の個人の大会なら付けられる (not_found が「何でも拒否」でないことの対)", async () => {
    const { ctx, tables } = setup();
    ok(await callTool("create_competition_result", { request_id: REQ2, competition: { id: C.WINTER }, results: [{ style: "Br", distance: 100, time: "1:03.00" }] }, ctx));
    expect(counts(tables).records).toBe(16);
  });
});

// =============================================================================
// 13章: 冪等 (A6)
// =============================================================================
describe("冪等 — request_id (A6)", () => {
  it("uuidV5 は RFC 4122 の既知の値と一致する (DNS 名前空間 + www.example.com)", async () => {
    expect(await uuidV5("6ba7b810-9dad-11d1-80b4-00c04fd430c8", "www.example.com")).toBe("2ed6657d-e927-568b-95e1-2665a8aea6a2");
  });

  it("uuidV5 は名前を UTF-8 で扱う (日本語の名前。値は node:crypto の SHA-1 で別に求めた固定値)", async () => {
    expect(await uuidV5("6ba7b810-9dad-11d1-80b4-00c04fd430c8", "日本語")).toBe("9786f370-913c-51ea-845e-7f3469bc5966");
  });

  it("MCP_ID_NAMESPACE は UUID の形", async () => {
    expect(MCP_ID_NAMESPACE).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  });

  it("練習の id = UUIDv5(namespace, 本人の id + \":\" + request_id)", async () => {
    const { fake, ctx } = setup();
    ok(await callTool("create_practice_log", PRACTICE_INPUT, ctx));
    expect((payloadOf(fake, PRACTICE_RPC).practice as Obj).id).toBe(await uuidV5(MCP_ID_NAMESPACE, `${ME}:${REQ1}`));
  });

  it("ログとタイムの id = UUIDv5(練習の id, 通し番号 1..N)。全部違う v5 の UUID", async () => {
    const { fake, ctx } = setup();
    ok(await callTool("create_practice_log", PRACTICE_INPUT, ctx));
    const payload = payloadOf(fake, PRACTICE_RPC);
    const pid = String((payload.practice as Obj).id);
    const children = allIds(payload.logs);
    expect(children).toHaveLength(10); // ログ 2 + タイム 8
    const expected = await Promise.all(Array.from({ length: 10 }, (_, i) => uuidV5(pid, String(i + 1))));
    expect([...children].sort()).toEqual([...expected].sort());
    for (const id of [pid, ...children]) expect(id).toMatch(UUID_V5);
  });

  it("大会 (新規) の id = UUIDv5(namespace, 本人:request_id)、記録とラップの id = UUIDv5(大会の id, 1..N)", async () => {
    const { fake, ctx } = setup();
    ok(await callTool("create_competition_result", COMPETITION_INPUT, ctx));
    const payload = payloadOf(fake, COMPETITION_RPC);
    const cid = String((payload.competition as Obj).id);
    expect(cid).toBe(await uuidV5(MCP_ID_NAMESPACE, `${ME}:${REQ2}`));
    const children = allIds(payload.records);
    expect(children).toHaveLength(7); // 記録 5 + ラップ 2
    const expected = await Promise.all(Array.from({ length: 7 }, (_, i) => uuidV5(cid, String(i + 1))));
    expect([...children].sort()).toEqual([...expected].sort());
  });

  it("既存の大会に付けるときも、記録とラップの id は UUIDv5(UUIDv5(namespace, 本人:request_id), 1..N)", async () => {
    const { fake, ctx } = setup();
    ok(await callTool("create_competition_result", { request_id: REQ2, competition: { id: C.WINTER }, results: [{ style: "Br", distance: 100, time: "1:03.00", splits: [{ distance: 50, time: "30.00" }] }] }, ctx));
    const key = await uuidV5(MCP_ID_NAMESPACE, `${ME}:${REQ2}`);
    const children = allIds(payloadOf(fake, COMPETITION_RPC).records);
    expect([...children].sort()).toEqual([await uuidV5(key, "1"), await uuidV5(key, "2")].sort());
  });

  it("練習: 同じ request_id で再送すると、同じ id の payload になり、行は増えず already_saved: true", async () => {
    const { fake, ctx, tables } = setup();
    const first = ok(await callTool("create_practice_log", PRACTICE_INPUT, ctx));
    const afterFirst = counts(tables);
    const second = ok(await callTool("create_practice_log", PRACTICE_INPUT, ctx));
    expect(payloadOf(fake, PRACTICE_RPC, 1)).toEqual(payloadOf(fake, PRACTICE_RPC, 0));
    expect(counts(tables)).toEqual(afterFirst);
    expect(first.already_saved).toBe(false);
    expect(second.already_saved).toBe(true);
    expect((second.practice as Obj).id).toBe((first.practice as Obj).id);
    expect((second.logs as Obj[]).map((l) => l.id).sort()).toEqual((first.logs as Obj[]).map((l) => l.id).sort());
  });

  it("大会: 同じ request_id で再送すると、行は増えず already_saved: true で、同じ記録の id を返す", async () => {
    const { fake, ctx, tables } = setup();
    const first = ok(await callTool("create_competition_result", COMPETITION_INPUT, ctx));
    const afterFirst = counts(tables);
    const second = ok(await callTool("create_competition_result", COMPETITION_INPUT, ctx));
    expect(payloadOf(fake, COMPETITION_RPC, 1)).toEqual(payloadOf(fake, COMPETITION_RPC, 0));
    expect(counts(tables)).toEqual(afterFirst);
    expect(second.already_saved).toBe(true);
    expect((second.results as Obj[]).map((r) => r.id).sort()).toEqual((first.results as Obj[]).map((r) => r.id).sort());
  });

  // ---- 13.3: 同じ request_id で別の内容を送ったら、保存済みとは返さず invalid_input (field request_id)。何も書かない
  //   比べる項目: 練習は日付・ログの件数と各ログの種目・距離・本数・セット数・タイム。大会は記録の件数と各記録の種目・距離・タイム
  //   (LLM は例の UUID を使い回しがちで、新しい内容が保存されないまま「保存済み」と返っていた)
  const REUSED = "この request_id は別の内容の登録に使われています。新しい UUID で送ってください。";
  function expectReused(result: ToolResult) {
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toEqual({ code: "invalid_input", field: "request_id", message: REUSED });
    expect(textOf(result)).toBe(REUSED);
  }
  const withLog = (i: number, patch: Obj) => ({
    ...PRACTICE_INPUT,
    logs: PRACTICE_INPUT.logs.map((l, j) => (j === i ? { ...l, ...patch } : l)),
  });
  const withResult = (i: number, patch: Obj) => ({
    ...COMPETITION_INPUT,
    results: COMPETITION_INPUT.results.map((r, j) => (j === i ? { ...r, ...patch } : r)),
  });

  it.each([
    ["日付", { ...PRACTICE_INPUT, date: "2026-12-10" }],
    ["ログの件数", { ...PRACTICE_INPUT, logs: PRACTICE_INPUT.logs.slice(0, 1) }],
    ["ログの種目", withLog(1, { style: "Ba" })],
    ["ログの距離", withLog(0, { distance: 200 })],
    ["ログの本数", withLog(0, { rep_count: 5 })],
    ["ログのセット数", withLog(1, { set_count: 2 })],
    ["ログのタイムの件数", withLog(0, { times: PRACTICE_INPUT.logs[0]?.times?.slice(0, 7) })],
    ["ログのタイム (0.01 秒)", withLog(0, { times: ["1:10.13", ...(PRACTICE_INPUT.logs[0]?.times?.slice(1) ?? [])] })],
  ] as Array<[string, Obj]>)("練習: 同じ request_id で%sが違う依頼は invalid_input (request_id) で、何も書かない", async (_label, second) => {
    const { ctx, tables } = setup();
    ok(await callTool("create_practice_log", PRACTICE_INPUT, ctx));
    const saved = JSON.stringify(tables);
    expectReused(await callTool("create_practice_log", second, ctx));
    expect(JSON.stringify(tables)).toBe(saved);
  });

  it("練習: 比べない項目 (タイトル・場所・メモ・サークル) だけが違う再送は、これまでどおり already_saved", async () => {
    const { ctx } = setup();
    const first = ok(await callTool("create_practice_log", PRACTICE_INPUT, ctx));
    const second = ok(await callTool("create_practice_log", {
      ...withLog(0, { circle: 95, note: "言い直し" }),
      title: "言い直した練習", place: "別のプール", note: "メモ",
    }, ctx));
    expect(second.already_saved).toBe(true);
    expect(second.practice).toEqual(first.practice);
  });

  it.each([
    ["記録の件数", { ...COMPETITION_INPUT, results: COMPETITION_INPUT.results.slice(0, 4) }],
    ["記録の種目", withResult(2, { style: "Ba" })],
    ["記録の距離", withResult(1, { distance: 100 })],
    ["記録のタイム (0.01 秒)", withResult(0, { time: "1:02.01" })],
  ] as Array<[string, Obj]>)("大会: 同じ request_id で%sが違う依頼は invalid_input (request_id) で、何も書かない", async (_label, second) => {
    const { ctx, tables } = setup();
    ok(await callTool("create_competition_result", COMPETITION_INPUT, ctx));
    const saved = JSON.stringify(tables);
    expectReused(await callTool("create_competition_result", second, ctx));
    expect(JSON.stringify(tables)).toBe(saved);
  });

  it("大会: 比べない項目 (メモ・リアクションタイム・ラップ・大会名) だけが違う再送は、これまでどおり already_saved", async () => {
    const { ctx } = setup();
    const first = ok(await callTool("create_competition_result", COMPETITION_INPUT, ctx));
    const second = ok(await callTool("create_competition_result", {
      ...withResult(0, { note: "言い直し", reaction_time: 0.7, splits: [{ distance: 50, time: "29.40" }] }),
      competition: { ...COMPETITION_INPUT.competition, title: "言い直した大会名" },
    }, ctx));
    expect(second.already_saved).toBe(true);
    expect((second.results as Obj[]).map((r) => r.id)).toEqual((first.results as Obj[]).map((r) => r.id));
  });

  it("大会: 記録だけが消えたあとの再送 (保存済みの記録 0件) は、件数の食い違いとして invalid_input", async () => {
    const { ctx, tables } = setup();
    const first = ok(await callTool("create_competition_result", COMPETITION_INPUT, ctx));
    const ids = new Set((first.results as Obj[]).map((r) => String(r.id)));
    tables.split_times = (tables.split_times ?? []).filter((x) => !ids.has(String(x.record_id)));
    tables.records = (tables.records ?? []).filter((x) => !ids.has(String(x.id)));
    expectReused(await callTool("create_competition_result", COMPETITION_INPUT, ctx));
    expect((tables.records ?? []).filter((x) => ids.has(String(x.id)))).toEqual([]);
  });

  it("練習: ログだけが消えたあとの再送 (保存済みのログ 0件) も、件数の食い違いとして invalid_input", async () => {
    const { ctx, tables } = setup();
    const first = ok(await callTool("create_practice_log", PRACTICE_INPUT, ctx));
    const pid = String((first.practice as Obj).id);
    tables.practice_logs = (tables.practice_logs ?? []).filter((l) => l.practice_id !== pid);
    expectReused(await callTool("create_practice_log", PRACTICE_INPUT, ctx));
  });

  it("13.3: 大会だけが消え、記録 (competition_id が null) が残ったあとの再送は、落ちずに大会 null・is_best false・previous_best null で返す", async () => {
    const { ctx, tables } = setup();
    const first = ok(await callTool("create_competition_result", COMPETITION_INPUT, ctx));
    const cid = String((first.competition as Obj).id);
    tables.competitions = (tables.competitions ?? []).filter((c) => c.id !== cid);
    for (const r of tables.records ?? []) if (r.competition_id === cid) r.competition_id = null; // ON DELETE SET NULL
    const result = await callTool("create_competition_result", COMPETITION_INPUT, ctx);
    const sc = ok(result);
    expect(sc.already_saved).toBe(true);
    expect(sc.competition).toBeNull();
    expect((sc.results as Obj[]).map((r) => ({ id: r.id, event: r.event, time: r.time, is_best: r.is_best, previous_best: r.previous_best }))).toEqual(
      (first.results as Obj[]).map((r) => ({ id: r.id, event: r.event, time: r.time, is_best: false, previous_best: null })),
    );
    expect(textOf(result)).toMatch(/[ぁ-んァ-ヶ一-龠]/);
  });

  it("他人の練習の id とぶつかったら (RPC が 23505)、他人の内容を返さずに失敗する", async () => {
    const { ctx, tables } = setup();
    const pid = await uuidV5(MCP_ID_NAMESPACE, `${ME}:${REQ1}`);
    tables.practices?.push({
      id: pid, user_id: OTHER, created_by: OTHER, team_id: null, date: "2026-12-08", title: "他人の秘密の練習", place: null, note: null,
      attendance_status: null, google_event_id: null, image_paths: [], ios_calendar_event_id: null,
      created_at: "2026-12-08T00:00:00.000Z", updated_at: "2026-12-08T00:00:00.000Z", created_via: "app",
    });
    // ハンドラが DbError を投げ、/mcp の外側 (runTool) で internal_error にする作りでもよい
    const outcome = await callTool("create_practice_log", PRACTICE_INPUT, ctx).then(
      (r) => ({ thrown: null as string | null, result: r as ToolResult | null }),
      (e: unknown) => ({ thrown: e instanceof Error ? e.name : String(e), result: null }),
    );
    if (outcome.result === null) {
      expect(outcome.thrown).toBe("DbError");
    } else {
      expect(outcome.result.isError).toBe(true);
      expect(JSON.stringify(outcome.result)).not.toContain("他人の秘密の練習");
    }
  });

  // ---- 13.1 裁定10: request_id は小文字に揃えてから id を作る
  it("大文字の request_id でも、練習の id は小文字の request_id で作った値になる", async () => {
    const { fake, ctx } = setup();
    ok(await callTool("create_practice_log", { ...PRACTICE_INPUT, request_id: REQ1_UPPER }, ctx));
    expect((payloadOf(fake, PRACTICE_RPC).practice as Obj).id).toBe(await uuidV5(MCP_ID_NAMESPACE, `${ME}:${REQ1}`));
  });

  it("練習: 小文字で送った後に大文字で再送すると、同じ id の payload で already_saved: true (行は増えない)", async () => {
    const { fake, ctx, tables } = setup();
    ok(await callTool("create_practice_log", PRACTICE_INPUT, ctx));
    const afterFirst = counts(tables);
    const second = ok(await callTool("create_practice_log", { ...PRACTICE_INPUT, request_id: REQ1_UPPER }, ctx));
    expect(payloadOf(fake, PRACTICE_RPC, 1)).toEqual(payloadOf(fake, PRACTICE_RPC, 0));
    expect(second.already_saved).toBe(true);
    expect(counts(tables)).toEqual(afterFirst);
  });

  it("大会: 大文字で送った後に小文字で再送すると、同じ id の payload で already_saved: true (行は増えない)", async () => {
    const { fake, ctx, tables } = setup();
    ok(await callTool("create_competition_result", { ...COMPETITION_INPUT, request_id: REQ2.toUpperCase() }, ctx));
    const afterFirst = counts(tables);
    const second = ok(await callTool("create_competition_result", COMPETITION_INPUT, ctx));
    expect(payloadOf(fake, COMPETITION_RPC, 1)).toEqual(payloadOf(fake, COMPETITION_RPC, 0));
    expect(second.already_saved).toBe(true);
    expect(counts(tables)).toEqual(afterFirst);
  });

  // ---- 13.2: 同じ request_id のまま大会の指定を変えた再送。返す大会とベストの比べる元は、記録が実際に入っている大会
  it("既存の長水路の大会で作った後、新しい大会の指定で再送: 記録の入っている長水路の大会を返し、ベストは長水路と比べる", async () => {
    const { ctx, tables } = setup();
    const first = ok(await callTool("create_competition_result", { request_id: REQ2, competition: { id: C.JAPAN }, results: [{ style: "Br", distance: 100, time: "1:03.50" }] }, ctx));
    const afterFirst = counts(tables);
    const sc = ok(await callTool("create_competition_result", {
      request_id: REQ2,
      competition: { title: "言い直した大会", date: "2026-07-20", pool: "25m" },
      results: [{ style: "Br", distance: 100, time: "1:03.50" }],
    }, ctx));
    expect(counts(tables)).toEqual(afterFirst);
    expect(sc).toEqual({
      already_saved: true,
      competition: { id: C.JAPAN, title: "日本選手権予選", date: "2026-07-20", end_date: null, place: "横浜国際プール", pool: "長水路" },
      results: [{ id: (first.results as Obj[])[0]?.id, event: "100m Br", time: "1:03.50", reaction_time: null, splits: [], note: null, is_best: true, previous_best: "1:04.00" }],
    });
  });

  it("新しい短水路の大会で作った後、既存の長水路の大会の id で再送: 記録の入っている短水路の大会を返し、ベストは短水路と比べる", async () => {
    const { ctx, tables } = setup();
    const first = ok(await callTool("create_competition_result", {
      request_id: REQ2,
      competition: { title: "短水路の新しい大会", date: "2026-12-06", pool: "25m" },
      results: [{ style: "Br", distance: 100, time: "1:02.10" }],
    }, ctx));
    const afterFirst = counts(tables);
    const sc = ok(await callTool("create_competition_result", { request_id: REQ2, competition: { id: C.JAPAN }, results: [{ style: "Br", distance: 100, time: "1:02.10" }] }, ctx));
    expect(counts(tables)).toEqual(afterFirst);
    expect(sc).toEqual({
      already_saved: true,
      competition: first.competition,
      results: [{ id: (first.results as Obj[])[0]?.id, event: "100m Br", time: "1:02.10", reaction_time: null, splits: [], note: null, is_best: true, previous_best: "1:02.34" }],
    });
    expect((sc.competition as Obj).pool).toBe("短水路");
  });

  it("別の request_id なら別の id", async () => {
    const { fake, ctx } = setup();
    ok(await callTool("create_practice_log", PRACTICE_INPUT, ctx));
    ok(await callTool("create_practice_log", { ...PRACTICE_INPUT, request_id: REQ3 }, ctx));
    const a = allIds(payloadOf(fake, PRACTICE_RPC, 0));
    const b = allIds(payloadOf(fake, PRACTICE_RPC, 1));
    expect(a.filter((id) => b.includes(id))).toEqual([]);
  });

  it("別の利用者が同じ request_id を使っても別の id (本人の id が名前に入る)", async () => {
    const me = setup();
    ok(await callTool("create_practice_log", PRACTICE_INPUT, me.ctx));
    const other = setup(FREE, {}, OTHER);
    ok(await callTool("create_practice_log", PRACTICE_INPUT, other.ctx));
    const a = allIds(payloadOf(me.fake, PRACTICE_RPC));
    const b = allIds(payloadOf(other.fake, PRACTICE_RPC));
    expect(a.filter((id) => b.includes(id))).toEqual([]);
  });
});

// =============================================================================
// 無料プランの上限 (A4) と Premium (A5)
// =============================================================================
describe("無料プランの上限 — 練習タイム 18件/ログ (A4)", () => {
  it("19件のタイムは何も書かずに plan_limit (上限の 18 と、絞る・分ける直し方を書く。アップグレードには誘わない)", async () => {
    const { fake, ctx, tables } = setup(FREE);
    const before = counts(tables);
    const result = await callTool("create_practice_log", practiceWithTimes(19), ctx);
    expectError(result, "plan_limit");
    expect(rpcCallsOf(fake, PRACTICE_RPC)).toEqual([]);
    expect(counts(tables)).toEqual(before);
    const text = textOf(result);
    expect(hasToken(text, "18")).toBe(true);
    expect(text).not.toContain("アップグレード");
  });

  it("18件ちょうどは保存できる (境界)", async () => {
    const { fake, ctx } = setup(FREE);
    ok(await callTool("create_practice_log", practiceWithTimes(18), ctx));
    expect((((payloadOf(fake, PRACTICE_RPC).logs as Obj[])[0]?.times ?? []) as Obj[]).length).toBe(18);
  });

  it("上限はログごと: 18件のログ 2つ (合計 36件) は保存できる", async () => {
    const { fake, ctx } = setup(FREE);
    const second = { style: "Br", distance: 50, rep_count: 18, set_count: 1, times: Array.from({ length: 18 }, () => "40.00") };
    ok(await callTool("create_practice_log", practiceWithTimes(18, REQ1, [second]), ctx));
    expect(rpcCallsOf(fake, PRACTICE_RPC)).toHaveLength(1);
  });

  it("2つ目のログだけが 19件でも、練習ごと何も書かない", async () => {
    const { fake, ctx } = setup(FREE);
    const second = { style: "Br", distance: 50, rep_count: 19, set_count: 1, times: Array.from({ length: 19 }, () => "40.00") };
    expectError(await callTool("create_practice_log", practiceWithTimes(1, REQ1, [second]), ctx), "plan_limit");
    expect(rpcCallsOf(fake, PRACTICE_RPC)).toEqual([]);
  });

  it("user_subscriptions に本人の行が無ければ無料 (他人が Premium でも本人の判定に使わない)", async () => {
    const { fake, ctx } = setup(null);
    expectError(await callTool("create_practice_log", practiceWithTimes(19), ctx), "plan_limit");
    expect(rpcCallsOf(fake, PRACTICE_RPC)).toEqual([]);
  });
});

describe("無料プランの上限 — ラップ 3件/記録 (ゴールは数えない。A4)", () => {
  it("ゴール以外のラップ 4件 (200m の 25・50・75・100) は何も書かずに plan_limit (上限の 3 を書く)", async () => {
    const { fake, ctx, tables } = setup(FREE);
    const before = counts(tables);
    const result = await callTool("create_competition_result", competitionWithSplits(200, [25, 50, 75, 100]), ctx);
    expectError(result, "plan_limit");
    expect(rpcCallsOf(fake, COMPETITION_RPC)).toEqual([]);
    expect(counts(tables)).toEqual(before);
    expect(hasToken(textOf(result), "3")).toBe(true);
    expect(textOf(result)).not.toContain("アップグレード");
  });

  it("ゴールを含む 4件 (200m の 50・100・150・200) は、数えるのが 3件なので保存できる (DB のトリガと同じ数え方)", async () => {
    const { fake, ctx } = setup(FREE);
    ok(await callTool("create_competition_result", competitionWithSplits(200, [50, 100, 150, 200]), ctx));
    expect(rpcCallsOf(fake, COMPETITION_RPC)).toHaveLength(1);
  });

  it("ゴール以外のラップ 3件ちょうどは保存できる (境界)", async () => {
    const { fake, ctx } = setup(FREE);
    ok(await callTool("create_competition_result", competitionWithSplits(200, [50, 100, 150]), ctx));
    expect(rpcCallsOf(fake, COMPETITION_RPC)).toHaveLength(1);
  });

  it("上限は記録ごと: ラップ 3件の記録 2つは保存できる。どれか1つが 4件なら全部書かない", async () => {
    const two = (d: number[]) => ({
      request_id: REQ2,
      competition: { title: "ラップの大会", date: "2026-12-06", pool: "25m" },
      results: [
        { style: "Fr", distance: 200, time: "2:10.00", splits: [50, 100, 150].map((x, i) => ({ distance: x, time: `${30 + i * 33}.00` })) },
        { style: "Br", distance: 200, time: "2:30.00", splits: d.map((x, i) => ({ distance: x, time: `${35 + i * 30}.00` })) },
      ],
    });
    const okCase = setup(FREE);
    ok(await callTool("create_competition_result", two([50, 100, 150]), okCase.ctx));
    const ngCase = setup(FREE);
    expectError(await callTool("create_competition_result", two([25, 50, 100, 150]), ngCase.ctx), "plan_limit");
    expect(rpcCallsOf(ngCase.fake, COMPETITION_RPC)).toEqual([]);
  });
});

describe("Premium (A5)", () => {
  it.each([
    ["active・期限なし", PREMIUM],
    ["trialing・期限前", PREMIUM_TRIAL],
  ])("Premium (%s) は 19件のタイムも 4件のラップも保存できる", async (_label, sub) => {
    const p = setup(sub);
    ok(await callTool("create_practice_log", practiceWithTimes(19), p.ctx));
    expect(rpcCallsOf(p.fake, PRACTICE_RPC)).toHaveLength(1);
    const c = setup(sub);
    ok(await callTool("create_competition_result", competitionWithSplits(400, [50, 100, 150, 200, 250, 300, 350]), c.ctx));
    expect(rpcCallsOf(c.fake, COMPETITION_RPC)).toHaveLength(1);
  });

  it.each([
    ["期限切れ", PREMIUM_EXPIRED],
    ["解約済み (status canceled)", PREMIUM_CANCELED],
  ])("%s は無料の上限に戻る", async (_label, sub) => {
    const { fake, ctx } = setup(sub);
    expectError(await callTool("create_practice_log", practiceWithTimes(19), ctx), "plan_limit");
    expect(rpcCallsOf(fake, PRACTICE_RPC)).toEqual([]);
  });

  it("判定は呼び出しのたび: Premium で保存した後に期限が切れると、次の呼び出しから上限が戻る (user_subscriptions を取り直す)", async () => {
    const { fake, ctx, tables } = setup(PREMIUM);
    const subQueries = () => fake.calls.filter((q) => q.table === "user_subscriptions");
    ok(await callTool("create_practice_log", practiceWithTimes(19, REQ1), ctx));
    const afterFirst = subQueries().length;
    expect(afterFirst).toBeGreaterThanOrEqual(1);
    const row = (tables.user_subscriptions ?? []).find((r) => r.id === ME);
    if (!row) throw new Error("fixture に本人の user_subscriptions が無い");
    Object.assign(row, PREMIUM_EXPIRED);
    expectError(await callTool("create_practice_log", practiceWithTimes(19, REQ3), ctx), "plan_limit");
    expect(subQueries().length).toBeGreaterThan(afterFirst);
    expect(rpcCallsOf(fake, PRACTICE_RPC)).toHaveLength(1);
  });

  it("user_subscriptions は本人の id で引く (eq(\"id\", 本人))", async () => {
    const { fake, ctx } = setup(PREMIUM);
    ok(await callTool("create_practice_log", practiceWithTimes(19), ctx));
    const subQueries = fake.calls.filter((q) => q.table === "user_subscriptions");
    expect(subQueries.length).toBeGreaterThanOrEqual(1);
    for (const q of subQueries) {
      expect(q.ops.some((o) => (o.method === "eq" && o.args[0] === "id" && o.args[1] === ME) || (o.method === "match" && (o.args[0] as Obj)?.id === ME))).toBe(true);
    }
  });

  it("判定の後に DB のトリガが上限で拒否したら (判定の直後に解約)、plan_limit で返す (生のエラーは返さない)", async () => {
    const p = setup(PREMIUM, { practiceError: PRACTICE_TIME_LIMIT_ERROR });
    expectError(await callTool("create_practice_log", practiceWithTimes(19), p.ctx), "plan_limit");
    const c = setup(PREMIUM, { competitionError: SPLIT_TIME_LIMIT_ERROR });
    expectError(await callTool("create_competition_result", competitionWithSplits(200, [25, 50, 75, 100]), c.ctx), "plan_limit");
  });
});

// =============================================================================
// 保護者 (A9)
// =============================================================================
describe("保護者アカウント — read_only_account (A9)", () => {
  it.each([
    ["create_practice_log", PRACTICE_INPUT],
    ["create_competition_result", COMPETITION_INPUT],
  ] as Array<[string, Obj]>)("%s は「このアカウントは閲覧専用です」と返し、何も書かない", async (name, input) => {
    const { ctx, tables } = setup(FREE, { guardian: true });
    const before = counts(tables);
    const result = await callTool(name, input, ctx);
    expectError(result, "read_only_account");
    expect(textOf(result)).toContain("このアカウントは閲覧専用です");
    expect(counts(tables)).toEqual(before);
  });

  it("保護者ではない 42501 (RLS の拒否など、hint が guardian_read_only でない) を read_only_account にしない", async () => {
    const { ctx } = setup(FREE, { practiceError: RLS_ERROR satisfies RpcError });
    // ハンドラが DbError を投げ、/mcp の外側 (runTool) で internal_error にする作りでもよい
    const outcome = await callTool("create_practice_log", PRACTICE_INPUT, ctx).then(
      (r) => ({ thrown: null, result: r }),
      (e: unknown) => ({ thrown: e instanceof Error ? e.name : String(e), result: null }),
    );
    if (outcome.result === null) {
      expect(outcome.thrown).toBe("DbError");
      return;
    }
    const result = outcome.result;
    expect(result.isError).toBe(true);
    expect((result.structuredContent as Obj | undefined)?.code).not.toBe("read_only_account");
    expect(textOf(result)).not.toMatch(RAW_ERROR);
  });
});

// =============================================================================
// 入力の検証 (A3)。/mcp と同じ経路 (validateInput → handler) で呼ぶ
// =============================================================================
function expectInvalid(result: ToolResult, field: string, mustMention: string[] = []) {
  const sc = expectError(result, "invalid_input");
  const f = String(sc.field ?? "");
  expect({ field: f, ok: f === field || f.startsWith(`${field}.`) || f.startsWith(`${field}[`) }).toEqual({ field: f, ok: true });
  for (const word of mustMention) expect({ word, found: textOf(result).includes(word) }).toEqual({ word, found: true });
}

const LOG = { style: "Fr", distance: 100, rep_count: 2, set_count: 1 };
const practiceWith = (patch: Obj, logPatch: Obj | null = null): Obj => ({
  request_id: REQ1,
  date: "2026-12-09",
  logs: [logPatch ? { ...LOG, ...logPatch } : LOG],
  ...patch,
});
const NEW_COMP = { title: "記録会", date: "2026-12-06", pool: "25m" };
const RESULT = { style: "Br", distance: 100, time: "1:02.34" };
const competitionWith = (patch: Obj, resultPatch: Obj | null = null): Obj => ({
  request_id: REQ2,
  competition: NEW_COMP,
  results: [resultPatch ? { ...RESULT, ...resultPatch } : RESULT],
  ...patch,
});

describe("A3 — create_practice_log の不正な入力は invalid_input で、RPC を呼ばない", () => {
  const cases: Array<[string, Obj, string, string[]?]> = [
    ["種目がホワイトボードの略記 (S1) — 使える値を示す", practiceWith({}, { style: "S1" }), "logs", ["Fr", "Br", "Ba", "Fly", "IM"]],
    ["種目が小文字 (fr) — canonical だけを受ける", practiceWith({}, { style: "fr" }), "logs"],
    ["swim_category が Drill — 使える値を示す", practiceWith({}, { swim_category: "Drill" }), "logs", ["Swim", "Pull", "Kick"]],
    ["タイムが略記 (31-2)", practiceWith({}, { times: ["31-2"] }), "logs"],
    ["タイムが文字 (abc)", practiceWith({}, { times: ["abc"] }), "logs"],
    ["タイムが 0", practiceWith({}, { times: ["0.00"] }), "logs"],
    ["タイムが負数", practiceWith({}, { times: ["-31.20"] }), "logs"],
    ["タイムの秒が 60 以上 (1:75.00)", practiceWith({}, { times: ["1:75.00"] }), "logs"],
    ["タイムが小数第3位まである (62.345。13.1 裁定7)", practiceWith({}, { times: ["62.345"] }), "logs"],
    ["ログが 51 件 (上限 50。13.1 裁定6)", practiceWith({ logs: Array.from({ length: 51 }, () => LOG) }), "logs"],
    ["1ログのタイムが 201 件 (上限 200。無料の上限より先に入力の誤り)", practiceWith({}, { rep_count: 101, set_count: 2, times: Array.from({ length: 201 }, () => "31.00") }), "logs"],
    ["タイムが rep_count × set_count より多い (2本×1セットに3件)", practiceWith({}, { times: ["31.00", "31.10", "31.20"] }), "logs"],
    ["距離が 0", practiceWith({}, { distance: 0 }), "logs"],
    ["距離が負数", practiceWith({}, { distance: -50 }), "logs"],
    ["距離が小数", practiceWith({}, { distance: 50.5 }), "logs"],
    ["本数が 0", practiceWith({}, { rep_count: 0 }), "logs"],
    ["セット数が 0", practiceWith({}, { set_count: 0 }), "logs"],
    ["距離が 10001 (上限 10000。13.2)", practiceWith({}, { distance: 10001 }), "logs"],
    ["距離が 30 億 (integer のあふれ。Phase B で internal_error になった値)", practiceWith({}, { distance: 3000000000 }), "logs"],
    ["本数が 201 (上限 200。13.2)", practiceWith({}, { rep_count: 201 }), "logs"],
    ["セット数が 51 (上限 50。13.2)", practiceWith({}, { set_count: 51 }), "logs"],
    ["ログが空", practiceWith({ logs: [] }), "logs"],
    ["ログが無い", { request_id: REQ1, date: "2026-12-09" }, "logs"],
    ["存在しない日付 (2026-02-30)", practiceWith({ date: "2026-02-30" }), "date"],
    ["日付の形が違う (2026/12/09)", practiceWith({ date: "2026/12/09" }), "date"],
    ["日付が無い", { request_id: REQ1, logs: [LOG] }, "date"],
    ["request_id が UUID でない", practiceWith({ request_id: "abc" }), "request_id"],
    ["request_id が無い", { date: "2026-12-09", logs: [LOG] }, "request_id"],
    ["知らない入力キー (user_id) — 本人を入力で変えられない", practiceWith({ user_id: OTHER }), "user_id"],
    ["知らない入力キー (team_id)", practiceWith({ team_id: "33333333-3333-4333-8333-333333333333" }), "team_id"],
    ["ログの中の知らない入力キー (pool)", practiceWith({}, { pool: "25m" }), "logs"],
  ];
  it.each(cases)("%s", async (_label, input, field, mention = []) => {
    const { fake, ctx, tables } = setup();
    const before = counts(tables);
    expectInvalid(await callToolRaw("create_practice_log", input, ctx), field, mention);
    expect(rpcCallsOf(fake, PRACTICE_RPC)).toEqual([]);
    expect(counts(tables)).toEqual(before);
  });
});

describe("A3 — create_competition_result の不正な入力は invalid_input で、RPC を呼ばない", () => {
  const cases: Array<[string, Obj, string, string[]?]> = [
    ["存在しない種目と距離の組み合わせ (50m IM)", competitionWith({}, { style: "IM", distance: 50 }), "results"],
    ["存在しない種目と距離の組み合わせ (400m Br)", competitionWith({}, { style: "Br", distance: 400 }), "results"],
    ["styles に無い距離 (75m Fr)", competitionWith({}, { style: "Fr", distance: 75 }), "results"],
    ["種目の略称が不正 (Freestyle) — 使える値を示す", competitionWith({}, { style: "Freestyle" }), "results", ["Fr", "Br", "Ba", "Fly", "IM"]],
    ["タイムが略記 (1-02-3)", competitionWith({}, { time: "1-02-3" }), "results"],
    ["タイムのピリオド区切り (1.02.34)", competitionWith({}, { time: "1.02.34" }), "results"],
    ["タイムが空", competitionWith({}, { time: "" }), "results"],
    ["タイムが小数第3位まである (1:02.345。13.1 裁定7)", competitionWith({}, { time: "1:02.345" }), "results"],
    ["ラップのタイムが小数第3位まである (29.505)", competitionWith({}, { splits: [{ distance: 50, time: "29.505" }] }), "results"],
    ["結果が 51 件 (上限 50。13.1 裁定6)", competitionWith({ results: Array.from({ length: 51 }, () => ({ style: "Fr", distance: 50, time: "30.00" })) }), "results"],
    ["タイムが無い", competitionWith({}, { time: undefined }), "results"],
    ["ラップのタイムが不正", competitionWith({}, { splits: [{ distance: 50, time: "abc" }] }), "results"],
    ["ラップの距離が種目の距離を超える (100m に 150m)", competitionWith({}, { splits: [{ distance: 150, time: "1:30.00" }] }), "results"],
    ["リアクションタイムが負数", competitionWith({}, { reaction_time: -0.1 }), "results"],
    ["結果が空", competitionWith({ results: [] }), "results"],
    ["結果の中の知らない入力キー (pool) — 水路は大会の属性", competitionWith({}, { pool: "50m" }), "results"],
    ["水路が不正 (25) — 使える値を示す", competitionWith({ competition: { ...NEW_COMP, pool: "25" } }), "competition", ["25m", "50m"]],
    ["新しい大会の水路が無い", competitionWith({ competition: { title: "記録会", date: "2026-12-06" } }), "competition"],
    ["新しい大会の名前が空", competitionWith({ competition: { ...NEW_COMP, title: "" } }), "competition"],
    ["新しい大会の日付が実在しない (2026-13-01)", competitionWith({ competition: { ...NEW_COMP, date: "2026-13-01" } }), "competition"],
    ["終了日が開始日より前", competitionWith({ competition: { ...NEW_COMP, end_date: "2026-12-05" } }), "competition"],
    ["大会の id が UUID でない", competitionWith({ competition: { id: "abc" } }), "competition"],
    ["大会の id と新しい大会の情報を両方渡す", competitionWith({ competition: { id: C.WINTER, title: "記録会" } }), "competition"],
    ["大会が無い", { request_id: REQ2, results: [RESULT] }, "competition"],
    ["request_id が UUID でない", competitionWith({ request_id: "not-a-uuid" }), "request_id"],
    ["知らない入力キー (pool) — 水路は competition に書く", competitionWith({ pool: "25m" }), "pool"],
  ];
  it.each(cases)("%s", async (_label, input, field, mention = []) => {
    const { fake, ctx, tables } = setup();
    const before = counts(tables);
    expectInvalid(await callToolRaw("create_competition_result", input, ctx), field, mention);
    expect(rpcCallsOf(fake, COMPETITION_RPC)).toEqual([]);
    expect(counts(tables)).toEqual(before);
  });

  it("ラップの距離が種目の距離と同じ (ゴール) なら受ける (上の「超える」の対)", async () => {
    const { fake, ctx } = setup();
    ok(await callToolRaw("create_competition_result", competitionWith({}, { splits: [{ distance: 50, time: "29.50" }, { distance: 100, time: "1:02.34" }] }), ctx));
    expect(rpcCallsOf(fake, COMPETITION_RPC)).toHaveLength(1);
  });

  it("終了日が開始日と同じなら受ける (上の「前」の対)", async () => {
    const { fake, ctx } = setup();
    ok(await callToolRaw("create_competition_result", competitionWith({ competition: { ...NEW_COMP, end_date: "2026-12-06" } }), ctx));
    expect(rpcCallsOf(fake, COMPETITION_RPC)).toHaveLength(1);
  });
});

// =============================================================================
// 13.1 裁定6: 配列の件数の上限 (Premium で、無料の上限と切り分けて見る)
// =============================================================================
describe("配列の件数の上限 — logs・results 50 件、times 200 件、splits 100 件 (13.1 裁定6)", () => {
  const splitsOf = (n: number) => Array.from({ length: n }, (_, i) => ({ distance: 10 * (i + 1), time: `${10 + i}.00` }));
  const mile = (n: number) => ({
    request_id: REQ2,
    competition: { title: "長距離の大会", date: "2026-12-06", pool: "25m" },
    results: [{ style: "Fr", distance: 1500, time: "16:00.00", splits: splitsOf(n) }],
  });

  it("ログ 50 件ちょうどは保存できる", async () => {
    const { fake, ctx } = setup(PREMIUM);
    ok(await callToolRaw("create_practice_log", practiceWith({ logs: Array.from({ length: 50 }, () => LOG) }), ctx));
    expect(((payloadOf(fake, PRACTICE_RPC).logs as Obj[]) ?? []).length).toBe(50);
  });

  it("1ログのタイム 200 件ちょうどは保存できる (Premium)", async () => {
    const { fake, ctx } = setup(PREMIUM);
    ok(await callToolRaw("create_practice_log", practiceWith({}, { rep_count: 200, set_count: 1, times: Array.from({ length: 200 }, () => "31.00") }), ctx));
    expect((((payloadOf(fake, PRACTICE_RPC).logs as Obj[])[0]?.times ?? []) as Obj[]).length).toBe(200);
  });

  it("1ログのタイム 201 件は Premium でも invalid_input で、RPC を呼ばない (本数 101 × セット 2 で、本数・セット数の上限には当たらない)", async () => {
    const { fake, ctx } = setup(PREMIUM);
    expectInvalid(await callToolRaw("create_practice_log", practiceWith({}, { rep_count: 101, set_count: 2, times: Array.from({ length: 201 }, () => "31.00") }), ctx), "logs");
    expect(rpcCallsOf(fake, PRACTICE_RPC)).toEqual([]);
  });

  it("結果 50 件ちょうどは保存できる", async () => {
    const { fake, ctx } = setup(PREMIUM);
    ok(await callToolRaw("create_competition_result", competitionWith({ results: Array.from({ length: 50 }, () => ({ style: "Fr", distance: 50, time: "30.00" })) }), ctx));
    expect((payloadOf(fake, COMPETITION_RPC).records as Obj[]).length).toBe(50);
  });

  it("1記録のラップ 100 件ちょうどは保存できる (Premium)", async () => {
    const { fake, ctx } = setup(PREMIUM);
    ok(await callToolRaw("create_competition_result", mile(100), ctx));
    expect((((payloadOf(fake, COMPETITION_RPC).records as Obj[])[0]?.splits ?? []) as Obj[]).length).toBe(100);
  });

  it("1記録のラップ 101 件は Premium でも invalid_input で、RPC を呼ばない", async () => {
    const { fake, ctx } = setup(PREMIUM);
    expectInvalid(await callToolRaw("create_competition_result", mile(101), ctx), "results");
    expect(rpcCallsOf(fake, COMPETITION_RPC)).toEqual([]);
  });
});

// =============================================================================
// 13.2: 練習ログの distance 1〜10000・rep_count 1〜200・set_count 1〜50 (超えたら invalid_input。上は A3 の一覧)
// =============================================================================
describe("練習ログの距離・本数・セット数の上限 (13.2)", () => {
  it("距離 10000・本数 200・セット数 50 ちょうどは保存できる (境界)", async () => {
    const { fake, ctx } = setup();
    ok(await callToolRaw("create_practice_log", practiceWith({}, { distance: 10000, rep_count: 200, set_count: 50 }), ctx));
    const log = (payloadOf(fake, PRACTICE_RPC).logs as Obj[])[0];
    expect({ distance: log?.distance, rep_count: log?.rep_count, set_count: log?.set_count }).toEqual({ distance: 10000, rep_count: 200, set_count: 50 });
  });

  it("距離 1・本数 1・セット数 1 も保存できる (下の境界)", async () => {
    const { fake, ctx } = setup();
    ok(await callToolRaw("create_practice_log", practiceWith({}, { distance: 1, rep_count: 1, set_count: 1 }), ctx));
    expect(rpcCallsOf(fake, PRACTICE_RPC)).toHaveLength(1);
  });
});

// =============================================================================
// 13.3: request_id のエラー文に具体的な UUID の例を出さない (LLM がその例をそのまま使い回す)
// =============================================================================
describe("request_id のエラー文 (13.3)", () => {
  const UUID_LIKE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
  it.each([
    ["create_practice_log", practiceWith({ request_id: "abc" })],
    ["create_competition_result", competitionWith({ request_id: "abc" })],
    ["create_practice_log", (() => { const x = practiceWith({}); delete x.request_id; return x; })()],
  ] as Array<[string, Obj]>)("%s: request_id が不正なときの文に、具体的な UUID の例が無い", async (name, input) => {
    const { ctx } = setup();
    const result = await callToolRaw(name, input, ctx);
    expectInvalid(result, "request_id");
    expect({ text: textOf(result), hasUuid: UUID_LIKE.test(textOf(result)) }).toEqual({ text: textOf(result), hasUuid: false });
  });
});
