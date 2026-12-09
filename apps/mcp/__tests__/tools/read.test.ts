/**
 * 読み取りツール 7本 (apps/mcp/src/tools/read/<ツール名>.ts の handler) — 完了条件 A2・A7 (読み取り)・A16
 *
 * 仕様: docs/specs/mcp-server.md 2章「読み取りの絞り込み」・4章「共通」「読み取り」・11章 (PM の裁定 2〜4)
 *   - 返り値は content (テキスト) と structuredContent の両方。種目は `100m Br`、タイムは formatTime の形式
 *   - 生の行・内部列・生年月日・性別・メールは返さない
 *   - 全クエリに user_id = 本人 を明示する (records の RLS はチーム管理者・チームメイトに他人の記録も見せる)
 *   - 裁定2: user_id = 本人 の行はチームに紐づいていても含める。練習・大会は本人の行の入れ物としてだけ返す
 *            (他のメンバーの行・本人の行が無いチームの練習・大会は返さない)
 *   - 裁定3: ベストはアプリと同じ (packages/shared/api/records.ts の aggregateBestTimes。引き継ぎは relayingTime に分ける)
 *   - 裁定4: 直近との差 = 期間内で最新のタイム − 1つ前のタイム (`+0.35` / `-0.12`)。
 *            達成率・目標の現在のベストはアプリの既存の計算 (computeMilestoneRatio・GoalAPI の
 *            「大会と同じ水路・引き継ぎ除外・time > 0 の MIN」) を再利用する
 *   期待値は固定の値か shared の関数の出力で書き、テストの中で計算をし直さない。
 *   Contract 12章 (Reviewer 指摘の裁定):
 *   - R10: list_my_practices・list_my_competitions は続きがあれば has_more: true。list_my_competitions に limit (既定 20・最大 50)。
 *          問い合わせは PostgREST の max_rows (1000) を超えてもページ送りする (フェイクが max_rows を再現する)
 *   - R11: 同じ日の記録は created_at の順。直近との差は shared の formatTimeDiff の出力
 *   ★ 並び: list_my_practices・list_my_competitions (期間) は新しい日付から。upcoming は近い日付から
 *
 * Supabase はフェイク (fixtures/supabaseFake.ts) で、RLS を再現しない = チームの管理者が他人の行を全部見られる最悪の状態。
 * クエリの引数は捨てずに記録し、eq("user_id", 本人) を assert する (A7)。結果に他人の行が出ないことも別に見る。
 *
 * 返り値の structuredContent のキーは仕様に無いので QA が決めた (Developer と合わせる):
 *   list_my_records      { records: [{ id, date, competition_name, event, time, pool, is_best, note }], next_cursor }
 *   get_my_best_times    { best_times: [{ event, pool, time, date, competition_name, relaying_time, relaying }] }
 *                          relaying_time … 同じ種目・水路の引き継ぎのベスト (無ければ null)
 *                          relaying      … 引き継ぎの記録しか無い種目のとき true
 *   get_event_progress   { event, pool, count, best, latest_diff, records: [{ date, time, competition_name }] } (古い順)
 *   list_my_practices    { practices: [{ id, date, title, place, menu_summary }] }
 *   get_my_practice      { id, date, title, place, logs: [{ style, swim_category, distance, rep_count, set_count,
 *                                                          times: [{ set_number, rep_number, time }] }] }
 *   list_my_goals        { goals: [{ id, event, target_time, deadline, current_best, achievement_rate }] }
 *   list_my_competitions { competitions: [{ id, title, date, end_date, place, pool, results: [{ event, time }] }] }
 *   水路は `短水路` / `長水路`。日付は `yyyy-MM-dd`。値の無い項目は null。
 */
import { afterEach, describe, expect, it } from "vitest";

import { computeMilestoneRatio } from "../../../../packages/shared/utils/milestoneRatio";
import { formatTimeDiff } from "../../../../packages/shared/utils/time";
import {
  buildManyCompetitionsTables,
  buildManyPracticesTables,
  buildManyRecordsTables,
  buildSameDayTables,
  buildTables,
  C,
  G,
  L,
  ME,
  ME_BIRTHDAY,
  MILESTONES_BR,
  OTHER,
  P,
  R,
  SAME_DAY,
} from "../fixtures/swimData";
import {
  callTool,
  expectEveryQueryFilteredByOwner,
  expectNoInternalData,
  hasToken,
  makeCtx,
  textOf,
  type ToolResult,
} from "../fixtures/toolHarness";

const MY_RECORD_IDS = [R.BR1, R.BR2, R.BR3, R.FR1, R.FR2, R.BR4, R.TEAM, R.TEAM2, R.RELAY, R.RELAY_ONLY];
const OTHERS_STRINGS = [
  OTHER, ME, ME_BIRTHDAY, "59.99", "24.00", "2:10.00", "55.00", "56.00", "他人のメモ", "他人の大会", "gcal-secret-1",
  "メンバーだけの記録会", "チームの次の大会",
];
const OTHERS_PRACTICE_STRINGS = ["他人の練習", "他人のプール", "他人のログ", "メンバーだけのチーム練習", "29.87", "29.76", "31.11", "30.99", "28.65"];

