/**
 * 修正ツール 4本・削除ツール 2本 (PR2b) — 完了条件 A2・A3 (修正の入力)・A7・A9・A10 (Worker 側)・A11・A18・A19・A20 と 14章
 *
 * 仕様: docs/specs/mcp-server.md 4章「修正」「削除」「修正・削除の対象外」・14章 (PR2b の細部)
 *   - 書き込みは RPC (mcp_update_record・mcp_update_competition・mcp_update_practice_log・mcp_update_practice・
 *     mcp_delete_record・mcp_delete_practice、引数は p_payload) だけで行う (表へ直接書かない)
 *   - 対象は本人の個人の行だけ。他人・チームのものは存在しても not_found (区別しない・内容を漏らさない)
 *   - 修正の入力は変えたい項目だけ。少なくとも1項目。値の検証は作成ツールと同じ
 *   - 無料プランの上限は Worker が事前に判定せず、DB のトリガに任せる (免除の表を利用者は読めない)。拒否されたら plan_limit
 *   - 返り値: 修正は変更前と変更後 (表示形式)・対象の id・ベストが変わった種目。削除は消した内容の要約
 *   - エラーの code は invalid_input・plan_limit・not_found・read_only_account・rate_limited だけ
 *
 * RPC の代役は fixtures/updateRpcFake.ts (payload と返り値の形はそのファイルの冒頭)。本物の SQL は pgTAP 44 番で見る。
 * 期待値は fixtures/swimData.ts の早見表から求めた固定の値で書き、テストの中で計算し直さない。
 *
 * ★ QA が決めた形 (Developer はこれに合わせる):
 *   モジュール   src/tools/update/<ツール名>.ts・src/tools/delete/<ツール名>.ts (definition と handler)。definitions.ts の TOOLS に登録する
 *   入力 (どれも .strict()。id 以外は省略可で、省略した項目は変えない。null を渡せる項目は null で消す)
 *     update_my_record       { record_id, time?, reaction_time? (number|null), note? (string|null), style?, distance?,
 *                              splits? ([{distance, time}]。全部入れ替える。[] で全部消す), pool?,
 *                              competition? ({id} | {title, date, end_date?, place?, pool}) }
 *                            style・distance は片方だけでもよい (もう片方は今の記録のもの)
 *     update_my_competition  { competition_id, title?, date?, end_date? (string|null), place? (string|null), pool? }
 *     update_my_practice_log { practice_log_id, style?, swim_category? (Swim|Pull|Kick), distance?, rep_count?, set_count?,
 *                              circle? (number|null), note? (string|null),
 *                              times? (["1:02.34" | "62.34", ...] 1 本目から。全部入れ替える) }
 *     update_my_practice     { practice_id, date?, title? (string|null), place? (string|null), note? (string|null) }
 *     delete_my_record       { record_id }
 *     delete_my_practice     { practice_id }
 *   structuredContent
 *     update_my_record       { id, before: Rec, after: Rec, best_changes: Best[] }
 *       Rec  = { event: "100m Br", time: "1:02.34", reaction_time: "0.65"|null, note, pool: "短水路"|"長水路",
 *                competition: { id, title, date } | null, splits: [{ distance, time }] (距離の順) }
 *       Best = { event, pool, before: "1:02.34"|null, after: "1:02.45"|null }
 *              … 本人の記録の種目×水路ごとのベスト (shared の aggregateBestTimes。引き継ぎだけの種目は除く) を修正の前後で比べ、
 *                違うものだけ (並びは問わない)
 *     update_my_competition  { id, before: Comp, after: Comp, pool_changed_records: number, best_changes: Best[] }
 *       Comp = { title, date, end_date, place, pool }
 *     update_my_practice_log { id, before: Log, after: Log }
 *       Log  = { style, swim_category, distance, rep_count, set_count, circle, note, times: [{ set_number, rep_number, time }] }
 *     update_my_practice     { id, before: Prac, after: Prac }   Prac = { date, title, place, note }
 *     delete_my_record       { deleted: { id, event, time, date (大会の日付|null), pool, competition (大会名|null) } }
 *     delete_my_practice     { deleted: { id, date, title, log_count } }
 *   本文: 修正は「変更前 → 変更後」(例「100m Br 1:02.34 → 1:02.45」) と対象の ID。
 *         大会の水路の変更は「この大会の記録 N件の水路も 短水路 → 長水路 に変わりました」(4章の文そのまま)
 *   エラー: RPC の P0002 / 22023 の hint は入力の項目名。not_found・invalid_input の field にそのまま使える
 */
import { describe, expect, it } from "vitest";