type Item = Record<string, unknown>;

function sc(result: ToolResult): Record<string, unknown> {
  expect(result.isError ?? false).toBe(false);
  expect(result.structuredContent).toBeTruthy();
  return result.structuredContent as Record<string, unknown>;
}

function items(result: ToolResult, key: string): Item[] {
  const value = sc(result)[key];
  expect(Array.isArray(value)).toBe(true);
  return value as Item[];
}

function byId(list: Item[], id: string): Item {
  const found = list.find((x) => x.id === id);
  if (!found) throw new Error(`id ${id} が結果に無い: ${JSON.stringify(list.map((x) => x.id))}`);
  return found;
}

function idsOf(list: Item[]): string[] {
  return list.map((x) => String(x.id)).sort();
}

// =============================================================================
// list_my_records
// =============================================================================
describe("list_my_records", () => {
  it("本人の記録 (チームに紐づくもの・引き継ぎを含む) だけを返し、他人の記録は入らない (A7・裁定2)", async () => {
    const { fake, ctx } = makeCtx(buildTables());
    const result = await callTool("list_my_records", {}, ctx);
    expect(idsOf(items(result, "records"))).toEqual([...MY_RECORD_IDS].sort());
    expectEveryQueryFilteredByOwner(fake, MY_RECORD_IDS);
  });

  it("各項目は表示形式 (日付・大会名・種目・タイム・水路・ベストか・メモ・ID)", async () => {
    const { ctx } = makeCtx(buildTables());
    const list = items(await callTool("list_my_records", {}, ctx), "records");
    expect(byId(list, R.BR1)).toMatchObject({
      id: R.BR1, date: "2026-11-15", competition_name: "冬季記録会", event: "100m Br", time: "1:02.34",
      pool: "短水路", is_best: true, note: "後半バテた",
    });
    expect(byId(list, R.BR2)).toMatchObject({ date: "2025-12-20", competition_name: "春季大会", event: "100m Br", time: "1:03.10", pool: "短水路", is_best: false, note: null });
    expect(byId(list, R.BR3)).toMatchObject({ date: "2026-07-20", event: "100m Br", time: "1:04.00", pool: "長水路", is_best: true });
    expect(byId(list, R.FR2)).toMatchObject({ event: "50m Fr", time: "27.05", pool: "短水路", is_best: false });
    expect(byId(list, R.BR4)).toMatchObject({ date: "2026-12-08", time: "1:02.80", is_best: false });
    // 他のメンバーが作ったチームの大会の、本人の記録 (裁定2)
    expect(byId(list, R.TEAM2)).toMatchObject({ date: "2026-11-22", competition_name: "合同記録会", event: "100m Fr", time: "58.50", is_best: true });
  });

  it("ベストの判定に他人のより速い記録 (59.99) も、引き継ぎの記録 (26.50) も使わない (裁定3)", async () => {
    const { ctx } = makeCtx(buildTables());
    const list = items(await callTool("list_my_records", {}, ctx), "records");
    expect(byId(list, R.BR1).is_best).toBe(true);
    expect(byId(list, R.FR1)).toMatchObject({ event: "50m Fr", time: "26.80", pool: "短水路", is_best: true });
  });

  it("新しい日付から並ぶ", async () => {
    const { ctx } = makeCtx(buildTables());
    const dates = items(await callTool("list_my_records", {}, ctx), "records").map((x) => String(x.date));
    expect(dates).toEqual([...dates].sort().reverse());
  });

  it("本文にも表示形式の値が出て、生の秒数は出ない", async () => {
    const { ctx } = makeCtx(buildTables());
    const text = textOf(await callTool("list_my_records", {}, ctx));
    for (const token of ["1:02.34", "100m Br", "短水路", "長水路", "冬季記録会", "26.80"]) {
      expect({ token, found: hasToken(text, token) }).toEqual({ token, found: true });
    }
    for (const raw of ["62.34", "63.1", "26.8"]) {
      expect({ raw, found: hasToken(text, raw) }).toEqual({ raw, found: false });
    }
  });

  it("内部列・ID・生年月日・他人のデータを含まない (A2)", async () => {
    const { ctx } = makeCtx(buildTables());
    expectNoInternalData(await callTool("list_my_records", {}, ctx), OTHERS_STRINGS);
  });

  it("種目・距離・水路で絞れる (style・distance・pool)", async () => {
    const { ctx } = makeCtx(buildTables());
    const br25 = items(await callTool("list_my_records", { style: "Br", distance: 100, pool: "25m" }, ctx), "records");
    expect(idsOf(br25)).toEqual([R.BR1, R.BR2, R.BR4].sort());
    const br50 = items(await callTool("list_my_records", { style: "Br", distance: 100, pool: "50m" }, ctx), "records");
    expect(idsOf(br50)).toEqual([R.BR3]);
    const fr50 = items(await callTool("list_my_records", { style: "Fr", distance: 50 }, ctx), "records");
    expect(idsOf(fr50)).toEqual([R.FR1, R.FR2, R.RELAY].sort());
  });

  it("期間で絞れる (from・to は両端を含む)", async () => {
    const { ctx } = makeCtx(buildTables());
    const from = items(await callTool("list_my_records", { style: "Br", distance: 100, pool: "25m", from: "2026-01-01" }, ctx), "records");
    expect(idsOf(from)).toEqual([R.BR1, R.BR4].sort());
    const both = items(
      await callTool("list_my_records", { style: "Br", distance: 100, pool: "25m", from: "2026-11-15", to: "2026-11-15" }, ctx),
      "records",
    );
    expect(idsOf(both)).toEqual([R.BR1]);
  });

  it("limit の既定は 20。続きは next_cursor で取れ、重複も取りこぼしも無い", async () => {
    const { ctx } = makeCtx(buildManyRecordsTables(25));
    const first = await callTool("list_my_records", {}, ctx);
    const page1 = items(first, "records");
    expect(page1).toHaveLength(20);
    const cursor = sc(first).next_cursor;
    expect(typeof cursor).toBe("string");

    const second = await callTool("list_my_records", { cursor }, ctx);
    const page2 = items(second, "records");
    expect(page2).toHaveLength(5);
    expect(sc(second).next_cursor ?? null).toBeNull();

    const all = [...idsOf(page1), ...idsOf(page2)];
    expect(new Set(all).size).toBe(25);
    const lastOfFirst = String(page1[page1.length - 1]?.date);
    for (const x of page2) expect(String(x.date) <= lastOfFirst).toBe(true);
  });

  it("limit 50 なら 25件を1回で返し、続きは無い", async () => {
    const { ctx } = makeCtx(buildManyRecordsTables(25));
    const result = await callTool("list_my_records", { limit: 50 }, ctx);
    expect(items(result, "records")).toHaveLength(25);
    expect(sc(result).next_cursor ?? null).toBeNull();
  });

  it("記録が0件でもエラーにしない", async () => {
    const { ctx } = makeCtx({ ...buildTables(), records: [] });
    const result = await callTool("list_my_records", {}, ctx);
    expect(items(result, "records")).toEqual([]);
  });
});

// =============================================================================
// get_my_best_times (裁定3: アプリの aggregateBestTimes と同じ扱い)
// =============================================================================
describe("get_my_best_times", () => {
  const BR25 = { event: "100m Br", pool: "短水路", time: "1:02.34", date: "2026-11-15", competition_name: "冬季記録会" };
  const BR50 = { event: "100m Br", pool: "長水路", time: "1:04.00", date: "2026-07-20", competition_name: "日本選手権予選" };
  const FR50 = { event: "50m Fr", pool: "短水路", time: "26.80", date: "2026-11-15", competition_name: "冬季記録会", relaying_time: "26.50" };
  const FR100 = { event: "100m Fr", pool: "短水路", time: "58.50", date: "2026-11-22", competition_name: "合同記録会" };
  const IM200 = { event: "200m IM", pool: "短水路", time: "2:20.50", date: "2026-11-29", competition_name: "チーム記録会" };
  const FLY50_RELAY_ONLY = { event: "50m Fly", pool: "短水路", time: "28.00", relaying: true };
  const key = (x: Item) => `${x.event}|${x.pool}`;
  const find = (list: Item[], event: string, pool: string) => list.find((x) => x.event === event && x.pool === pool);

  it("種目×水路ごとのベスト・達成日・大会名を返す (本人のチームの記録を含め、他人の記録は使わない)", async () => {
    const { fake, ctx } = makeCtx(buildTables());
    const list = items(await callTool("get_my_best_times", {}, ctx), "best_times");
    expect(list.map(key).sort()).toEqual(
      [BR25, BR50, FR50, FR100, IM200, FLY50_RELAY_ONLY].map((x) => `${x.event}|${x.pool}`).sort(),
    );
    expect(find(list, "100m Br", "短水路")).toMatchObject(BR25);
    expect(find(list, "100m Br", "長水路")).toMatchObject(BR50);
    expect(find(list, "100m Fr", "短水路")).toMatchObject(FR100);
    expect(find(list, "200m IM", "短水路")).toMatchObject(IM200);
    expectEveryQueryFilteredByOwner(fake, MY_RECORD_IDS);
  });

  it("引き継ぎの記録はベストにせず、relaying_time に分ける (26.80 のまま、引き継ぎは 26.50)", async () => {
    const { ctx } = makeCtx(buildTables());
    const list = items(await callTool("get_my_best_times", {}, ctx), "best_times");
    expect(find(list, "50m Fr", "短水路")).toMatchObject(FR50);
    expect(find(list, "100m Br", "短水路")?.relaying_time ?? null).toBeNull();
    expect(find(list, "100m Br", "短水路")?.relaying ?? false).toBe(false);
  });

  it("引き継ぎの記録しか無い種目は、引き継ぎだと分かる形で返す (relaying: true)", async () => {
    const { ctx } = makeCtx(buildTables());
    const list = items(await callTool("get_my_best_times", {}, ctx), "best_times");
    expect(find(list, "50m Fly", "短水路")).toMatchObject(FLY50_RELAY_ONLY);
  });

  it("水路で絞れる", async () => {
    const { ctx } = makeCtx(buildTables());
    const list = items(await callTool("get_my_best_times", { pool: "50m" }, ctx), "best_times");
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject(BR50);
  });

  it("種目で絞れる", async () => {
    const { ctx } = makeCtx(buildTables());
    const list = items(await callTool("get_my_best_times", { style: "Fr" }, ctx), "best_times");
    expect(list.map(key).sort()).toEqual(["100m Fr|短水路", "50m Fr|短水路"]);
    expect(find(list, "50m Fr", "短水路")).toMatchObject(FR50);
  });

  it("内部列・他人のデータを含まず、本文にもベストが表示形式で出る", async () => {
    const { ctx } = makeCtx(buildTables());
    const result = await callTool("get_my_best_times", {}, ctx);
    expectNoInternalData(result, OTHERS_STRINGS);
    const text = textOf(result);
    for (const token of ["1:02.34", "1:04.00", "26.80", "100m Br", "50m Fr"]) {
      expect({ token, found: hasToken(text, token) }).toEqual({ token, found: true });
    }
  });
});