import type { Row, Tables } from "../fixtures/supabaseFake";
import {
  buildUpdateTables,
  C,
  C2,
  FREE,
  GUARDIAN,
  L,
  L2,
  ME,
  OTHER,
  P,
  P2,
  PREMIUM,
  R,
  R2,
  TIMER_HANDOFF,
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
import { updateRpcFake, type UpdateRpcOptions } from "../fixtures/updateRpcFake";

type Obj = Record<string, unknown>;

const JAPANESE = /[ぁ-んァ-ヶ一-龠]/;
const RAW_ERROR =
  /PGRST|violates|row-level|syntax error|ZodError|invalid_type|Expected |Invalid input|relation "|42501|23514|22023|P0002|PREMIUM_REQUIRED|no_data_found|invalid_parameter_value|guardian_read_only/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MISSING = "c0000000-0000-4000-8000-999999999999";
const MISSING_RECORD = "r0000000-0000-4000-8000-999999999999";
const MISSING_PRACTICE = "p0000000-0000-4000-8000-999999999999";
const MISSING_LOG = "l0000000-0000-4000-8000-999999999999";

const UPDATE_DELETE_RPCS = [
  "mcp_update_record",
  "mcp_update_competition",
  "mcp_update_practice_log",
  "mcp_update_practice",
  "mcp_delete_record",
  "mcp_delete_practice",
];

function setup(sub: SubscriptionRow | null = FREE, rpc: UpdateRpcOptions = {}, userId: string = ME) {
  const tables = buildUpdateTables(sub);
  const { fake, ctx } = makeCtx(tables, DEFAULT_NOW, { rpc: updateRpcFake({ userId, ...rpc }), userId });
  return { tables, fake, ctx };
}
type Setup = ReturnType<typeof setup>;

function writeRpcCalls(fake: Setup["fake"]) {
  return fake.rpcCalls.filter((c) => UPDATE_DELETE_RPCS.includes(c.name));
}

/** その RPC が index 回目に呼ばれたときの p_payload (引数は p_payload だけ) */
function payloadOf(fake: Setup["fake"], name: string, index = 0): Obj {
  const call = fake.rpcCalls.filter((c) => c.name === name)[index];
  if (!call) throw new Error(`${name} が ${index + 1} 回目に呼ばれていない: ${JSON.stringify(fake.rpcCalls.map((c) => c.name))}`);
  expect(Object.keys(call.args)).toEqual(["p_payload"]);
  return call.args.p_payload as Obj;
}

function ok(result: ToolResult): Obj {
  expect({ isError: result.isError ?? false, sc: result.structuredContent }).toMatchObject({ isError: false });
  return result.structuredContent as Obj;
}

function expectError(result: ToolResult, code: string): Obj {
  expect({ isError: result.isError, sc: result.structuredContent }).toMatchObject({ isError: true, sc: { code } });
  const sc = (result.structuredContent ?? {}) as Obj;
  const text = textOf(result);
  expect(text).toMatch(JAPANESE);
  expect(text).not.toMatch(RAW_ERROR);
  expect(JSON.stringify(sc)).not.toMatch(RAW_ERROR);
  return sc;
}

function expectInvalid(result: ToolResult, field: string, mustMention: string[] = []): Obj {
  const sc = expectError(result, "invalid_input");
  const f = String(sc.field ?? "");
  expect({ field: f, ok: f === field || f.startsWith(`${field}.`) || f.startsWith(`${field}[`) }).toEqual({ field: f, ok: true });
  for (const word of mustMention) expect({ word, found: textOf(result).includes(word) }).toEqual({ word, found: true });
  return sc;
}

const snapshot = (tables: Tables) => JSON.stringify(tables);

type Best = { event: string; pool: string; before: string | null; after: string | null };
const sortBest = (list: unknown) =>
  [...((list ?? []) as Best[])].sort((a, b) => `${a.event}|${a.pool}`.localeCompare(`${b.event}|${b.pool}`));

const row = (tables: Tables, table: string, id: string): Row | undefined => (tables[table] ?? []).find((r) => r.id === id);

// -----------------------------------------------------------------------------
// fixture の早見表 (swimData.ts) から、ここで使う値:
//   R.BR1    冬季記録会 2026-11-15 (短水路・東京辰巳国際水泳場) 100m Br 1:02.34 メモ「後半バテた」 ラップ 50m 29.50・100m 1:02.34
//   100m Br 短水路の本人の記録: BR1 1:02.34 / BR4 1:02.80 / BR2 1:03.10。長水路: BR3 1:04.00 (日本選手権予選 2026-07-20)
//   100m Fr 短水路のベストは本人のチームの記録 58.50 (R.TEAM2)。50m Fr 短水路: FR1 26.80 / FR2 27.05 / R2.NOCOMP 27.50
//   C.WINTER に入っている本人の記録は BR1・FR1・RELAY・RELAY_ONLY の 4件
// -----------------------------------------------------------------------------
const BR1_BEFORE = {
  event: "100m Br",
  time: "1:02.34",
  reaction_time: null,
  note: "後半バテた",
  pool: "短水路",
  competition: { id: C.WINTER, title: "冬季記録会", date: "2026-11-15" },
  splits: [
    { distance: 50, time: "29.50" },
    { distance: 100, time: "1:02.34" },
  ],
};
const WINTER_BEFORE = { title: "冬季記録会", date: "2026-11-15", end_date: null, place: "東京辰巳国際水泳場", pool: "短水路" };
const M_FR_BEFORE = {
  style: "Fr",
  swim_category: "Swim",
  distance: 100,
  rep_count: 4,
  set_count: 2,
  circle: 90,
  note: "ハード",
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
};
/** hint splits の文 (14.2: ラップを渡さなかった場合にも、渡した場合にも通じる文) */
const SPLITS_MESSAGE = "変更後の距離を超える地点のラップがあります。ラップを、変更後の種目の距離以下の地点だけで指定し直してください。";
/** Google カレンダーと連携した練習・大会の拒否の文 (14.2。一字一句) */
const GCAL_PRACTICE_MESSAGE = "この練習は Google カレンダーと連携しています。カレンダーにも反映されるよう、SwimHub のアプリから変更してください。";
const GCAL_COMPETITION_MESSAGE = "この大会は Google カレンダーと連携しています。カレンダーにも反映されるよう、SwimHub のアプリから変更してください。";

const MORNING_BEFORE = { date: "2026-12-01", title: "朝練", place: "市民プール", note: "調子よし" };

// =============================================================================
// update_my_record — タイム・リアクション・メモ (A2・14章 返り値)
// =============================================================================
describe("update_my_record — タイム・リアクションタイム・メモ", () => {
  it("タイムだけを直す: payload は { id, set: { time } } だけ (渡さない項目は変えない)", async () => {
    const { fake, ctx } = setup();
    ok(await callTool("update_my_record", { record_id: R.BR1, time: "1:02.45" }, ctx));
    expect(writeRpcCalls(fake).map((c) => c.name)).toEqual(["mcp_update_record"]);
    expect(payloadOf(fake, "mcp_update_record")).toEqual({ id: R.BR1, set: { time: 62.45 } });
  });

  it("返り値は変更前と変更後を表示形式で並べ、ベストが変わった種目 (100m Br 短水路 1:02.34 → 1:02.45) を返す", async () => {
    const { ctx } = setup();
    const sc = ok(await callTool("update_my_record", { record_id: R.BR1, time: "1:02.45" }, ctx));
    expect(sc).toEqual({
      id: R.BR1,
      before: BR1_BEFORE,
      after: { ...BR1_BEFORE, time: "1:02.45" },
      best_changes: [{ event: "100m Br", pool: "短水路", before: "1:02.34", after: "1:02.45" }],
    });
  });

  it("本文に「100m Br 1:02.34 → 1:02.45」と記録の ID が出て、生の秒数は出ない", async () => {
    const { ctx } = setup();
    const text = textOf(await callTool("update_my_record", { record_id: R.BR1, time: "1:02.45" }, ctx));
    expect(text).toContain("100m Br 1:02.34 → 1:02.45");
    expect(hasToken(text, R.BR1)).toBe(true);
    for (const raw of ["62.34", "62.45"]) expect({ raw, found: hasToken(text, raw) }).toEqual({ raw, found: false });
  });

  it("ベストでない記録 (BR2 1:03.10 → 1:03.00) を直してもベストは変わらない (best_changes は空)", async () => {
    const { ctx } = setup();
    const sc = ok(await callTool("update_my_record", { record_id: R.BR2, time: "1:03.00" }, ctx));
    expect(sc.best_changes).toEqual([]);
    expect((sc.after as Obj).time).toBe("1:03.00");
  });

  it("note: null でメモを消す (payload の set に note: null。キーがあれば null でも書く)", async () => {
    const { fake, ctx } = setup();
    const sc = ok(await callTool("update_my_record", { record_id: R.BR1, note: null }, ctx));
    expect(payloadOf(fake, "mcp_update_record")).toEqual({ id: R.BR1, set: { note: null } });
    expect(sc.after).toEqual({ ...BR1_BEFORE, note: null });
    expect(sc.best_changes).toEqual([]);
  });

  it("リアクションタイムを 0.62 にする (表示は \"0.62\")", async () => {
    const { fake, ctx } = setup();
    const sc = ok(await callTool("update_my_record", { record_id: R.BR1, reaction_time: 0.62 }, ctx));
    expect(payloadOf(fake, "mcp_update_record")).toEqual({ id: R.BR1, set: { reaction_time: 0.62 } });
    expect((sc.after as Obj).reaction_time).toBe("0.62");
  });

  it("修正の前後で、タイムの再送 (同じ値) は同じ結果になる (冪等。14章)", async () => {
    const { ctx, tables } = setup();
    const first = ok(await callTool("update_my_record", { record_id: R.BR1, time: "1:02.45" }, ctx));
    const afterFirst = snapshot(tables);
    const second = ok(await callTool("update_my_record", { record_id: R.BR1, time: "1:02.45" }, ctx));
    expect(second.after).toEqual(first.after);
    expect(second.best_changes).toEqual([]);
    // 表の中身は updated_at 以外変わらない
    expect(snapshot(tables).replaceAll(/"updated_at":"[^"]*"/g, "")).toBe(afterFirst.replaceAll(/"updated_at":"[^"]*"/g, ""));
  });

  it("payload に user_id・team_id・created_via・created_by を入れない (作成元を変えない。14章)", async () => {
    const { fake, ctx } = setup();
    ok(await callTool("update_my_record", { record_id: R.BR1, time: "1:02.45", note: "直した" }, ctx));
    const json = JSON.stringify(payloadOf(fake, "mcp_update_record"));
    for (const k of ["user_id", "team_id", "created_via", "created_by"]) {
      expect({ k, found: json.includes(`"${k}"`) }).toEqual({ k, found: false });
    }
  });

  it("内部列・本人の ID を返さない (A2)", async () => {
    const { ctx } = setup();
    expectNoInternalData(await callTool("update_my_record", { record_id: R.BR1, time: "1:02.45" }, ctx), [ME]);
  });

  it("記録・ラップを読むなら本人の記録だけ (records に user_id = 本人、split_times は本人の記録の ID。A7)", async () => {
    const { fake, ctx, tables } = setup();
    ok(await callTool("update_my_record", { record_id: R.BR1, time: "1:02.45" }, ctx));
    const mine = (tables.records ?? []).filter((r) => r.user_id === ME).map((r) => String(r.id));
    expectEveryQueryFilteredByOwner(fake, mine);
  });
});

// =============================================================================
// update_my_record — 種目・距離とラップ (A18・4章)
// =============================================================================
describe("update_my_record — 種目・距離の変更とラップ (A18)", () => {
  it("種目だけ (Br → Fr): style_id 3 (100m Fr) になり、ゴールのラップ (100m) は残してよい", async () => {
    const { fake, ctx } = setup();
    const sc = ok(await callTool("update_my_record", { record_id: R.BR1, style: "Fr" }, ctx));
    expect(payloadOf(fake, "mcp_update_record")).toEqual({ id: R.BR1, set: { style_id: 3 } });
    expect(sc.after).toEqual({ ...BR1_BEFORE, event: "100m Fr" });
    // 100m Br 短水路のベストは BR4 1:02.80 に下がる。100m Fr 短水路は 58.50 (R.TEAM2) のまま
    expect(sortBest(sc.best_changes)).toEqual([{ event: "100m Br", pool: "短水路", before: "1:02.34", after: "1:02.80" }]);
  });

  it("距離だけ (100m → 200m): 今の種目 (Br) のまま style_id 11 になる。ラップは 200m より手前なので残る", async () => {
    const { fake, ctx } = setup();
    const sc = ok(await callTool("update_my_record", { record_id: R.BR1, distance: 200 }, ctx));
    expect(payloadOf(fake, "mcp_update_record")).toEqual({ id: R.BR1, set: { style_id: 11 } });
    expect((sc.after as Obj).event).toBe("200m Br");
    expect(sortBest(sc.best_changes)).toEqual([
      { event: "100m Br", pool: "短水路", before: "1:02.34", after: "1:02.80" },
      { event: "200m Br", pool: "短水路", before: null, after: "1:02.34" },
    ]);
  });

  it("100m → 50m で、変更後の距離を超えるラップ (100m) があり splits を渡さなければ invalid_input (splits) で何も変えない", async () => {
    const { ctx, tables } = setup();
    const before = snapshot(tables);
    const result = await callTool("update_my_record", { record_id: R.BR1, distance: 50 }, ctx);
    expectInvalid(result, "splits");
    expect(textOf(result)).toBe(SPLITS_MESSAGE);
    expect(snapshot(tables)).toBe(before);
  });

  it("100m → 50m で、ちょうど 50m のラップはゴールとして残り、拒否しない (14.1 裁定2: 変更後の距離を「超える」ラップだけが拒否の理由)", async () => {
    const { fake, ctx, tables } = setup();
    // R.BR4 (100m Br 1:02.80) にラップ 25m・50m を足す (50m を超えるラップは無い)
    tables.split_times?.push(
      { id: "s0000000-0000-4000-8000-000000000041", record_id: R.BR4, distance: 25, split_time: 14.5, created_at: "2026-12-08T03:00:00.000Z", updated_at: "2026-12-08T03:00:00.000Z" },
      { id: "s0000000-0000-4000-8000-000000000042", record_id: R.BR4, distance: 50, split_time: 29.9, created_at: "2026-12-08T03:00:00.000Z", updated_at: "2026-12-08T03:00:00.000Z" },
    );
    const sc = ok(await callTool("update_my_record", { record_id: R.BR4, distance: 50 }, ctx));
    expect(payloadOf(fake, "mcp_update_record")).toEqual({ id: R.BR4, set: { style_id: 9 } });
    expect((sc.after as Obj).event).toBe("50m Br");
    expect((sc.after as Obj).splits).toEqual([{ distance: 25, time: "14.50" }, { distance: 50, time: "29.90" }]);
  });

  it("100m → 50m で新しいラップを一緒に渡せば、種目とラップを1回の RPC で入れ替える", async () => {
    const { fake, ctx } = setup();
    const sc = ok(await callTool("update_my_record", {
      record_id: R.BR1, distance: 50, time: "29.80",
      splits: [{ distance: 25, time: "14.00" }, { distance: 50, time: "29.80" }],
    }, ctx));
    expect(writeRpcCalls(fake).map((c) => c.name)).toEqual(["mcp_update_record"]);
    expect(payloadOf(fake, "mcp_update_record")).toEqual({
      id: R.BR1,
      set: { time: 29.8, style_id: 9 },
      splits: [{ distance: 25, split_time: 14 }, { distance: 50, split_time: 29.8 }],
    });
    expect(sc.after).toEqual({
      ...BR1_BEFORE, event: "50m Br", time: "29.80",
      splits: [{ distance: 25, time: "14.00" }, { distance: 50, time: "29.80" }],
    });
  });

  it("ラップだけを入れ替える: payload は { id, set: {}, splits }", async () => {
    const { fake, ctx } = setup();
    const sc = ok(await callTool("update_my_record", { record_id: R.BR1, splits: [{ distance: 50, time: "29.40" }, { distance: 100, time: "1:02.34" }] }, ctx));
    expect(payloadOf(fake, "mcp_update_record")).toEqual({
      id: R.BR1, set: {}, splits: [{ distance: 50, split_time: 29.4 }, { distance: 100, split_time: 62.34 }],
    });
    expect((sc.after as Obj).splits).toEqual([{ distance: 50, time: "29.40" }, { distance: 100, time: "1:02.34" }]);
  });

  it("splits: [] でラップを全部消す", async () => {
    const { fake, ctx, tables } = setup();
    const sc = ok(await callTool("update_my_record", { record_id: R.BR1, splits: [] }, ctx));
    expect(payloadOf(fake, "mcp_update_record")).toEqual({ id: R.BR1, set: {}, splits: [] });
    expect((sc.after as Obj).splits).toEqual([]);
    expect((tables.split_times ?? []).filter((s) => s.record_id === R.BR1)).toEqual([]);
  });

  it("渡したラップが種目の距離を超える (100m に 150m) なら invalid_input (splits) で何も変えない", async () => {
    const { ctx, tables } = setup();
    const before = snapshot(tables);
    const result = await callToolRaw("update_my_record", { record_id: R.BR1, splits: [{ distance: 150, time: "1:30.00" }] }, ctx);
    expectInvalid(result, "splits");
    // ラップを渡した場合にも通じる文 (「ラップも一緒に指定してください」と言わない。14.2)
    expect(textOf(result)).toBe(SPLITS_MESSAGE);
    expect(snapshot(tables)).toBe(before);
  });

  it("存在しない種目と距離の組み合わせ (50m IM) は invalid_input (style か distance) で、RPC を呼ばない", async () => {
    const { fake, ctx } = setup();
    const sc = expectError(await callToolRaw("update_my_record", { record_id: R.BR1, style: "IM", distance: 50 }, ctx), "invalid_input");
    expect(["style", "distance"]).toContain(sc.field);
    expect(writeRpcCalls(fake)).toEqual([]);
  });
});

// =============================================================================
// update_my_record — 無料プランの上限は DB のトリガに任せる (A10・14章)
// =============================================================================
describe("update_my_record — 無料プランの上限 (DB のトリガ。Worker は事前に判定しない)", () => {
  const FOUR = [20, 40, 60, 80].map((d, i) => ({ distance: d, time: `${12 + i * 12}.00` }));

  it("無料でゴール以外のラップ 4件は、RPC が拒否して plan_limit (上限の 3 を書く・アップグレードに誘わない)。元のラップが残る", async () => {
    const { fake, ctx, tables } = setup(FREE);
    const before = snapshot(tables);
    const result = await callTool("update_my_record", { record_id: R.BR1, splits: FOUR }, ctx);
    const sc = expectError(result, "plan_limit");
    expect(sc.limit).toBe(3);
    expect(hasToken(textOf(result), "3")).toBe(true);
    expect(textOf(result)).not.toContain("アップグレード");
    // Worker は事前に断らず、RPC (DB のトリガ) に任せる
    expect(writeRpcCalls(fake).map((c) => c.name)).toEqual(["mcp_update_record"]);
    expect(snapshot(tables)).toBe(before);
  });

  it("無料でも、Premium の期間に入れた免除 (allowed 4) がある記録なら 4件に入れ直せる (Worker が plan で断らない)", async () => {
    const { fake, ctx } = setup(FREE, { splitExemptions: { [R.BR1]: 4 } });
    ok(await callTool("update_my_record", { record_id: R.BR1, splits: FOUR }, ctx));
    expect(writeRpcCalls(fake)).toHaveLength(1);
  });

  it("Premium なら 4件でも保存できる", async () => {
    const { ctx } = setup(PREMIUM, { premium: true });
    const sc = ok(await callTool("update_my_record", { record_id: R.BR1, splits: FOUR }, ctx));
    expect(((sc.after as Obj).splits as unknown[]).length).toBe(4);
  });
});

// =============================================================================
// update_my_record — 水路と大会の移動 (A19・A20・4章)
// =============================================================================
describe("update_my_record — 水路 (A19)", () => {
  it("大会に紐づく記録の水路を直接変える依頼は invalid_input (pool)。文で update_my_competition を案内し、何も変えない", async () => {
    const { ctx, tables } = setup();
    const before = snapshot(tables);
    expectInvalid(await callTool("update_my_record", { record_id: R.BR1, pool: "50m" }, ctx), "pool", ["update_my_competition"]);
    expect(snapshot(tables)).toBe(before);
  });

  it("大会に紐づかない記録 (R2.NOCOMP) は水路を直接変えられる: set.pool_type 1・ベストは 50m Fr 長水路が増える", async () => {
    const { fake, ctx } = setup();
    const sc = ok(await callTool("update_my_record", { record_id: R2.NOCOMP, pool: "50m" }, ctx));
    expect(payloadOf(fake, "mcp_update_record")).toEqual({ id: R2.NOCOMP, set: { pool_type: 1 } });
    expect(sc).toEqual({
      id: R2.NOCOMP,
      before: { event: "50m Fr", time: "27.50", reaction_time: null, note: null, pool: "短水路", competition: null, splits: [] },
      after: { event: "50m Fr", time: "27.50", reaction_time: null, note: null, pool: "長水路", competition: null, splits: [] },
      best_changes: [{ event: "50m Fr", pool: "長水路", before: null, after: "27.50" }],
    });
  });

  it("水路を一緒に渡した移動は、移し先が他人の大会でも not_found ではなく invalid_input (pool) が先 (本物の RPC の順序)", async () => {
    const { ctx, tables } = setup();
    const before = snapshot(tables);
    expectInvalid(await callToolRaw("update_my_record", { record_id: R2.NOCOMP, competition: { id: C.OTHERS }, pool: "25m" }, ctx), "pool");
    expect(snapshot(tables)).toBe(before);
  });

  it("別の大会へ移す依頼と水路を一緒に渡すと invalid_input (pool。水路は移し先の大会に従う)", async () => {
    const { ctx, tables } = setup();
    const before = snapshot(tables);
    expectInvalid(await callToolRaw("update_my_record", { record_id: R2.NOCOMP, competition: { id: C.JAPAN }, pool: "25m" }, ctx), "pool");
    expect(snapshot(tables)).toBe(before);
  });
});

describe("update_my_record — 別の大会へ移す (A20)", () => {
  it("本人の長水路の大会 (C.JAPAN) へ移すと、記録の水路が長水路に揃い、元の大会は残る", async () => {
    const { fake, ctx, tables } = setup();
    const sc = ok(await callTool("update_my_record", { record_id: R.BR1, competition: { id: C.JAPAN } }, ctx));
    expect(payloadOf(fake, "mcp_update_record")).toEqual({ id: R.BR1, set: {}, competition: { mode: "existing", id: C.JAPAN } });
    expect(sc.after).toEqual({
      ...BR1_BEFORE, pool: "長水路", competition: { id: C.JAPAN, title: "日本選手権予選", date: "2026-07-20" },
    });
    expect(sortBest(sc.best_changes)).toEqual([
      { event: "100m Br", pool: "短水路", before: "1:02.34", after: "1:02.80" },
      { event: "100m Br", pool: "長水路", before: "1:04.00", after: "1:02.34" },
    ]);
    expect(row(tables, "competitions", C.WINTER)).toBeTruthy();
  });

  it.each([
    ["他人の個人の大会", C.OTHERS],
    ["本人が作ったチームの大会", C.TEAM_MEET],
    ["他人が作ったチームの大会", C.TEAM_BY_OTHER],
    ["存在しない大会", MISSING],
  ])("移し先が%sなら not_found (competition) で、何も変えない・移し先の名前を出さない", async (_label, target) => {
    const { ctx, tables } = setup();
    const before = snapshot(tables);
    const result = await callTool("update_my_record", { record_id: R.BR1, competition: { id: target } }, ctx);
    const sc = expectError(result, "not_found");
    expect(sc.field).toBe("competition");
    expect(snapshot(tables)).toBe(before);
    const whole = `${textOf(result)}\n${JSON.stringify(sc)}`;
    for (const s of ["他人の大会", "チーム記録会", "合同記録会"]) expect({ s, found: whole.includes(s) }).toEqual({ s, found: false });
  });

  const NEW_COMP = { title: "新しい記録会", date: "2026-12-06", pool: "50m" };

  it("新しい大会の情報で移すと、個人の大会を作って移す (payload は mode new・pool_type 1)。元の大会は残る", async () => {
    const { fake, ctx, tables } = setup();
    const before = (tables.competitions ?? []).length;
    const sc = ok(await callTool("update_my_record", { record_id: R.BR1, competition: NEW_COMP }, ctx));
    const competition = payloadOf(fake, "mcp_update_record").competition as Obj;
    expect(String(competition.id)).toMatch(UUID);
    expect({ ...competition, id: "(id)" }).toEqual({
      mode: "new", id: "(id)", title: "新しい記録会", date: "2026-12-06", end_date: null, place: null, pool_type: 1,
    });
    expect(sc.after).toEqual({
      ...BR1_BEFORE, pool: "長水路", competition: { id: competition.id, title: "新しい記録会", date: "2026-12-06" },
    });
    expect((tables.competitions ?? []).length).toBe(before + 1);
    expect(row(tables, "competitions", C.WINTER)).toBeTruthy();
  });

  it("同じ依頼 (同じ新しい大会への移動) を再送しても大会は1つしか増えない (新しい大会の id が同じ)", async () => {
    const { fake, ctx, tables } = setup();
    const before = (tables.competitions ?? []).length;
    ok(await callTool("update_my_record", { record_id: R.BR1, competition: NEW_COMP }, ctx));
    ok(await callTool("update_my_record", { record_id: R.BR1, competition: NEW_COMP }, ctx));
    const ids = [0, 1].map((i) => (payloadOf(fake, "mcp_update_record", i).competition as Obj).id);
    expect(ids[1]).toBe(ids[0]);
    expect((tables.competitions ?? []).length).toBe(before + 1);
  });

  it("内容の違う新しい大会への移動は、別の id (前の依頼で作った大会に黙って入れない)", async () => {
    const { fake, ctx } = setup();
    ok(await callTool("update_my_record", { record_id: R.BR1, competition: NEW_COMP }, ctx));
    ok(await callTool("update_my_record", { record_id: R.BR1, competition: { ...NEW_COMP, title: "別の記録会" } }, ctx));
    const ids = [0, 1].map((i) => (payloadOf(fake, "mcp_update_record", i).competition as Obj).id);
    expect(ids[1]).not.toBe(ids[0]);
  });
});

// =============================================================================
// update_my_competition — 水路の変更でその大会の本人の記録が揃い、件数を返す (A19)
// =============================================================================
describe("update_my_competition", () => {
  it("水路を 25m → 50m: payload は { id, set: { pool_type: 1 } }、本人の記録 4件の水路が揃い、件数とベストの変化を返す", async () => {
    const { fake, ctx, tables } = setup();
    const sc = ok(await callTool("update_my_competition", { competition_id: C.WINTER, pool: "50m" }, ctx));
    expect(payloadOf(fake, "mcp_update_competition")).toEqual({ id: C.WINTER, set: { pool_type: 1 } });
    expect({ ...sc, best_changes: sortBest(sc.best_changes) }).toEqual({
      id: C.WINTER,
      before: WINTER_BEFORE,
      after: { ...WINTER_BEFORE, pool: "長水路" },
      pool_changed_records: 4,
      best_changes: [
        { event: "100m Br", pool: "短水路", before: "1:02.34", after: "1:02.80" },
        { event: "100m Br", pool: "長水路", before: "1:04.00", after: "1:02.34" },
        { event: "50m Fr", pool: "短水路", before: "26.80", after: "27.05" },
        { event: "50m Fr", pool: "長水路", before: null, after: "26.80" },
      ],
    });
    expect((tables.records ?? []).filter((r) => r.competition_id === C.WINTER).map((r) => r.pool_type)).toEqual([1, 1, 1, 1]);
  });

  it("本文に「この大会の記録 4件の水路も 短水路 → 長水路 に変わりました」と大会の ID が出る", async () => {
    const { ctx } = setup();
    const text = textOf(await callTool("update_my_competition", { competition_id: C.WINTER, pool: "50m" }, ctx));
    expect(text).toContain("この大会の記録 4件の水路も 短水路 → 長水路 に変わりました");
    expect(hasToken(text, C.WINTER)).toBe(true);
  });

  it("大会名だけを直すと、水路の件数は 0・ベストは変わらず、本文に水路の文を出さない", async () => {
    const { fake, ctx } = setup();
    const result = await callTool("update_my_competition", { competition_id: C.WINTER, title: "冬季記録会 (公認)" }, ctx);
    const sc = ok(result);
    expect(payloadOf(fake, "mcp_update_competition")).toEqual({ id: C.WINTER, set: { title: "冬季記録会 (公認)" } });
    expect(sc).toEqual({
      id: C.WINTER, before: WINTER_BEFORE, after: { ...WINTER_BEFORE, title: "冬季記録会 (公認)" }, pool_changed_records: 0, best_changes: [],
    });
    expect(textOf(result)).not.toContain("水路も");
    expect(textOf(result)).toContain("冬季記録会 → 冬季記録会 (公認)");
  });

  it("今と同じ水路 (25m) を指定しても件数は 0", async () => {
    const { ctx } = setup();
    const sc = ok(await callTool("update_my_competition", { competition_id: C.WINTER, pool: "25m" }, ctx));
    expect(sc.pool_changed_records).toBe(0);
    expect(sc.best_changes).toEqual([]);
  });

  it("end_date: null で終了日を消す (年末大会 2026-12-20〜21)", async () => {
    const { fake, ctx } = setup();
    const sc = ok(await callTool("update_my_competition", { competition_id: C.YEAR_END, end_date: null }, ctx));
    expect(payloadOf(fake, "mcp_update_competition")).toEqual({ id: C.YEAR_END, set: { end_date: null } });
    expect((sc.before as Obj).end_date).toBe("2026-12-21");
    expect((sc.after as Obj).end_date).toBeNull();
  });

  it("開始日だけを今の終了日 (12-21) より後 (12-22) にすると invalid_input (end_date) で何も変えない", async () => {
    const { ctx, tables } = setup();
    const before = snapshot(tables);
    expectInvalid(await callTool("update_my_competition", { competition_id: C.YEAR_END, date: "2026-12-22" }, ctx), "end_date");
    expect(snapshot(tables)).toBe(before);
  });

  it.each([
    ["他人の個人の大会", C.OTHERS],
    ["本人が作ったチームの大会", C.TEAM_MEET],
    ["他人が作ったチームの大会", C.TEAM_BY_OTHER],
    ["存在しない大会", MISSING],
  ])("%sは not_found (competition_id) で、何も変えない (A11・14章)", async (_label, target) => {
    const { ctx, tables } = setup();
    const before = snapshot(tables);
    const sc = expectError(await callTool("update_my_competition", { competition_id: target, pool: "50m" }, ctx), "not_found");
    expect(sc.field).toBe("competition_id");
    expect(snapshot(tables)).toBe(before);
  });
});

// =============================================================================
// update_my_practice_log — 種目・本数・セット・サークル・距離・メモ・各タイム (A10)
// =============================================================================
describe("update_my_practice_log", () => {
  const EIGHT = ["1:10.00", "1:10.10", "1:10.20", "1:10.30", "1:11.00", "1:11.10", "1:11.20", "1:11.30"];

  it("タイムを全部入れ替える: payload は { id, set: {}, times: [秒] }。返り値は変更前と変更後", async () => {
    const { fake, ctx } = setup();
    const sc = ok(await callTool("update_my_practice_log", { practice_log_id: L.M_FR, times: EIGHT }, ctx));
    expect(payloadOf(fake, "mcp_update_practice_log")).toEqual({
      id: L.M_FR, set: {}, times: [70, 70.1, 70.2, 70.3, 71, 71.1, 71.2, 71.3],
    });
    expect(sc).toEqual({
      id: L.M_FR,
      before: M_FR_BEFORE,
      after: {
        ...M_FR_BEFORE,
        times: EIGHT.map((time, i) => ({ set_number: Math.floor(i / 4) + 1, rep_number: (i % 4) + 1, time })),
      },
    });
  });

  it("本数・セット数を減らすなら、合わないタイムを残したままにはできない: times を渡さなければ invalid_input (times)", async () => {
    const { ctx, tables } = setup();
    const before = snapshot(tables);
    expectInvalid(await callTool("update_my_practice_log", { practice_log_id: L.M_FR, rep_count: 2, set_count: 1 }, ctx), "times");
    expect(snapshot(tables)).toBe(before);
  });

  it("本数・セット数と新しいタイムを一緒に渡せば、1回の RPC で入れ替える", async () => {
    const { fake, ctx } = setup();
    const sc = ok(await callTool("update_my_practice_log", { practice_log_id: L.M_FR, rep_count: 2, set_count: 1, times: ["1:09.00", "1:08.50"] }, ctx));
    expect(payloadOf(fake, "mcp_update_practice_log")).toEqual({ id: L.M_FR, set: { rep_count: 2, set_count: 1 }, times: [69, 68.5] });
    expect(sc.after).toEqual({
      ...M_FR_BEFORE, rep_count: 2, set_count: 1,
      times: [{ set_number: 1, rep_number: 1, time: "1:09.00" }, { set_number: 1, rep_number: 2, time: "1:08.50" }],
    });
  });

  it("種目・距離・サークル (null で消す)・メモだけを直す", async () => {
    const { fake, ctx } = setup();
    const sc = ok(await callTool("update_my_practice_log", { practice_log_id: L.M_FR, style: "Ba", distance: 50, circle: null, note: "フォーム重視" }, ctx));
    expect(payloadOf(fake, "mcp_update_practice_log")).toEqual({
      id: L.M_FR, set: { style: "Ba", distance: 50, circle: null, note: "フォーム重視" },
    });
    expect(sc.after).toEqual({ ...M_FR_BEFORE, style: "Ba", distance: 50, circle: null, note: "フォーム重視" });
  });

  it("swim_category を直せる (14.1 裁定4): Swim → Kick", async () => {
    const { fake, ctx } = setup();
    const sc = ok(await callTool("update_my_practice_log", { practice_log_id: L.M_FR, swim_category: "Kick" }, ctx));
    expect(payloadOf(fake, "mcp_update_practice_log")).toEqual({ id: L.M_FR, set: { swim_category: "Kick" } });
    expect(sc.after).toEqual({ ...M_FR_BEFORE, swim_category: "Kick" });
  });

  it("無料で 19 本のタイムは、RPC (DB のトリガ) が拒否して plan_limit (上限の 18 を書く)。元のタイムが残る", async () => {
    const { fake, ctx, tables } = setup(FREE);
    const before = snapshot(tables);
    const result = await callTool("update_my_practice_log", {
      practice_log_id: L.M_FR, rep_count: 19, set_count: 1, times: Array.from({ length: 19 }, () => "1:10.00"),
    }, ctx);
    const sc = expectError(result, "plan_limit");
    expect(sc.limit).toBe(18);
    expect(hasToken(textOf(result), "18")).toBe(true);
    expect(writeRpcCalls(fake).map((c) => c.name)).toEqual(["mcp_update_practice_log"]);
    expect(snapshot(tables)).toBe(before);
  });

  it("無料でも免除 (allowed 19) のあるログは 19 本に入れ直せる。Premium も入れられる", async () => {
    const input = { practice_log_id: L.M_FR, rep_count: 19, set_count: 1, times: Array.from({ length: 19 }, () => "1:10.00") };
    const exempt = setup(FREE, { timeExemptions: { [L.M_FR]: 19 } });
    ok(await callTool("update_my_practice_log", input, exempt.ctx));
    const premium = setup(PREMIUM, { premium: true });
    ok(await callTool("update_my_practice_log", input, premium.ctx));
  });

  it.each([
    ["他人のログ", L.O_FR],
    ["チームの練習の中の本人のログ (作成者は本人)", L.T_ME],
    ["他人が作ったチームの練習の中の本人のログ", L.TB_ME],
    ["チームの練習の中の他人のログ", L.T_OTHER],
    ["存在しないログ", MISSING_LOG],
  ])("%sは not_found (practice_log_id) で、何も変えない", async (_label, target) => {
    const { ctx, tables } = setup();
    const before = snapshot(tables);
    const sc = expectError(await callTool("update_my_practice_log", { practice_log_id: target, note: "書き換え" }, ctx), "not_found");
    expect(sc.field).toBe("practice_log_id");
    expect(snapshot(tables)).toBe(before);
  });
});

// =============================================================================
// update_my_practice — 練習の日付・タイトル・場所・メモ
// =============================================================================
describe("update_my_practice", () => {
  it("タイトルを直す: payload は { id, set: { title } }。返り値と本文は「朝練 → 夕練」", async () => {
    const { fake, ctx } = setup();
    const result = await callTool("update_my_practice", { practice_id: P.MORNING, title: "夕練" }, ctx);
    const sc = ok(result);
    expect(payloadOf(fake, "mcp_update_practice")).toEqual({ id: P.MORNING, set: { title: "夕練" } });
    expect(sc).toEqual({ id: P.MORNING, before: MORNING_BEFORE, after: { ...MORNING_BEFORE, title: "夕練" } });
    expect(textOf(result)).toContain("朝練 → 夕練");
    expect(hasToken(textOf(result), P.MORNING)).toBe(true);
  });

  it("日付を直し、メモを null で消す", async () => {
    const { fake, ctx } = setup();
    const sc = ok(await callTool("update_my_practice", { practice_id: P.MORNING, date: "2026-12-02", note: null }, ctx));
    expect(payloadOf(fake, "mcp_update_practice")).toEqual({ id: P.MORNING, set: { date: "2026-12-02", note: null } });
    expect(sc.after).toEqual({ ...MORNING_BEFORE, date: "2026-12-02", note: null });
  });

  it.each([
    ["他人の練習", P.OTHERS],
    ["本人が作ったチームの練習", P.TEAM],
    ["他人が作ったチームの練習", P.TEAM_BY_OTHER],
    ["存在しない練習", MISSING_PRACTICE],
  ])("%sは not_found (practice_id) で、何も変えない", async (_label, target) => {
    const { ctx, tables } = setup();
    const before = snapshot(tables);
    const sc = expectError(await callTool("update_my_practice", { practice_id: target, title: "書き換え" }, ctx), "not_found");
    expect(sc.field).toBe("practice_id");
    expect(snapshot(tables)).toBe(before);
  });
});

// =============================================================================
// 記録の対象外: 他人・チームのものは存在しても not_found (A7・A11・14章)
// =============================================================================
describe("記録の対象外 — 他人・チームの記録は not_found (A7・A11)", () => {
  const TARGETS: Array<[string, string]> = [
    ["他人の記録 (チーム管理者には RLS で見える)", R.O1],
    ["本人のチームの記録 (records.team_id あり)", R.TEAM],
    ["他人が作ったチームの大会の本人の記録", R.TEAM2],
    ["本人の記録 (team_id なし) だがチームの大会に入っている", R2.IN_TEAM_COMP],
    ["本人の記録 (team_id なし) だが、入っている大会が見えない (チームを抜けた後など。14.2)", R2.IN_HIDDEN_COMP],
    ["存在しない記録", MISSING_RECORD],
  ];

  it.each(TARGETS)("update_my_record: %sは not_found (record_id) で、何も変えない", async (_label, target) => {
    const { ctx, tables } = setup();
    const before = snapshot(tables);
    const sc = expectError(await callTool("update_my_record", { record_id: target, time: "1:00.00" }, ctx), "not_found");
    expect(sc.field).toBe("record_id");
    expect(snapshot(tables)).toBe(before);
  });

  it.each(TARGETS)("delete_my_record: %sは not_found (record_id) で、消さない", async (_label, target) => {
    const { ctx, tables } = setup();
    const before = snapshot(tables);
    const sc = expectError(await callTool("delete_my_record", { record_id: target }, ctx), "not_found");
    expect(sc.field).toBe("record_id");
    expect(snapshot(tables)).toBe(before);
  });

  it("他人・チーム・存在しない記録で、文がまったく同じ (あるかどうか・誰のものかを漏らさない。チームの案内も出さない)", async () => {
    const texts: string[] = [];
    for (const [, target] of TARGETS) {
      const { ctx } = setup();
      texts.push(textOf(await callTool("update_my_record", { record_id: target, time: "1:00.00" }, ctx)));
    }
    expect(new Set(texts).size).toBe(1);
    const text = texts[0] ?? "";
    for (const s of ["他人のメモ", "59.99", "2:20.50", "58.50", "1:05.00", "チーム記録会", "合同記録会", "チームで管理"]) {
      expect({ s, found: text.includes(s) }).toEqual({ s, found: false });
    }
  });

  it("練習でも、他人・チーム・存在しない練習の文がまったく同じ", async () => {
    const texts: string[] = [];
    for (const target of [P.OTHERS, P.TEAM, P.TEAM_BY_OTHER, MISSING_PRACTICE]) {
      const { ctx } = setup();
      texts.push(textOf(await callTool("delete_my_practice", { practice_id: target }, ctx)));
    }
    expect(new Set(texts).size).toBe(1);
    for (const s of ["他人の練習", "チーム練習", "他人のプール"]) expect({ s, found: (texts[0] ?? "").includes(s) }).toEqual({ s, found: false });
  });
});

// =============================================================================
// delete_my_record・delete_my_practice (4章「削除」・14章)
// =============================================================================
describe("delete_my_record", () => {
  it("payload は { id } だけ。消した内容 (種目・タイム・日付・水路・大会名) を返し、記録とラップが消える", async () => {
    const { fake, ctx, tables } = setup();
    const result = await callTool("delete_my_record", { record_id: R.BR1 }, ctx);
    const sc = ok(result);
    expect(writeRpcCalls(fake).map((c) => c.name)).toEqual(["mcp_delete_record"]);
    expect(payloadOf(fake, "mcp_delete_record")).toEqual({ id: R.BR1 });
    expect(sc.deleted).toEqual({ id: R.BR1, event: "100m Br", time: "1:02.34", date: "2026-11-15", pool: "短水路", competition: "冬季記録会" });
    expect(row(tables, "records", R.BR1)).toBeUndefined();
    expect((tables.split_times ?? []).filter((s) => s.record_id === R.BR1)).toEqual([]);
    // タイマーの受け渡しは行が残り、参照だけが外れる (外部キー ON DELETE SET NULL。pgTAP 44 で実 DB を見る)
    expect(row(tables, "timer_handoffs", TIMER_HANDOFF)?.consumed_record_id).toBeNull();
  });

  it("本文に記録の ID・種目・タイム・日付が出る", async () => {
    const { ctx } = setup();
    const text = textOf(await callTool("delete_my_record", { record_id: R.BR1 }, ctx));
    for (const token of [R.BR1, "100m Br", "1:02.34", "2026-11-15"]) expect({ token, found: hasToken(text, token) }).toEqual({ token, found: true });
  });

  it("大会に紐づかない記録は、日付・大会名が null", async () => {
    const { ctx } = setup();
    const sc = ok(await callTool("delete_my_record", { record_id: R2.NOCOMP }, ctx));
    expect(sc.deleted).toEqual({ id: R2.NOCOMP, event: "50m Fr", time: "27.50", date: null, pool: "短水路", competition: null });
  });

  it("再送 (すでに消えている) は not_found (record_id)", async () => {
    const { ctx } = setup();
    ok(await callTool("delete_my_record", { record_id: R.BR1 }, ctx));
    const sc = expectError(await callTool("delete_my_record", { record_id: R.BR1 }, ctx), "not_found");
    expect(sc.field).toBe("record_id");
  });

  it("内部列・本人の ID を返さない (A2)", async () => {
    const { ctx } = setup();
    expectNoInternalData(await callTool("delete_my_record", { record_id: R.BR1 }, ctx), [ME]);
  });
});

describe("delete_my_practice", () => {
  it("payload は { id } だけ。消した内容 (日付・タイトル・メニューの件数) を返し、練習・ログ・タイムが消える", async () => {
    const { fake, ctx, tables } = setup();
    const result = await callTool("delete_my_practice", { practice_id: P.MORNING }, ctx);
    const sc = ok(result);
    expect(payloadOf(fake, "mcp_delete_practice")).toEqual({ id: P.MORNING });
    expect(sc.deleted).toEqual({ id: P.MORNING, date: "2026-12-01", title: "朝練", log_count: 2 });
    expect(row(tables, "practices", P.MORNING)).toBeUndefined();
    expect((tables.practice_logs ?? []).filter((l) => l.practice_id === P.MORNING)).toEqual([]);
    expect((tables.practice_times ?? []).filter((t) => t.practice_log_id === L.M_FR)).toEqual([]);
    for (const token of [P.MORNING, "2026-12-01"]) expect({ token, found: hasToken(textOf(result), token) }).toEqual({ token, found: true });
  });

  it("再送は not_found (practice_id)", async () => {
    const { ctx } = setup();
    ok(await callTool("delete_my_practice", { practice_id: P.MORNING }, ctx));
    const sc = expectError(await callTool("delete_my_practice", { practice_id: P.MORNING }, ctx), "not_found");
    expect(sc.field).toBe("practice_id");
  });

  it.each([
    ["他人の練習", P.OTHERS],
    ["本人が作ったチームの練習 (他のメンバーのログが入っている)", P.TEAM],
    ["他人が作ったチームの練習", P.TEAM_BY_OTHER],
  ])("%sは not_found で、練習もログも消さない", async (_label, target) => {
    const { ctx, tables } = setup();
    const before = snapshot(tables);
    expectError(await callTool("delete_my_practice", { practice_id: target }, ctx), "not_found");
    expect(snapshot(tables)).toBe(before);
  });
});

// =============================================================================
// 保護者 (A9): 対象が見つからなくても「閲覧専用」を先に返す
// =============================================================================
describe("保護者アカウント — read_only_account (A9)", () => {
  const CALLS: Array<[string, Obj]> = [
    ["update_my_record", { record_id: R.BR1, time: "1:00.00" }],
    // 種目・距離の片方だけ: Worker が今の記録を探して見つからなくても、not_found ではなく閲覧専用 (14.2)
    ["update_my_record", { record_id: R.BR1, style: "Fr" }],
    ["update_my_record", { record_id: R.BR1, distance: 200 }],
    ["update_my_competition", { competition_id: C.WINTER, title: "x" }],
    ["update_my_practice_log", { practice_log_id: L.M_FR, note: "x" }],
    ["update_my_practice", { practice_id: P.MORNING, title: "x" }],
    ["delete_my_record", { record_id: R.BR1 }],
    ["delete_my_practice", { practice_id: P.MORNING }],
  ];

  it.each(CALLS)("%s は「このアカウントは閲覧専用です」と返し、何も変えない (保護者は自分の行を持たないので not_found より先に判定する)", async (name, input) => {
    const { ctx, tables } = setup(FREE, { guardian: true }, GUARDIAN);
    const before = snapshot(tables);
    const result = await callTool(name, input, ctx);
    expectError(result, "read_only_account");
    expect(textOf(result)).toContain("このアカウントは閲覧専用です");
    // 作成ツールの文 (「記録を作成できません」) のままにしない
    expect(textOf(result)).not.toContain("作成");
    expect(snapshot(tables)).toBe(before);
  });
});

// =============================================================================
// 表へ直接書かない (書き込みは RPC だけ。フェイクは insert / update / delete で落ちる)
// =============================================================================
describe("書き込みは RPC だけ", () => {
  it.each([
    ["update_my_record", { record_id: R.BR1, time: "1:02.45", splits: [{ distance: 50, time: "29.40" }] }],
    ["update_my_competition", { competition_id: C.WINTER, pool: "50m" }],
    ["update_my_practice_log", { practice_log_id: L.M_FR, times: ["1:10.00"] }],
    ["update_my_practice", { practice_id: P.MORNING, title: "夕練" }],
    ["delete_my_record", { record_id: R.BR1 }],
    ["delete_my_practice", { practice_id: P.MORNING }],
  ] as Array<[string, Obj]>)("%s は RPC を1回だけ呼び、表へ insert / update / delete しない", async (name, input) => {
    const { fake, ctx } = setup();
    ok(await callTool(name, input, ctx));
    expect(writeRpcCalls(fake)).toHaveLength(1);
    const writes = fake.calls.flatMap((q) => q.ops.filter((o) => ["insert", "update", "upsert", "delete"].includes(o.method)));
    expect(writes).toEqual([]);
  });
});

// =============================================================================
// A3 — 修正・削除の不正な入力は invalid_input で、RPC を呼ばない (/mcp と同じ経路: validateInput → handler)
// =============================================================================
const NEW_COMP_OK = { title: "記録会", date: "2026-12-06", pool: "25m" };

const INVALID: Array<[string, string, Obj, string, string[]?]> = [
  // update_my_record
  ["update_my_record", "record_id が無い", { time: "1:00.00" }, "record_id"],
  ["update_my_record", "record_id が UUID でない", { record_id: "abc", time: "1:00.00" }, "record_id"],
  ["update_my_record", "タイムが小数第3位まである (1:02.345)", { record_id: R.BR1, time: "1:02.345" }, "time"],
  ["update_my_record", "タイムが略記 (31-2)", { record_id: R.BR1, time: "31-2" }, "time"],
  ["update_my_record", "タイムが 0", { record_id: R.BR1, time: "0.00" }, "time"],
  ["update_my_record", "タイムの秒が 60 以上 (1:75.00)", { record_id: R.BR1, time: "1:75.00" }, "time"],
  ["update_my_record", "種目の略称が不正 (Freestyle) — 使える値を示す", { record_id: R.BR1, style: "Freestyle" }, "style", ["Fr", "Br", "Ba", "Fly", "IM"]],
  ["update_my_record", "距離が 0", { record_id: R.BR1, distance: 0 }, "distance"],
  ["update_my_record", "距離が 10001", { record_id: R.BR1, distance: 10001 }, "distance"],
  ["update_my_record", "水路が不正 (25) — 使える値を示す", { record_id: R2.NOCOMP, pool: "25" }, "pool", ["25m", "50m"]],
  ["update_my_record", "ラップのタイムが不正", { record_id: R.BR1, splits: [{ distance: 50, time: "abc" }] }, "splits"],
  ["update_my_record", "ラップが 101 件 (上限 100)", { record_id: R.BR1, splits: Array.from({ length: 101 }, (_, i) => ({ distance: i + 1, time: "10.00" })) }, "splits"],
  ["update_my_record", "ラップの中の知らない入力キー (lap)", { record_id: R.BR1, splits: [{ distance: 50, time: "29.50", lap: 1 }] }, "splits"],
  ["update_my_record", "リアクションタイムが負数", { record_id: R.BR1, reaction_time: -0.1 }, "reaction_time"],
  ["update_my_record", "移し先の大会の id が UUID でない", { record_id: R.BR1, competition: { id: "abc" } }, "competition"],
  ["update_my_record", "移し先の大会の id が 8-4-4-4-12 だが16進でない (14.2: DB の型エラーにしない)", { record_id: R.BR1, competition: { id: "zzzzzzzz-zzzz-zzzz-zzzz-zzzzzzzzzzzz" } }, "competition"],
  ["update_my_record", "移し先に id と新しい大会の情報を両方渡す", { record_id: R.BR1, competition: { id: C.JAPAN, title: "記録会" } }, "competition"],
  ["update_my_record", "新しい大会の水路が無い", { record_id: R.BR1, competition: { title: "記録会", date: "2026-12-06" } }, "competition"],
  ["update_my_record", "新しい大会の日付が実在しない", { record_id: R.BR1, competition: { ...NEW_COMP_OK, date: "2026-13-01" } }, "competition"],
  ["update_my_record", "知らない入力キー (user_id) — 本人を入力で変えられない", { record_id: R.BR1, time: "1:00.00", user_id: OTHER }, "user_id"],
  ["update_my_record", "知らない入力キー (team_id)", { record_id: R.BR1, time: "1:00.00", team_id: "33333333-3333-4333-8333-333333333333" }, "team_id"],
  ["update_my_record", "知らない入力キー (created_via)", { record_id: R.BR1, time: "1:00.00", created_via: "app" }, "created_via"],
  ["update_my_record", "知らない入力キー (pool_type) — 水路は pool で書く", { record_id: R2.NOCOMP, pool_type: 1 }, "pool_type"],
  // update_my_competition
  ["update_my_competition", "competition_id が無い", { title: "x" }, "competition_id"],
  ["update_my_competition", "大会名が空", { competition_id: C.WINTER, title: "" }, "title"],
  ["update_my_competition", "日付が実在しない (2026-02-30)", { competition_id: C.WINTER, date: "2026-02-30" }, "date"],
  ["update_my_competition", "終了日の形が違う (2026/12/21)", { competition_id: C.WINTER, end_date: "2026/12/21" }, "end_date"],
  ["update_my_competition", "終了日が開始日より前 (両方渡す)", { competition_id: C.WINTER, date: "2026-12-10", end_date: "2026-12-09" }, "end_date"],
  ["update_my_competition", "水路が不正 (long)", { competition_id: C.WINTER, pool: "long" }, "pool"],
  ["update_my_competition", "知らない入力キー (team_id) — チームの大会にできない", { competition_id: C.WINTER, team_id: "33333333-3333-4333-8333-333333333333" }, "team_id"],
  // update_my_practice_log
  ["update_my_practice_log", "practice_log_id が無い", { note: "x" }, "practice_log_id"],
  ["update_my_practice_log", "種目がホワイトボードの略記 (S1)", { practice_log_id: L.M_FR, style: "S1" }, "style", ["Fr", "Br", "Ba", "Fly", "IM"]],
  ["update_my_practice_log", "swim_category が Drill — 使える値を示す (14.1 裁定4)", { practice_log_id: L.M_FR, swim_category: "Drill" }, "swim_category", ["Swim", "Pull", "Kick"]],
  ["update_my_practice_log", "swim_category が小文字 (kick)", { practice_log_id: L.M_FR, swim_category: "kick" }, "swim_category"],
  ["update_my_practice_log", "距離が 10001", { practice_log_id: L.M_FR, distance: 10001 }, "distance"],
  ["update_my_practice_log", "本数が 0", { practice_log_id: L.M_FR, rep_count: 0 }, "rep_count"],
  ["update_my_practice_log", "本数が 201", { practice_log_id: L.M_FR, rep_count: 201 }, "rep_count"],
  ["update_my_practice_log", "セット数が 51", { practice_log_id: L.M_FR, set_count: 51 }, "set_count"],
  ["update_my_practice_log", "サークルが負数", { practice_log_id: L.M_FR, circle: -1 }, "circle"],
  ["update_my_practice_log", "タイムが小数第3位まである (62.345)", { practice_log_id: L.M_FR, times: ["62.345"] }, "times"],
  ["update_my_practice_log", "タイムが 201 件 (上限 200)", { practice_log_id: L.M_FR, times: Array.from({ length: 201 }, () => "31.00") }, "times"],
  ["update_my_practice_log", "本数×セット数 (両方渡す) よりタイムが多い (2×1 に 3件)", { practice_log_id: L.M_FR, rep_count: 2, set_count: 1, times: ["31.00", "31.10", "31.20"] }, "times"],
  ["update_my_practice_log", "知らない入力キー (practice_id) — 別の練習へは移せない", { practice_log_id: L.M_FR, practice_id: P.NOTITLE }, "practice_id"],
  // update_my_practice
  ["update_my_practice", "practice_id が無い", { title: "x" }, "practice_id"],
  ["update_my_practice", "日付の形が違う", { practice_id: P.MORNING, date: "12/02" }, "date"],
  ["update_my_practice", "タイトルが文字列でない", { practice_id: P.MORNING, title: 123 }, "title"],
  ["update_my_practice", "知らない入力キー (team_id) — チームの練習にできない", { practice_id: P.MORNING, team_id: "33333333-3333-4333-8333-333333333333" }, "team_id"],
  // delete
  ["delete_my_record", "record_id が無い", {}, "record_id"],
  ["delete_my_record", "record_id が UUID でない", { record_id: "abc" }, "record_id"],
  ["delete_my_record", "知らない入力キー (record_ids) — まとめての削除はしない", { record_id: R.BR1, record_ids: [R.BR2] }, "record_ids"],
  ["delete_my_practice", "practice_id が無い", {}, "practice_id"],
  ["delete_my_practice", "知らない入力キー (practice_ids)", { practice_id: P.MORNING, practice_ids: [P.NOTITLE] }, "practice_ids"],
];

describe("A3 — 修正・削除の不正な入力は invalid_input で、RPC を呼ばない", () => {
  it.each(INVALID)("%s: %s", async (name, _label, input, field, mention = []) => {
    const { fake, ctx, tables } = setup();
    const before = snapshot(tables);
    expectInvalid(await callToolRaw(name, input, ctx), field, mention);
    expect(writeRpcCalls(fake)).toEqual([]);
    expect(snapshot(tables)).toBe(before);
  });

  it.each([
    ["update_my_record", { record_id: R.BR1 }],
    ["update_my_competition", { competition_id: C.WINTER }],
    ["update_my_practice_log", { practice_log_id: L.M_FR }],
    ["update_my_practice", { practice_id: P.MORNING }],
  ] as Array<[string, Obj]>)("%s: 直す項目が1つも無い (id だけ) なら invalid_input で、RPC を呼ばない (14章)", async (name, input) => {
    const { fake, ctx } = setup();
    expectError(await callToolRaw(name, input, ctx), "invalid_input");
    expect(writeRpcCalls(fake)).toEqual([]);
  });
});

// =============================================================================
// 14.2: Google カレンダーと連携した練習・大会は、修正・削除しない (予定が取り残されるので、アプリから変更してもらう)
//   記録・練習ログはカレンダーに送らない (apps/web/lib/google-calendar.ts は練習・大会のタイトル・日付・場所・メモだけ) ので拒否しない
// =============================================================================
describe("Google カレンダーと連携した練習・大会 (14.2)", () => {
  it.each([
    ["update_my_practice: タイトル", "update_my_practice", { practice_id: P2.GCAL, title: "書き換え" }, "practice_id", GCAL_PRACTICE_MESSAGE],
    ["update_my_practice: 日付", "update_my_practice", { practice_id: P2.GCAL, date: "2026-12-08" }, "practice_id", GCAL_PRACTICE_MESSAGE],
    ["delete_my_practice", "delete_my_practice", { practice_id: P2.GCAL }, "practice_id", GCAL_PRACTICE_MESSAGE],
    ["update_my_competition: 大会名", "update_my_competition", { competition_id: C2.GCAL, title: "書き換え" }, "competition_id", GCAL_COMPETITION_MESSAGE],
    ["update_my_competition: 水路", "update_my_competition", { competition_id: C2.GCAL, pool: "50m" }, "competition_id", GCAL_COMPETITION_MESSAGE],
  ] as Array<[string, string, Obj, string, string]>)("%s は何も変えずに invalid_input で、アプリから変更するよう案内する", async (_label, name, input, field, message) => {
    const { ctx, tables } = setup();
    const before = snapshot(tables);
    const result = await callTool(name, input, ctx);
    expect({ isError: result.isError, sc: result.structuredContent, text: textOf(result) }).toEqual({
      isError: true,
      sc: { code: "invalid_input", field, message },
      text: message,
    });
    expect(snapshot(tables)).toBe(before);
  });

  it("連携していない練習 (google_event_id が null) は、これまでどおり直せる・消せる (上の拒否が「何でも拒否」でないことの対)", async () => {
    const a = setup();
    ok(await callTool("update_my_practice", { practice_id: P.MORNING, title: "夕練" }, a.ctx));
    const b = setup();
    ok(await callTool("delete_my_practice", { practice_id: P.MORNING }, b.ctx));
    expect(row(b.tables, "practices", P.MORNING)).toBeUndefined();
  });

  it("連携していない大会は、これまでどおり直せる", async () => {
    const { ctx } = setup();
    ok(await callTool("update_my_competition", { competition_id: C.WINTER, title: "冬季記録会 (公認)" }, ctx));
  });

  it("連携した大会に入っている記録のタイムは直せる (記録はカレンダーに送らない)", async () => {
    const { ctx, tables } = setup();
    const sc = ok(await callTool("update_my_record", { record_id: R2.IN_GCAL_COMP, time: "32.80" }, ctx));
    expect((sc.after as Obj).time).toBe("32.80");
    expect(row(tables, "records", R2.IN_GCAL_COMP)?.time).toBe(32.8);
  });

  it("連携した練習の中の練習ログは直せる (練習ログはカレンダーに送らない)", async () => {
    const { ctx } = setup();
    const sc = ok(await callTool("update_my_practice_log", { practice_log_id: L2.IN_GCAL, note: "フォーム重視" }, ctx));
    expect((sc.after as Obj).note).toBe("フォーム重視");
  });
});

// =============================================================================
// 14.2: 対象の id の大文字・小文字、大会名が null の大会、範囲外の既存タイム
// =============================================================================
describe("14.2 の細部", () => {
  it("大文字の record_id で種目だけを渡しても、本人の記録なら直せる (今の距離を引き継いで style_id 3)", async () => {
    const { fake, ctx } = setup();
    const sc = ok(await callTool("update_my_record", { record_id: R.BR1.toUpperCase(), style: "Fr" }, ctx));
    const payload = payloadOf(fake, "mcp_update_record");
    expect({ id: String(payload.id).toLowerCase(), set: payload.set }).toEqual({ id: R.BR1, set: { style_id: 3 } });
    expect((sc.after as Obj).event).toBe("100m Fr");
  });

  it("大文字の record_id で距離だけを渡しても、本人の記録なら直せる (今の種目を引き継いで style_id 11)", async () => {
    const { fake, ctx } = setup();
    ok(await callTool("update_my_record", { record_id: R.BR1.toUpperCase(), distance: 200 }, ctx));
    expect(payloadOf(fake, "mcp_update_record").set).toEqual({ style_id: 11 });
  });

  it("保護者でない利用者が、本人のものでない記録に種目だけを渡すと not_found (閲覧専用にしない)", async () => {
    const { ctx } = setup();
    const sc = expectError(await callTool("update_my_record", { record_id: R.O1, style: "Fr" }, ctx), "not_found");
    expect(sc.field).toBe("record_id");
  });

  it("大会名が null の大会を直すと、本文に null と出さず「(大会名なし)」と出す", async () => {
    const { ctx } = setup();
    const result = await callTool("update_my_competition", { competition_id: C2.NOTITLE, place: "QA 会場" }, ctx);
    ok(result);
    const text = textOf(result);
    expect(text).toContain("(大会名なし)");
    expect(hasToken(text, "null")).toBe(false);
  });

  it("本数・セット数を減らさない修正は、範囲外の既存タイムが (古いデータに) あっても拒否しない (本物の RPC と同じ)", async () => {
    const { ctx, tables } = setup();
    // L.M_FR は 4本×2セット。範囲外の 5本目のタイムが既にある古いデータ
    tables.practice_times?.push({
      id: "t0000000-0000-4000-8000-000000000099", user_id: ME, practice_log_id: L.M_FR, rep_number: 5, set_number: 1, time: 72.5,
      created_at: "2026-11-16T01:23:45.000Z", updated_at: "2026-11-16T01:23:45.000Z",
    });
    const sc = ok(await callTool("update_my_practice_log", { practice_log_id: L.M_FR, note: "メモだけ直す" }, ctx));
    expect((sc.after as Obj).note).toBe("メモだけ直す");
  });
});