// =============================================================================
// get_event_progress (裁定4: 直近との差 = 期間内で最新 − 1つ前)
// =============================================================================
describe("get_event_progress", () => {
  it("1種目・1水路の時系列 (古い順)・ベスト・件数・直近との差を返す", async () => {
    const { fake, ctx } = makeCtx(buildTables());
    const result = await callTool("get_event_progress", { style: "Br", distance: 100, pool: "25m" }, ctx);
    const body = sc(result);
    // 最新 1:02.80 (12/8) − 1つ前 1:02.34 (11/15) = +0.46
    expect(body).toMatchObject({ event: "100m Br", pool: "短水路", count: 3, best: "1:02.34", latest_diff: "+0.46" });
    expect((body.records as Item[]).map((x) => ({ date: x.date, time: x.time }))).toEqual([
      { date: "2025-12-20", time: "1:03.10" },
      { date: "2026-11-15", time: "1:02.34" },
      { date: "2026-12-08", time: "1:02.80" },
    ]);
    expectEveryQueryFilteredByOwner(fake, MY_RECORD_IDS);
    expectNoInternalData(result, OTHERS_STRINGS);
  });

  it("速くなったときの差は負 (期間を 11/30 までにすると 1:02.34 − 1:03.10 = -0.76)", async () => {
    const { ctx } = makeCtx(buildTables());
    const body = sc(await callTool("get_event_progress", { style: "Br", distance: 100, pool: "25m", to: "2026-11-30" }, ctx));
    expect(body).toMatchObject({ count: 2, best: "1:02.34", latest_diff: "-0.76" });
  });

  it("期間で絞ると件数もベストもその期間で数え、1件だけなら直近との差は null", async () => {
    const { ctx } = makeCtx(buildTables());
    const body = sc(await callTool("get_event_progress", { style: "Br", distance: 100, pool: "25m", from: "2026-11-16" }, ctx));
    expect(body).toMatchObject({ count: 1, best: "1:02.80" });
    expect(body.latest_diff ?? null).toBeNull();
  });

  it("長水路は長水路の記録だけ", async () => {
    const { ctx } = makeCtx(buildTables());
    const body = sc(await callTool("get_event_progress", { style: "Br", distance: 100, pool: "50m" }, ctx));
    expect(body).toMatchObject({ pool: "長水路", count: 1, best: "1:04.00" });
  });

  it("記録の無い種目は件数 0 で返す (エラーにしない)", async () => {
    const { ctx } = makeCtx(buildTables());
    const body = sc(await callTool("get_event_progress", { style: "Fly", distance: 200, pool: "50m" }, ctx));
    expect(body).toMatchObject({ event: "200m Fly", count: 0 });
    expect(body.records).toEqual([]);
  });
});

// =============================================================================
// list_my_practices (裁定2: 練習は本人の行の入れ物としてだけ返す)
// =============================================================================
describe("list_my_practices", () => {
  const RANGE = { from: "2026-11-01", to: "2026-12-31" };

  it("本人の個人の練習と、本人のログがあるチームの練習を返す。本人のログが無いチームの練習・他人の練習は返さない", async () => {
    const { fake, ctx } = makeCtx(buildTables());
    const result = await callTool("list_my_practices", RANGE, ctx);
    expect(idsOf(items(result, "practices"))).toEqual([P.MORNING, P.NOTITLE, P.TEAM, P.TEAM_BY_OTHER].sort());
    expectEveryQueryFilteredByOwner(fake, MY_RECORD_IDS);
    expectNoInternalData(result, [...OTHERS_STRINGS, ...OTHERS_PRACTICE_STRINGS]);
  });

  it("日付・タイトル・場所・メニューの要約・ID", async () => {
    const { ctx } = makeCtx(buildTables());
    const list = items(await callTool("list_my_practices", RANGE, ctx), "practices");
    expect(byId(list, P.MORNING)).toMatchObject({ id: P.MORNING, date: "2026-12-01", title: "朝練", place: "市民プール" });
    const summary = byId(list, P.MORNING).menu_summary;
    expect(typeof summary).toBe("string");
    expect(String(summary).length).toBeGreaterThan(0);
    expect(byId(list, P.NOTITLE).title ?? null).toBeNull();
    expect(byId(list, P.TEAM_BY_OTHER)).toMatchObject({ date: "2026-12-05", title: "他人が作ったチーム練習", place: "学校プール" });
  });

  it("from・to の両端を含み、範囲外は入らない", async () => {
    const { ctx } = makeCtx(buildTables());
    const d1 = items(await callTool("list_my_practices", { from: "2026-12-01", to: "2026-12-01" }, ctx), "practices");
    expect(idsOf(d1)).toEqual([P.MORNING]);
    const d6 = items(await callTool("list_my_practices", { from: "2026-12-06", to: "2026-12-06" }, ctx), "practices");
    expect(d6).toEqual([]);
  });

  it("limit で件数を絞れる", async () => {
    const { ctx } = makeCtx(buildTables());
    const list = items(await callTool("list_my_practices", { ...RANGE, limit: 1 }, ctx), "practices");
    expect(list).toHaveLength(1);
  });
});

// =============================================================================
// get_my_practice (裁定2)
// =============================================================================
describe("get_my_practice", () => {
  it("メニュー (種目・本数×セット) と各タイムを表示形式で返す", async () => {
    const { fake, ctx } = makeCtx(buildTables());
    const result = await callTool("get_my_practice", { practice_id: P.MORNING }, ctx);
    const body = sc(result);
    expect(body).toMatchObject({ id: P.MORNING, date: "2026-12-01", title: "朝練", place: "市民プール" });
    const logs = body.logs as Item[];
    expect(logs).toHaveLength(2);
    const fr = logs.find((x) => x.style === "Fr");
    expect(fr).toMatchObject({ swim_category: "Swim", distance: 100, rep_count: 4, set_count: 2 });
    expect(fr?.times).toEqual([
      { set_number: 1, rep_number: 1, time: "1:10.12" },
      { set_number: 1, rep_number: 2, time: "1:11.00" },
      { set_number: 1, rep_number: 3, time: "1:10.50" },
      { set_number: 1, rep_number: 4, time: "1:09.98" },
      { set_number: 2, rep_number: 1, time: "1:12.30" },
      { set_number: 2, rep_number: 2, time: "1:11.85" },
      { set_number: 2, rep_number: 3, time: "1:11.20" },
      { set_number: 2, rep_number: 4, time: "1:10.05" },
    ]);
    const br = logs.find((x) => x.style === "Br");
    expect(br).toMatchObject({ swim_category: "Kick", distance: 50, rep_count: 4, set_count: 1, times: [] });
    expect(hasToken(textOf(result), "1:09.98")).toBe(true);
    expectEveryQueryFilteredByOwner(fake, MY_RECORD_IDS);
    expectNoInternalData(result, OTHERS_STRINGS);
  });

  it("本人が作ったチームの練習は、本人のログ・タイムだけを返す (他のメンバーの分は返さない)", async () => {
    const { fake, ctx } = makeCtx(buildTables());
    const result = await callTool("get_my_practice", { practice_id: P.TEAM }, ctx);
    const logs = sc(result).logs as Item[];
    expect(logs).toHaveLength(1);
    expect((logs[0]?.times as Item[]).map((t) => t.time)).toEqual(["33.33", "33.44"]);
    expectNoInternalData(result, [...OTHERS_PRACTICE_STRINGS, L.T_OTHER]);
    expectEveryQueryFilteredByOwner(fake, MY_RECORD_IDS);
  });

  it("他のメンバーが作ったチームの練習でも、本人のログがあれば本人の分を返す", async () => {
    const { fake, ctx } = makeCtx(buildTables());
    const result = await callTool("get_my_practice", { practice_id: P.TEAM_BY_OTHER }, ctx);
    const body = sc(result);
    expect(body).toMatchObject({ id: P.TEAM_BY_OTHER, date: "2026-12-05", title: "他人が作ったチーム練習" });
    const logs = body.logs as Item[];
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ style: "Ba", distance: 50, rep_count: 2, set_count: 1 });
    expect((logs[0]?.times as Item[]).map((t) => t.time)).toEqual(["35.01", "35.02"]);
    expectNoInternalData(result, [...OTHERS_PRACTICE_STRINGS, L.TB_OTHER]);
    expectEveryQueryFilteredByOwner(fake, MY_RECORD_IDS);
  });

  it("本人のログが無いチームの練習 (作成者が本人でも) はエラーで、中身を返さない", async () => {
    const { ctx } = makeCtx(buildTables());
    const result = await callTool("get_my_practice", { practice_id: P.TEAM_EMPTY }, ctx);
    expect(result.isError).toBe(true);
    expect(typeof result.structuredContent?.code).toBe("string");
    expectNoInternalData(result, [...OTHERS_PRACTICE_STRINGS, L.TE_OTHER]);
  });

  it("他人の練習の ID を渡すとエラーで、中身を返さない", async () => {
    const { ctx } = makeCtx(buildTables());
    const result = await callTool("get_my_practice", { practice_id: P.OTHERS }, ctx);
    expect(result.isError).toBe(true);
    expect(typeof result.structuredContent?.code).toBe("string");
    expectNoInternalData(result, OTHERS_PRACTICE_STRINGS);
  });

  it("存在しない ID はエラー", async () => {
    const { ctx } = makeCtx(buildTables());
    const result = await callTool("get_my_practice", { practice_id: "00000000-0000-4000-8000-00000000beef" }, ctx);
    expect(result.isError).toBe(true);
    expect(typeof result.structuredContent?.code).toBe("string");
  });
});

// =============================================================================
// list_my_goals (裁定4: 達成率・現在のベストはアプリの計算を再利用)
// =============================================================================
describe("list_my_goals", () => {
  it("本人の目標だけを、種目・目標タイム・期限・現在のベストつきで返す", async () => {
    const { fake, ctx } = makeCtx(buildTables());
    const result = await callTool("list_my_goals", {}, ctx);
    const list = items(result, "goals");
    expect(idsOf(list)).toEqual([G.BR, G.FR, G.FR2].sort());
    // 期限は大会 (年末大会・短水路) の日付。現在のベストはその水路の本人のベスト (他人の 59.99 ではない)
    expect(byId(list, G.BR)).toMatchObject({
      id: G.BR, event: "100m Br", target_time: "1:00.00", deadline: "2026-12-20", current_best: "1:02.34",
    });
    expect(byId(list, G.FR)).toMatchObject({ id: G.FR, event: "50m Fr", target_time: "26.00" });
    expectEveryQueryFilteredByOwner(fake, MY_RECORD_IDS);
    expectNoInternalData(result, [...OTHERS_STRINGS, "55.55"]);
  });

  it("現在のベストは引き継ぎの記録を除く (アプリの GoalAPI と同じ。26.50 ではなく 26.80)", async () => {
    const { ctx } = makeCtx(buildTables());
    const list = items(await callTool("list_my_goals", {}, ctx), "goals");
    expect(byId(list, G.FR2)).toMatchObject({ event: "50m Fr", deadline: "2026-12-20", current_best: "26.80" });
  });

  it("大会に紐づかない目標は水路が分からないので、現在のベストは null (アプリと同じ)", async () => {
    const { ctx } = makeCtx(buildTables());
    const list = items(await callTool("list_my_goals", {}, ctx), "goals");
    expect(byId(list, G.FR).current_best ?? null).toBeNull();
  });

  it("達成率はマイルストーンの達成割合 (shared の computeMilestoneRatio)。マイルストーンが無ければ null", async () => {
    const { ctx } = makeCtx(buildTables());
    const list = items(await callTool("list_my_goals", {}, ctx), "goals");
    const expected = computeMilestoneRatio(MILESTONES_BR.map((m) => ({ status: String(m.status) })));
    expect(expected).not.toBeNull();
    const ratio = expected ?? 0;
    // 表示のために丸めてもよい (整数か小数第1位)
    expect([ratio, Math.round(ratio), Math.round(ratio * 10) / 10]).toContain(byId(list, G.BR).achievement_rate);
    expect(byId(list, G.FR2).achievement_rate ?? null).toBeNull();
  });

  it("status で絞れる (active・achieved・cancelled)", async () => {
    const { ctx } = makeCtx(buildTables());
    expect(idsOf(items(await callTool("list_my_goals", { status: "active" }, ctx), "goals"))).toEqual([G.BR, G.FR2].sort());
    expect(idsOf(items(await callTool("list_my_goals", { status: "achieved" }, ctx), "goals"))).toEqual([G.FR]);
    expect(items(await callTool("list_my_goals", { status: "cancelled" }, ctx), "goals")).toEqual([]);
  });
});

// =============================================================================
// list_my_competitions (裁定2: 大会は本人の行の入れ物としてだけ返す)
// =============================================================================
describe("list_my_competitions", () => {
  it("本人の大会と、本人の記録があるチームの大会を、本人の結果つきで返す (他人の結果・本人の記録が無いチームの大会は返さない)", async () => {
    const { fake, ctx } = makeCtx(buildTables());
    const result = await callTool("list_my_competitions", { from: "2026-11-01", to: "2026-11-30" }, ctx);
    const list = items(result, "competitions");
    expect(idsOf(list)).toEqual([C.WINTER, C.TEAM_MEET, C.TEAM_BY_OTHER].sort());
    const winter = byId(list, C.WINTER);
    expect(winter).toMatchObject({ id: C.WINTER, title: "冬季記録会", date: "2026-11-15", place: "東京辰巳国際水泳場", pool: "短水路" });
    const results = (winter.results as Item[]).map((x) => `${x.event} ${x.time}`).sort();
    expect(results).toEqual(["100m Br 1:02.34", "50m Fly 28.00", "50m Fr 26.50", "50m Fr 26.80"]);
    expect((byId(list, C.TEAM_MEET).results as Item[]).map((x) => x.time)).toEqual(["2:20.50"]);
    expect((byId(list, C.TEAM_BY_OTHER).results as Item[]).map((x) => x.time)).toEqual(["58.50"]);
    expectEveryQueryFilteredByOwner(fake, MY_RECORD_IDS);
    expectNoInternalData(result, OTHERS_STRINGS);
  });

  it("終了日のある大会は end_date を返す", async () => {
    const { ctx } = makeCtx(buildTables());
    const list = items(await callTool("list_my_competitions", { from: "2026-12-20", to: "2026-12-31" }, ctx), "competitions");
    expect(idsOf(list)).toEqual([C.YEAR_END]);
    expect(byId(list, C.YEAR_END)).toMatchObject({ date: "2026-12-20", end_date: "2026-12-21", title: "年末大会" });
  });

  it("upcoming: true は今日以降の本人の大会 (今日を含む。本人の行が無いチームの大会は入らない)", async () => {
    const { ctx } = makeCtx(buildTables());
    const list = items(await callTool("list_my_competitions", { upcoming: true }, ctx), "competitions");
    expect(idsOf(list)).toEqual([C.YEAR_END, C.TODAY].sort());
  });
});

// =============================================================================
// R10 (Contract 12章): 件数の上限で黙って切り捨てない (has_more・limit・1000件を超えるページ送り)
// =============================================================================
describe("R10 — has_more と limit とページ送り", () => {
  it("list_my_practices: 続きがあれば has_more: true", async () => {
    const { ctx } = makeCtx(buildManyPracticesTables(60));
    const body = sc(await callTool("list_my_practices", { from: "2026-01-01", to: "2030-12-31", limit: 50 }, ctx));
    expect(body.practices as Item[]).toHaveLength(50);
    expect(body.has_more).toBe(true);
  });

  it("list_my_practices: 全部返せたら has_more: false (limit ちょうどの件数でも)", async () => {
    const { ctx } = makeCtx(buildManyPracticesTables(50));
    const body = sc(await callTool("list_my_practices", { from: "2026-01-01", to: "2030-12-31", limit: 50 }, ctx));
    expect(body.practices as Item[]).toHaveLength(50);
    expect(body.has_more).toBe(false);
  });

  it("list_my_practices: 個人の練習が 1000 件を超えても、最新の練習を返す (問い合わせをページ送りする)", async () => {
    const { ctx } = makeCtx(buildManyPracticesTables(1205));
    const body = sc(await callTool("list_my_practices", { from: "2026-01-01", to: "2030-12-31", limit: 3 }, ctx));
    // 2026-01-01 + 1204 日 = 2029-04-19 が最新
    expect((body.practices as Item[]).map((x) => x.date)).toEqual(["2029-04-19", "2029-04-18", "2029-04-17"]);
    expect(body.has_more).toBe(true);
  });

  it("list_my_competitions: limit の既定は 20、続きがあれば has_more: true", async () => {
    const { ctx } = makeCtx(buildManyCompetitionsTables(25));
    const body = sc(await callTool("list_my_competitions", { from: "2026-01-01", to: "2030-12-31" }, ctx));
    expect(body.competitions as Item[]).toHaveLength(20);
    expect(body.has_more).toBe(true);
  });

  it("list_my_competitions: limit 50 なら 25 件を返し、has_more: false", async () => {
    const { ctx } = makeCtx(buildManyCompetitionsTables(25));
    const body = sc(await callTool("list_my_competitions", { from: "2026-01-01", to: "2030-12-31", limit: 50 }, ctx));
    expect(body.competitions as Item[]).toHaveLength(25);
    expect(body.has_more).toBe(false);
  });

  it("list_my_competitions: 期間の指定は新しい日付から並ぶ", async () => {
    const { ctx } = makeCtx(buildManyCompetitionsTables(25));
    const body = sc(await callTool("list_my_competitions", { from: "2026-01-01", to: "2030-12-31", limit: 3 }, ctx));
    // 2026-01-01 + 24 日 = 2026-01-25 が最新
    expect((body.competitions as Item[]).map((x) => x.date)).toEqual(["2026-01-25", "2026-01-24", "2026-01-23"]);
  });

  it("list_my_competitions: 個人の大会が 1000 件を超えても、最新の大会を返す (問い合わせをページ送りする)", async () => {
    const { ctx } = makeCtx(buildManyCompetitionsTables(1205));
    const body = sc(await callTool("list_my_competitions", { from: "2026-01-01", to: "2030-12-31", limit: 2 }, ctx));
    expect((body.competitions as Item[]).map((x) => x.date)).toEqual(["2029-04-19", "2029-04-18"]);
    expect(body.has_more).toBe(true);
  });

  it("list_my_competitions: upcoming は近い日付から並ぶ", async () => {
    const { ctx } = makeCtx(buildManyCompetitionsTables(25), new Date("2026-01-20T03:00:00.000Z"));
    const body = sc(await callTool("list_my_competitions", { upcoming: true, limit: 3 }, ctx));
    expect((body.competitions as Item[]).map((x) => x.date)).toEqual(["2026-01-20", "2026-01-21", "2026-01-22"]);
    expect(body.has_more).toBe(true);
  });

  it("記録が 1000 件を超えても、件数・ベストを全件で数える (get_event_progress)", async () => {
    const { ctx } = makeCtx(buildManyRecordsTables(1205));
    const body = sc(await callTool("get_event_progress", { style: "Fr", distance: 100, pool: "25m" }, ctx));
    expect(body).toMatchObject({ count: 1205, best: "1:00.00" });
  });

  it("記録が 1000 件を超えても、next_cursor で全件をたどれる (list_my_records)", async () => {
    const { ctx } = makeCtx(buildManyRecordsTables(1205));
    const seen = new Set<string>();
    let cursor: unknown = undefined;
    for (let page = 0; page < 30; page++) {
      const body = sc(await callTool("list_my_records", { limit: 50, ...(cursor ? { cursor } : {}) }, ctx));
      for (const x of body.records as Item[]) seen.add(String(x.id));
      cursor = body.next_cursor ?? null;
      if (!cursor) break;
    }
    expect(seen.size).toBe(1205);
    expect(cursor).toBeNull();
    // 1205 件を 50 件ずつたどる (呼ぶたびに全件をページ送りで読む) ので重い。CI では既定の 5 秒を超えた (#369)
  }, 30_000);
});

// =============================================================================
// R11 (Contract 12章): 同じ日の記録は登録順 (created_at)。差の表示は shared の formatTimeDiff
// =============================================================================
describe("R11 — 同じ日の予選・決勝と直近との差", () => {
  const PROGRESS = { style: "Ba", distance: 50, pool: "25m" };

  it("同じ日の2本は登録順に並び、直近との差は 決勝 − 予選 (id の順ではない)", async () => {
    const { ctx } = makeCtx(buildSameDayTables());
    const body = sc(await callTool("get_event_progress", PROGRESS, ctx));
    expect((body.records as Item[]).map((x) => x.time)).toEqual(["35.00", "34.20", "33.80"]);
    expect(body.latest_diff).toBe(formatTimeDiff(33.8, 34.2));
    expect(body.latest_diff).toBe("-0.40");
  });

  it("差が 0 のときも formatTimeDiff の表示 (+0.00)", async () => {
    const { ctx } = makeCtx(buildSameDayTables({ day1: 35.0, prelim: 34.2, final: 34.2 }));
    const body = sc(await callTool("get_event_progress", PROGRESS, ctx));
    expect(body.latest_diff).toBe(formatTimeDiff(34.2, 34.2));
  });

  it("60 秒を超える差も formatTimeDiff の表示のまま", async () => {
    const { ctx } = makeCtx(buildSameDayTables({ day1: 200.0, prelim: 130.0, final: 191.55 }));
    const body = sc(await callTool("get_event_progress", PROGRESS, ctx));
    expect(body.latest_diff).toBe(formatTimeDiff(191.55, 130.0));
  });

  it("list_my_records も同じ日は登録の新しい方 (決勝) から並ぶ", async () => {
    const { ctx } = makeCtx(buildSameDayTables());
    const list = items(await callTool("list_my_records", {}, ctx), "records");
    expect(list.map((x) => x.id)).toEqual([SAME_DAY.FINAL, SAME_DAY.PRELIM, SAME_DAY.DAY1]);
  });
});

// =============================================================================
// A16: 「今日」は日本時間で決まる (ctx.now を JST 0〜9 時の境目に置く)
// =============================================================================
describe("A16 — upcoming の「今日」は日本時間", () => {
  const originalTz = process.env.TZ;
  afterEach(() => {
    process.env.TZ = originalTz;
  });

  it("前提: テストは UTC で動いている (Worker と同じ)", () => {
    expect(new Date("2026-12-09T00:00:00Z").getTimezoneOffset()).toBe(0);
  });

  it.each(["UTC", "America/Los_Angeles", "Asia/Tokyo"])("TZ=%s: JST 12/9 00:30 (UTC 12/8 15:30) の今日は 12/9", async (tz) => {
    process.env.TZ = tz;
    const { ctx } = makeCtx(buildTables(), new Date("2026-12-08T15:30:00.000Z"));
    const list = items(await callTool("list_my_competitions", { upcoming: true }, ctx), "competitions");
    expect(idsOf(list)).toEqual([C.YEAR_END, C.TODAY].sort());
  });

  it.each(["UTC", "America/Los_Angeles", "Asia/Tokyo"])("TZ=%s: JST 12/8 23:59:59 (UTC 12/8 14:59:59) の今日は 12/8", async (tz) => {
    process.env.TZ = tz;
    const { ctx } = makeCtx(buildTables(), new Date("2026-12-08T14:59:59.000Z"));
    const list = items(await callTool("list_my_competitions", { upcoming: true }, ctx), "competitions");
    expect(idsOf(list)).toEqual([C.YEAR_END, C.TODAY, C.YESTERDAY].sort());
  });

  it("JST 9:00 ちょうど (UTC 0:00) でも今日は同じ日", async () => {
    const { ctx } = makeCtx(buildTables(), new Date("2026-12-09T00:00:00.000Z"));
    const list = items(await callTool("list_my_competitions", { upcoming: true }, ctx), "competitions");
    expect(idsOf(list)).toEqual([C.YEAR_END, C.TODAY].sort());
  });

  it("ハンドラは実時計ではなく ctx.now を使う (ctx.now を1年後にすると何も無い)", async () => {
    const { ctx } = makeCtx(buildTables(), new Date("2027-12-09T03:00:00.000Z"));
    const list = items(await callTool("list_my_competitions", { upcoming: true }, ctx), "competitions");
    expect(list).toEqual([]);
  });
});
