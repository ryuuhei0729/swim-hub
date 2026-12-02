/**
 * TeamRankings (mobile) — QA Sprint Contract Phase B
 *
 * 対象: apps/mobile/components/teams/rankings/TeamRankings.tsx
 *
 * Sprint Contract 検証観点:
 *   [V-M20] 初期表示は web と同じ既定条件 (Fr 100m=styleId 3 / 長水路 / **男子** /
 *           チームの大会 / personalBest / 通算) で RPC を叩く = web/mobile パリティ
 *   [V-M21] ローディング / エラー / 空状態の3つが実装されている
 *   [V-M22] エラー表示に生の PostgrestError 文字列を出さない
 *   [V-M23] スイッチ / 詳細シートで押した条件が、その場で RPC 引数に反映される
 *           (2026-11 に「シートで draft → 適用」から「押したら即反映」に変更)
 *   [V-M24] (廃止) 絞り込みバッジ。2026-11 にバッジごと削除したので、復活していないことだけ見る
 *   [V-M25] allCompetitions を選ぶと露出拡大の注意書きが本体側にも出る
 *   ※ 絞り込みの部品単体 (選択肢の並び・水路変更の正規化・リレーで対象/集計が消える等) は
 *     RankingFilterBar.test.tsx で見る。ここは TeamRankings に組み込んだ状態 (RPC・見出し) を見る
 *   [V-M26] ソート UI を持たない
 *   [V-M27] styles マスターが取れないときはランキングを出さず RPC も叩かない
 *   [V-M28] 読み込み中に「エラー」表示を出さない (Developer 修正済み・現在 GREEN)
 *   [V-M29] allCompetitions では hasAnyRecord を信用せず「該当なし」に寄せる (web と対)
 *   [V-M30] styles の3状態を切り分ける (取得中=スピナー / 失敗=エラー /
 *           **取得成功だが軸が作れない=エラー + 再試行**)。
 *           ★ 最後の分岐は今回まさに退行した経路で、テストが無かった。
 *             「条件未確定はローディング側で扱う」だけにすると
 *             settled + staleTime 24時間 + 再試行なしで永久スピナーになる。
 *             対になる web 側: apps/web/__tests__/components/team/
 *             TeamRankings.test.tsx の [V-03b] (hasStyleMasterProblem)
 *
 * モック方針: Supabase クライアントだけをフェイクにし、
 * TeamRankings → useTeamRankingsQuery → TeamRankingsAPI → rpc() は実物を通す。
 * フェイクは RPC 引数を記録するので「UI 操作がサーバー引数に届いたか」を直接見られる。
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import React from "react";
import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TeamRankings } from "../TeamRankings";
import { styleKeys } from "@apps/shared/hooks/queries/keys";
import jaMessages from "../../../../../../packages/shared/messages/ja.json";

// ⚠️ ランキング系のコンポーネントは **プロフィール画像を描画しない**ので
//    `useSignedImageUrl` を import しない (ユーザー依頼で撤去済み)。
//    モックは「呼ばれないこと」の観測点として残す。
//    行あたり1件の署名付き URL 取得が復活したらここが 0 でなくなる
//    (呼び出し回数の assert は下の describe 内で行う)。
const signedImageUrlSpy = vi.hoisted(() => vi.fn(() => ({ url: null, isLoading: false })));

vi.mock("@/hooks/useSignedImageUrl", () => ({
  useSignedImageUrl: signedImageUrlSpy,
}));

const TEAM_ID = "team-kingfisher";
const ranking = jaMessages.teams.ranking;

// ローカル実 DB の public.styles 22 行 (実測値)
const STYLE_ROWS = [
  [1, "Fr", 25],
  [2, "Fr", 50],
  [3, "Fr", 100],
  [4, "Fr", 200],
  [5, "Fr", 400],
  [6, "Fr", 800],
  [7, "Fr", 1500],
  [8, "Br", 25],
  [9, "Br", 50],
  [10, "Br", 100],
  [11, "Br", 200],
  [12, "Ba", 25],
  [13, "Ba", 50],
  [14, "Ba", 100],
  [15, "Ba", 200],
  [16, "Fly", 25],
  [17, "Fly", 50],
  [18, "Fly", 100],
  [19, "Fly", 200],
  [20, "IM", 100],
  [21, "IM", 200],
  [22, "IM", 400],
].map(([id, style, distance]) => ({
  id,
  style,
  distance,
  name: `db-name-${String(id)}`,
  name_jp: `db-name-jp-${String(id)}`,
}));

function rpcRow(overrides: Record<string, unknown> = {}) {
  return {
    record_id: "rec-kingfisher-7",
    user_id: "usr-kingfisher-7",
    display_name: "セブン",
    avatar_path: null,
    time: 27.31,
    style_id: 3,
    style: "Fr",
    distance: 100,
    pool_type: 1,
    gender: 0,
    competition_id: "cmp-kingfisher-7",
    competition_title: "第7回記録会",
    competition_date: "2026-05-03",
    record_created_at: "2026-05-04T09:15:00+09:00",
    ...overrides,
  };
}

interface FakeOptions {
  rankings?:
    | Array<Record<string, unknown>>
    | ((args: Record<string, unknown>) => Array<Record<string, unknown>>);
  rankingsError?: unknown;
  stylesError?: unknown;
  stylesPending?: boolean;
  /**
   * styles マスターの戻り行。空配列 = 取得は成功したが種目軸が作れない異常。
   *
   * **関数を渡すと `from("styles")` の呼び出しごとに評価される**ので、
   * 「セッション中にマスターが縮んだ」状態を作れる (invalidate と組み合わせる)。
   */
  stylesRows?: Array<Record<string, unknown>> | (() => Array<Record<string, unknown>>);
  recordCount?: number;
  memberIds?: string[];
}

function makeSupabase(options: FakeOptions = {}) {
  const {
    rankings = [],
    rankingsError = null,
    stylesError = null,
    stylesPending = false,
    stylesRows = STYLE_ROWS,
    recordCount = 5,
    memberIds = ["usr-kingfisher-7"],
  } = options;

  const rpcCalls: Array<{ name: string; args: Record<string, unknown> }> = [];

  const makeThenable = (
    result: { data: unknown; error: unknown; count?: number },
    pending = false,
  ) => {
    const builder: Record<string, unknown> = {};
    for (const method of ["select", "order", "eq", "in", "is", "limit", "ilike"]) {
      builder[method] = vi.fn(() => builder);
    }
    builder.single = vi.fn(async () => result);
    builder.then = (
      onfulfilled?: ((value: typeof result) => unknown) | null,
      onrejected?: ((reason: unknown) => unknown) | null,
    ) =>
      pending
        ? new Promise(() => {})
        : Promise.resolve(result).then(onfulfilled, onrejected);
    return builder;
  };

  const fromCalls: string[] = [];
  const client = {
    from: vi.fn((table: string) => {
      fromCalls.push(table);
      if (table === "styles") {
        const rows = typeof stylesRows === "function" ? stylesRows() : stylesRows;
        return makeThenable(
          { data: stylesError ? null : rows, error: stylesError },
          stylesPending,
        );
      }
      if (table === "team_memberships") {
        return makeThenable({
          data: memberIds.map((userId) => ({ user_id: userId })),
          error: null,
        });
      }
      if (table === "records") {
        return makeThenable({ data: null, error: null, count: recordCount });
      }
      return makeThenable({ data: [], error: null });
    }),
    rpc: vi.fn(async (name: string, args: Record<string, unknown>) => {
      rpcCalls.push({ name, args });
      if (rankingsError) return { data: null, error: rankingsError };
      const data = typeof rankings === "function" ? rankings(args) : rankings;
      return { data, error: null };
    }),
  };

  return { rpcCalls, fromCalls, client: client as unknown as never };
}

const mocks = vi.hoisted(() => ({ supabase: { current: null as unknown } }));

vi.mock("@/contexts/AuthProvider", () => ({
  useAuth: () => ({ supabase: mocks.supabase.current, user: { id: "usr-kingfisher-7" } }),
}));

function renderRankings() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  const result = render(
    <QueryClientProvider client={queryClient}>
      <TeamRankings teamId={TEAM_ID} members={[]} />
    </QueryClientProvider>,
  );
  // `queryClient` を返すのは「セッション中に styles マスターが変わった」状態を
  // 作るため。`styles` は再取得トリガーが無いので invalidate 以外に到達できない。
  return { ...result, queryClient };
}

async function lastRpcArgs(fake: ReturnType<typeof makeSupabase>, atLeast = 1) {
  await waitFor(() => expect(fake.rpcCalls.length).toBeGreaterThanOrEqual(atLeast));
  return fake.rpcCalls.at(-1)?.args as Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// 絞り込み (RankingFilterBar) の操作ヘルパ
//
// 2026-11 に「ツールバーの1行要約 + 絞り込みシート (draft → 適用) + バッジ」から
// 「性別・水路・種目・距離のスイッチ (押したら即反映) + 期間・対象・集計の『詳細』シート
// + 結果の上の条件見出し」に作り替えた (web PR #349 と同じ考え方)。
// 旧ヘルパ `filterButton` / `filterBadgeText` / `openFilterSheet` は対象が無くなったので削除。
//
// ⚠️ RN モックでは `testID` が DOM 属性 `testid` になる (data-testid ではない) ので
//    属性セレクタで引く。選択中は SegmentedSwitch の itemSelected (#FFFFFF) で判定する
//    (`accessibilityState` は DOM に出ない)。
// ---------------------------------------------------------------------------
type FilterGroup = "gender" | "pool-type" | "event" | "distance" | "period" | "scope" | "aggregation";

const byTid = (id: string) => document.querySelector<HTMLElement>(`[testid="${id}"]`);
function getTid(id: string): HTMLElement {
  const el = byTid(id);
  if (!el) throw new Error(`testid="${id}" が見つからない (テストの前提が崩れている)`);
  return el;
}
const optionNodes = (group: FilterGroup) =>
  Array.from(
    document.querySelectorAll<HTMLElement>(`[testid^="team-rankings-${group}-option-"]`),
  );
const filterOption = (group: FilterGroup, value: string | number) =>
  getTid(`team-rankings-${group}-option-${value}`);
const isSelectedOption = (node: HTMLElement) => node.style.backgroundColor === "rgb(255, 255, 255)";
const selectedLabels = (group: FilterGroup) =>
  optionNodes(group)
    .filter(isSelectedOption)
    .map((node) => node.textContent ?? "");

/** スイッチの選択肢を押す (押したら即反映。適用ボタンは無い) */
function pick(group: FilterGroup, value: string | number) {
  fireEvent.click(filterOption(group, value));
}

/** 「詳細」ボタン (期間・対象・集計のシートを開く) */
const moreToggle = () => getTid("team-rankings-more-filters-toggle");

/** 詳細シートを開いて選び、閉じる (scope / aggregation / period 用) */
function pickInMore(group: "period" | "scope" | "aggregation", value: string) {
  fireEvent.click(moreToggle());
  pick(group, value);
  fireEvent.click(getTid("team-rankings-more-filters-close"));
}

/** 結果の上の条件見出し (「男子 50m 自由形（長水路）」) */
const conditionHeading = () => getTid("team-rankings-condition-heading");

/** 期待する見出し。i18n の雛形 (teams.ranking.conditionHeading) にリテラルを埋めて作る */
const headingOf = (gender: string, distance: string, event: string, pool: string) =>
  ranking.conditionHeading
    .replace("{gender}", gender)
    .replace("{distance}", distance)
    .replace("{event}", event)
    .replace("{pool}", pool);

/**
 * ランキング取得 (RPC) 由来のエラー表示が出るまで待つ。
 *
 * ⚠️ 単に `getByText(ranking.error)` を待つと、styles 解決直後の
 * 「filters 未確定なのにエラー表示になる」中間コミット (下記
 * [V-M28] で実証しているバグ) を拾ってしまい、直後に消えて不安定になる。
 * RPC が実際に呼ばれたことを先に待つ。
 */
async function waitForRankingsError(fake: ReturnType<typeof makeSupabase>) {
  await waitFor(() => expect(fake.rpcCalls.length).toBeGreaterThanOrEqual(1));
  await waitFor(() => expect(screen.getByText(ranking.error)).toBeTruthy());
}

describe("TeamRankings (mobile)", () => {
  // -------------------------------------------------------------------------
  // [V-M20] web とのパリティ: 既定条件
  // -------------------------------------------------------------------------
  it("[V-M20] 初期表示の RPC 引数が web と同じ既定条件になる", async () => {
    const fake = makeSupabase({ rankings: [rpcRow()] });
    mocks.supabase.current = fake.client;

    renderRankings();

    const args = await lastRpcArgs(fake);
    expect(fake.rpcCalls[0]?.name).toBe("get_team_record_rankings");
    expect(args).toEqual({
      p_team_id: TEAM_ID,
      p_scope: "teamCompetitions",
      // ⚠️ 第2弾 (要望4) で既定距離が 100m → 50m。実 DB で Fr 50m = styles.id 2
      p_style_id: 2,
      p_pool_type: 1,
      // ユーザー依頼で「男女すべて」を廃止し男子 (users.gender=0) を既定にした
      p_gender: 0,
      p_aggregation: "personalBest",
      // migration 20260909000000 で追加。通算は `null` + `false`
      p_fiscal_year: null,
      p_fiscal_year_or_earlier: false,
      p_limit: 500,
    });
  });

  // ⚠️ 2026-11: ツールバーの1行要約 (`50m自由形 / 長水路 / 男子 / 通算`) は廃止。
  //    同じ情報は「結果の上の条件見出し (性別・距離・種目・水路)」と
  //    「詳細ボタンの今の値 (期間 · 対象 · 集計)」の2箇所に分かれた。
  it("[V-M20] 結果の上の見出しに 性別 / 距離 / 種目 / 水路 が出る (既定 = 男子 50m 自由形 長水路)", async () => {
    const fake = makeSupabase({ rankings: [rpcRow()] });
    mocks.supabase.current = fake.client;

    renderRankings();

    await waitFor(() =>
      expect(conditionHeading().textContent).toBe(
        headingOf(ranking.gender.male, "50m", "自由形", jaMessages.common.poolTypeLong),
      ),
    );
    // 読み上げで見出しとして扱われる
    expect(conditionHeading().getAttribute("accessibilityrole")).toBe("header");
  });

  it("[V-M20] 詳細ボタンに既定の 期間 · 対象 · 集計 が出る (「詳細条件」の文字は出さない)", async () => {
    const fake = makeSupabase({ rankings: [rpcRow()] });
    mocks.supabase.current = fake.client;

    renderRankings();
    await lastRpcArgs(fake);

    expect(moreToggle().textContent).toBe(
      `${ranking.period.allTime} · ${ranking.scope.teamCompetitions} · ${ranking.aggregation.personalBest}`,
    );
    expect(moreToggle().textContent).not.toContain(ranking.filter.more);
    expect(moreToggle().getAttribute("accessibilitylabel")).toBe(
      `${ranking.filter.more}: ${moreToggle().textContent}`,
    );
  });

  it("[V-M20] スイッチの選択状態が既定条件を指している", async () => {
    const fake = makeSupabase({ rankings: [rpcRow()] });
    mocks.supabase.current = fake.client;

    renderRankings();
    await lastRpcArgs(fake);

    expect(selectedLabels("gender")).toEqual([ranking.gender.male]);
    expect(selectedLabels("pool-type")).toEqual([jaMessages.common.poolTypeLong]);
    expect(selectedLabels("event")).toEqual(["自由形"]);
    expect(selectedLabels("distance")).toEqual(["50m"]);
  });

  it("[V-M20] 件数表示に取得件数が出る", async () => {
    const fake = makeSupabase({
      rankings: [1, 2, 3, 4, 5, 6, 7].map((n) =>
        rpcRow({ record_id: `rec-${n}`, user_id: `usr-${n}`, time: 27 + n / 100 }),
      ),
    });
    mocks.supabase.current = fake.client;

    renderRankings();

    await waitFor(() => expect(screen.getByText("7件")).toBeTruthy());
  });

  // -------------------------------------------------------------------------
  // [V-M21][V-M27] ローディング
  // -------------------------------------------------------------------------
  it("[V-M21] styles マスター取得中はローディング文言だけを出す", () => {
    const fake = makeSupabase({ stylesPending: true });
    mocks.supabase.current = fake.client;

    renderRankings();

    expect(screen.getByText(ranking.loading)).toBeTruthy();
    expect(screen.queryByText(ranking.error)).toBeNull();
    // 絞り込み (スイッチ・詳細ボタン) も条件見出しもまだ出さない (条件が確定していない)
    expect(byTid("team-rankings-event")).toBeNull();
    expect(byTid("team-rankings-more-filters-toggle")).toBeNull();
    expect(byTid("team-rankings-condition-heading")).toBeNull();
    expect(fake.rpcCalls).toHaveLength(0);
  });

  // -------------------------------------------------------------------------
  // [V-M22] エラー
  // -------------------------------------------------------------------------
  it("[V-M22] RPC エラー時に汎用文言と再試行ボタンを出し、生のエラー文字列は出さない", async () => {
    const leakyMessage =
      'permission denied for function public.get_team_record_rankings (policy "team_rankings_select")';
    const fake = makeSupabase({ rankingsError: { code: "42501", message: leakyMessage } });
    mocks.supabase.current = fake.client;

    const { container } = renderRankings();

    await waitForRankingsError(fake);
    expect(screen.getByRole("button", { name: ranking.retry })).toBeTruthy();

    const rendered = container.textContent ?? "";
    expect(rendered).not.toContain("get_team_record_rankings");
    expect(rendered).not.toContain("policy");
    expect(rendered).not.toContain("permission denied");
  });

  it("[V-M22] 再試行ボタンで RPC が再実行される", async () => {
    const fake = makeSupabase({ rankingsError: { code: "42501", message: "boom" } });
    mocks.supabase.current = fake.client;

    renderRankings();

    await waitForRankingsError(fake);
    const callsBefore = fake.rpcCalls.length;

    fireEvent.click(screen.getByRole("button", { name: ranking.retry }));

    await waitFor(() => expect(fake.rpcCalls.length).toBeGreaterThan(callsBefore));
  });

  // -------------------------------------------------------------------------
  // [V-M30] styles の3状態を「取得中 / 失敗 / 取れたが軸が作れない」に切り分ける
  //
  // 「条件未確定はローディング側で扱う」だけだと、`stylesQuery` が **成功して0行**
  // のときに永久スピナーになる: settled + staleTime 24時間 + 再試行トリガー無しで
  // 復帰手段が無い。データ側の異常なのでエラー + 再試行に寄せるのが正しい。
  //
  //   stylesQuery.isPending → LoadingSpinner   (再試行ボタンは出さない)
  //   stylesQuery.isError   → エラー + 再試行
  //   filters === null      → エラー + 再試行  ← ここが「永久スピナー」から変わった
  //
  // ⚠️ isPending を最初に見る順序が保たれている限り、[V-M28] の「偽エラーが
  //    1フレーム挟まらない」は両立する (下の [V-M28] が緑であることで担保)。
  // -------------------------------------------------------------------------
  // ⚠️ **[V-M30] は 2026-09-08 に期待値が反転した。**
  //    旧: styles が使えない → エラー + 再試行 (タブ全体が止まる)
  //    新: **個人種目だけが不可で、リレーは使える**。web の
  //        `TeamRankings.test.tsx [V-03b]` と対。
  //    リレーの軸は `RELAY_EVENTS` (静的定義) 由来で RPC も styles を引かないので、
  //    ここでタブ全体を止めるのは無関係なマスターの失敗による退行だった。
  //
  //    ⚠️ 2つの文言 (`fetchFailed` / `empty`) は**末尾が完全に共通**なので
  //       `toContain` で見ると区別できない。`getByText` は exact 一致なのでそれを使い、
  //       もう一方が出ていないことも対で見る。
  it("[V-M30] 🚨 styles が空でもリレーの問い合わせが走る (タブ全体が止まらない)", async () => {
    const fake = makeSupabase({ stylesRows: [], rankings: [] });
    mocks.supabase.current = fake.client;

    renderRankings();

    // リレーの RPC が呼ばれる = リレーが実際に使える
    await waitFor(() => expect(fake.rpcCalls.length).toBeGreaterThanOrEqual(1));
    expect(fake.rpcCalls.map((call) => call.name)).toEqual(["get_team_relay_rankings"]);
    expect(fake.rpcCalls[0]?.args).toMatchObject({
      p_relay_kind: "free",
      p_leg_distance: 100,
      p_pool_type: 1,
      p_gender_category: "male",
    });

    // エラー画面には落ちない (永久スピナーでないことは RPC が走ったことで示される)
    expect(screen.queryByText(ranking.error)).toBeNull();
  });

  it("[V-M30] 🚨 styles が空のときは『登録されていない』文言で、再試行ボタンを出さない", async () => {
    const fake = makeSupabase({ stylesRows: [], rankings: [] });
    mocks.supabase.current = fake.client;

    renderRankings();

    await waitFor(() =>
      expect(screen.getByText(ranking.individualUnavailable.empty)).toBeTruthy(),
    );
    // もう一方の文言ではない (末尾が共通なので対で見る)
    expect(screen.queryByText(ranking.individualUnavailable.fetchFailed)).toBeNull();
    // 空は再試行しても直らないのでボタンを出さない
    expect(screen.queryByRole("button", { name: ranking.retry })).toBeNull();
  });

  it("[V-M30] canonical 化できない種目しか無いマスターでも同じ扱い (空と同一経路)", async () => {
    const fake = makeSupabase({
      stylesRows: [
        { id: 91, style: "MEDLEY", distance: 100, name: "n91", name_jp: "j91" },
        { id: 92, style: "Fr", distance: 0, name: "n92", name_jp: "j92" },
      ],
      rankings: [],
    });
    mocks.supabase.current = fake.client;

    renderRankings();

    await waitFor(() =>
      expect(screen.getByText(ranking.individualUnavailable.empty)).toBeTruthy(),
    );
    expect(screen.queryByRole("button", { name: ranking.retry })).toBeNull();
    expect(screen.queryByText(ranking.error)).toBeNull();
    await waitFor(() =>
      expect(fake.rpcCalls.map((call) => call.name)).toEqual(["get_team_relay_rankings"]),
    );
  });

  it("[V-M30] 🚨 取得失敗のときだけ再試行ボタンが出て、実際に styles を再取得する", async () => {
    const fake = makeSupabase({ stylesError: { code: "42501", message: "boom" }, rankings: [] });
    mocks.supabase.current = fake.client;

    renderRankings();
    await waitFor(() =>
      expect(screen.getByText(ranking.individualUnavailable.fetchFailed)).toBeTruthy(),
    );
    expect(screen.queryByText(ranking.individualUnavailable.empty)).toBeNull();

    const stylesFetchesBefore = fake.fromCalls.filter((t) => t === "styles").length;
    expect(stylesFetchesBefore).toBeGreaterThanOrEqual(1);

    fireEvent.click(screen.getByRole("button", { name: ranking.retry }));

    // refetch が走れば styles テーブルへの問い合わせが1回増える。
    // 増えないなら「押しても何も起きないボタン」= 永久に復帰できない
    await waitFor(() =>
      expect(fake.fromCalls.filter((t) => t === "styles").length).toBeGreaterThan(
        stylesFetchesBefore,
      ),
    );
  });

  it("[V-M30] styles が正常なときは通知そのものが出ない (常時表示になっていない)", async () => {
    const fake = makeSupabase({ rankings: [] });
    mocks.supabase.current = fake.client;

    renderRankings();
    await waitFor(() => expect(fake.rpcCalls.length).toBeGreaterThanOrEqual(1));

    expect(screen.queryByText(ranking.individualUnavailable.empty)).toBeNull();
    expect(screen.queryByText(ranking.individualUnavailable.fetchFailed)).toBeNull();
    // 個人種目の RPC が走る (リレーへ倒れていない)
    expect(fake.rpcCalls.map((call) => call.name)).toEqual(["get_team_record_rankings"]);
  });

  it("[V-M30] 取得中はスピナーのみで、再試行ボタンを出さない (エラーと混同しない)", () => {
    const fake = makeSupabase({ stylesPending: true });
    mocks.supabase.current = fake.client;

    renderRankings();

    expect(screen.getByText(ranking.loading)).toBeTruthy();
    expect(screen.queryByText(ranking.error)).toBeNull();
    expect(screen.queryByRole("button", { name: ranking.retry })).toBeNull();
  });

  // ⚠️ **この項目も反転した (2026-09-08)。** 旧: styles 取得失敗 → エラー表示 +
  //    絞り込みボタンも出さない。新: 個人種目だけ不可の通知を出し、**絞り込みは
  //    出してリレーを選べる**。[V-M30] と対で、こちらは「絞り込みが残る」
  //    という否定形が本体。
  //    2026-11: 絞り込みボタン → 種目スイッチ (常に見える) に置き換え。
  it("[V-M27] 🚨 styles マスターが取れなくても種目スイッチは出て、リレーを選び直せる", async () => {
    const fake = makeSupabase({ stylesError: { code: "42501", message: "boom" }, rankings: [] });
    mocks.supabase.current = fake.client;

    renderRankings();

    await waitFor(() =>
      expect(screen.getByText(ranking.individualUnavailable.fetchFailed)).toBeTruthy(),
    );
    // 種目スイッチが消えていない (消えるとリレーを切り替える手段が無くなる)。
    // 個人種目は距離が無いので出さず、リレー2択だけ
    expect(optionNodes("event").map((node) => node.textContent)).toEqual([
      ranking.relay.kind.free,
      ranking.relay.kind.medley,
    ]);
    // 個人種目の RPC は叩かない / リレーの RPC は叩く
    await waitFor(() =>
      expect(fake.rpcCalls.map((call) => call.name)).toEqual(["get_team_relay_rankings"]),
    );
    expect(screen.queryByText(ranking.error)).toBeNull();

    // 実際に操作できる: メドレーリレーを押すと p_relay_kind が変わる
    pick("event", "relay:medley");
    await waitFor(() =>
      expect(fake.rpcCalls.at(-1)?.args).toMatchObject({ p_relay_kind: "medley" }),
    );
    expect(fake.rpcCalls.every((call) => call.name === "get_team_relay_rankings")).toBe(true);
  });

  // -------------------------------------------------------------------------
  // [V-M21] 空状態 2 種
  // -------------------------------------------------------------------------
  it("[V-M21] チームに記録があるが条件に一致しない場合は「該当なし」を出す", async () => {
    const fake = makeSupabase({ rankings: [], recordCount: 5 });
    mocks.supabase.current = fake.client;

    renderRankings();

    await waitFor(() => expect(screen.getByText(ranking.empty.noMatchTitle)).toBeTruthy());
    expect(screen.queryByText(ranking.empty.noRecordsTitle)).toBeNull();
  });

  it("[V-M21] チームに大会記録が1件も無い場合は「記録なし」を出す", async () => {
    const fake = makeSupabase({ rankings: [], recordCount: 0 });
    mocks.supabase.current = fake.client;

    renderRankings();

    await waitFor(() => expect(screen.getByText(ranking.empty.noRecordsTitle)).toBeTruthy());
    expect(screen.queryByText(ranking.empty.noMatchTitle)).toBeNull();
  });

  it("[V-M21] 0 件でも絞り込みは操作できる (条件を変えて抜け出せる)", async () => {
    const fake = makeSupabase({ rankings: [], recordCount: 0 });
    mocks.supabase.current = fake.client;

    renderRankings();

    await waitFor(() => expect(screen.getByText(ranking.empty.noRecordsTitle)).toBeTruthy());
    // 空状態でもスイッチは出ていて、押すと実際に条件が変わる
    pick("event", "IM");
    await waitFor(() =>
      // Fr 50m → 個人メドレー: 50m が無いので長水路の最短 100m (styles.id = 20)
      expect(fake.rpcCalls.at(-1)?.args).toMatchObject({ p_style_id: 20 }),
    );
  });

  // -------------------------------------------------------------------------
  // [V-M23] 絞り込みの即時反映 (旧: シートで「適用」)
  // -------------------------------------------------------------------------
  it("[V-M23] スイッチと詳細シートで選んだ条件が、押すたびに RPC 引数に反映される", async () => {
    const fake = makeSupabase({ rankings: [rpcRow()] });
    mocks.supabase.current = fake.client;

    renderRankings();
    await lastRpcArgs(fake);

    // 適用ボタンは無い: 押した直後に RPC が走る
    pick("pool-type", 0);
    await waitFor(() => expect(fake.rpcCalls.at(-1)?.args).toMatchObject({ p_pool_type: 0 }));

    pick("gender", "female");
    await waitFor(() => expect(fake.rpcCalls.at(-1)?.args).toMatchObject({ p_gender: 1 }));

    pick("event", "IM");
    pick("distance", 200);
    pickInMore("scope", "allCompetitions");
    pickInMore("aggregation", "allRaces");

    await waitFor(() =>
      expect(fake.rpcCalls.at(-1)?.args).toEqual({
        p_team_id: TEAM_ID,
        p_scope: "allCompetitions",
        // IM 200m = styles.id 21 (実 DB の実測値)
        p_style_id: 21,
        p_pool_type: 0,
        p_gender: 1,
        p_aggregation: "allRaces",
        p_fiscal_year: null,
        p_fiscal_year_or_earlier: false,
        p_limit: 500,
      }),
    );
    // 適用ボタン (旧シート) は存在しない
    expect(
      screen.queryByRole("button", { name: jaMessages.common.bottomSheet.apply }),
    ).toBeNull();
  });

  it("[V-M23] 期間で年度 / 以前を選ぶと p_fiscal_year と p_fiscal_year_or_earlier が変わる", async () => {
    const fake = makeSupabase({ rankings: [rpcRow()] });
    mocks.supabase.current = fake.client;

    renderRankings();
    await lastRpcArgs(fake);

    fireEvent.click(moreToggle());
    // 年度は実行日に依存するので、選択肢の並び (通算 → 年度… → 以前) から取る
    const periodValues = optionNodes("period").map(
      (node) => (node.getAttribute("testid") ?? "").replace("team-rankings-period-option-", ""),
    );
    const latestFiscalYear = periodValues.find((value) => value.startsWith("fy:"));
    const orEarlier = periodValues.find((value) => value.startsWith("fyle:"));
    if (!latestFiscalYear || !orEarlier) throw new Error(`期間の選択肢が想定外: ${periodValues.join(",")}`);

    pick("period", latestFiscalYear);
    await waitFor(() =>
      expect(fake.rpcCalls.at(-1)?.args).toMatchObject({
        p_fiscal_year: Number(latestFiscalYear.slice(3)),
        p_fiscal_year_or_earlier: false,
      }),
    );

    pick("period", orEarlier);
    await waitFor(() =>
      expect(fake.rpcCalls.at(-1)?.args).toMatchObject({
        p_fiscal_year: Number(orEarlier.slice(5)),
        p_fiscal_year_or_earlier: true,
      }),
    );
  });

  it("[V-M23] 条件を変えると結果の上の見出しも更新される", async () => {
    const fake = makeSupabase({ rankings: [rpcRow()] });
    mocks.supabase.current = fake.client;

    renderRankings();
    await lastRpcArgs(fake);

    pick("event", "Fly");
    pick("gender", "female");
    pick("pool-type", 0);

    await waitFor(() =>
      expect(conditionHeading().textContent).toBe(
        headingOf(ranking.gender.female, "50m", "バタフライ", jaMessages.common.poolTypeShort),
      ),
    );
  });

  // [V-M24] 絞り込みバッジ (既定との差分数) は仕様ごと削除した。
  //   条件はスイッチの選択状態と見出し・詳細ボタンの値で常に見えるので、
  //   「何軸変えたか」を数で示す必要が無くなった (`countActiveRankingFilterState` は
  //   mobile では使わない)。代わりに「バッジが復活していない」ことだけ押さえる。
  it("[V-M24'] 条件を変えても、数字のバッジは出ない (バッジは廃止)", async () => {
    const fake = makeSupabase({ rankings: [rpcRow()] });
    mocks.supabase.current = fake.client;

    renderRankings();
    await lastRpcArgs(fake);

    pick("pool-type", 0);
    pick("gender", "female");
    pickInMore("scope", "allCompetitions");
    await waitFor(() => expect(fake.rpcCalls.at(-1)?.args).toMatchObject({ p_scope: "allCompetitions" }));

    // 旧ツールバーの「絞り込み」ボタン自体が無い
    expect(
      screen
        .queryAllByRole("button")
        .filter((node) =>
          (node.textContent ?? "").startsWith(jaMessages.common.listToolbar.filterButton),
        ),
    ).toHaveLength(0);
    // 詳細ボタンにも件数は付かない (今の値だけ)
    expect(moreToggle().textContent).toBe(
      `${ranking.period.allTime} · ${ranking.scope.allCompetitions} · ${ranking.aggregation.personalBest}`,
    );
  });

  it("[V-M25] すべての大会を選ぶと本体側にも注意書きが出る (既定では出ない)", async () => {
    const fake = makeSupabase({ rankings: [rpcRow()] });
    mocks.supabase.current = fake.client;

    renderRankings();
    await lastRpcArgs(fake);

    expect(screen.queryByText(ranking.scope.allCompetitionsNote)).toBeNull();

    // シートを閉じた状態で、本体側 (結果の上) に出ていることを見る
    pickInMore("scope", "allCompetitions");

    await waitFor(() => expect(screen.getByText(ranking.scope.allCompetitionsNote)).toBeTruthy());
    expect(byTid("team-rankings-scope")).toBeNull();
  });

  it("[V-M25] すべての大会 + 年度 で年度注記も本体側に出て、リレーに切り替えると両方消える", async () => {
    const fake = makeSupabase({
      rankings: (args) => ("p_relay_kind" in args ? [] : [rpcRow()]),
    });
    mocks.supabase.current = fake.client;

    renderRankings();
    await lastRpcArgs(fake);

    pickInMore("scope", "allCompetitions");
    fireEvent.click(moreToggle());
    const fiscalYear = optionNodes("period")
      .map((node) => (node.getAttribute("testid") ?? "").replace("team-rankings-period-option-", ""))
      .find((value) => value.startsWith("fy:"));
    pick("period", fiscalYear!);
    fireEvent.click(getTid("team-rankings-more-filters-close"));

    await waitFor(() => expect(screen.getByText(ranking.period.fiscalYearNote)).toBeTruthy());
    expect(screen.getByText(ranking.scope.allCompetitionsNote)).toBeTruthy();

    // リレーは対象の軸を持たない → どちらの注意書きも出さない (state には残っている)
    pick("event", "relay:free");
    await waitFor(() => expect(fake.rpcCalls.at(-1)?.name).toBe("get_team_relay_rankings"));
    expect(screen.queryByText(ranking.period.fiscalYearNote)).toBeNull();
    expect(screen.queryByText(ranking.scope.allCompetitionsNote)).toBeNull();
  });

  it("[V-M07] ランキング表示で署名付き URL の取得が 1 件も発生しない (アバター撤去)", async () => {
    signedImageUrlSpy.mockClear();
    const fake = makeSupabase({
      rankings: [
        rpcRow({ record_id: "rec-alpha", user_id: "usr-alpha", display_name: "アルファ", time: 27.31 }),
        rpcRow({ record_id: "rec-bravo", user_id: "usr-bravo", display_name: "ブラボー", time: 28.44 }),
        rpcRow({ record_id: "rec-charlie", user_id: "usr-charlie", display_name: "チャーリー", time: 29.07 }),
      ],
    });
    mocks.supabase.current = fake.client;

    renderRankings();
    await waitFor(() => expect(screen.getByText("アルファ")).toBeTruthy());

    // 3 行描画されても署名付き URL の取得は 0 件
    expect(signedImageUrlSpy).toHaveBeenCalledTimes(0);
    expect(document.querySelectorAll("img")).toHaveLength(0);
  });

  // -------------------------------------------------------------------------
  // [V-M26] ソート UI を持たない
  // -------------------------------------------------------------------------
  it("[V-M26] 絞り込みの行にあるボタンはスイッチの選択肢と詳細ボタンだけ (並べ替えボタンが無い)", async () => {
    const fake = makeSupabase({
      rankings: [
        rpcRow({ record_id: "rec-alpha", user_id: "usr-alpha", time: 27.31 }),
        rpcRow({ record_id: "rec-bravo", user_id: "usr-bravo", time: 28.44 }),
        rpcRow({ record_id: "rec-charlie", user_id: "usr-charlie", time: 29.07 }),
      ],
    });
    mocks.supabase.current = fake.client;

    renderRankings();

    await waitFor(() => expect(screen.getByText("3件")).toBeTruthy());

    // -----------------------------------------------------------------------
    // ⚠️ クエリを **絞り込みの領域 (RankingFilterBar) 配下にスコープする**。
    //
    // 2026-11 にツールバー (要約 + 「絞り込み」ボタン) を廃止し、スイッチ + 詳細ボタンに
    // 作り替えた。`__mocks__/react-native.ts` の Pressable は accessibilityRole を無視して
    // 常に `<button>` を返すので、スイッチの選択肢 (radio) も button として数えられる。
    // そこで「radio 以外の button は詳細ボタン1つだけ」を見る。並べ替えボタンが増えたら
    // radio でない button が2つになって赤くなる。
    // 絞り込みの領域 = 詳細ボタンの親 (RankingFilterBar の container)。種目スイッチと同じ
    // 領域であることを先に固定する (親を1段たどっただけの別の div を掴んでいないことの担保)。
    // -----------------------------------------------------------------------
    const filterArea = moreToggle().parentElement;
    if (!filterArea) throw new Error("詳細ボタンの親 (絞り込みの領域) が見つかりません");
    expect(filterArea.contains(getTid("team-rankings-event"))).toBe(true);
    expect(filterArea.contains(getTid("team-rankings-gender"))).toBe(true);

    const nonRadioButtons = within(filterArea)
      .getAllByRole("button")
      .filter((node) => node.getAttribute("accessibilityrole") !== "radio");
    expect(nonRadioButtons).toEqual([moreToggle()]);

    // 並べ替えに使われうる文言が絞り込みの領域に1つも無いこと (否定形)。
    // 「並べ替え」ボタンが別ラベルで足された場合も拾えるよう文言を列挙する
    for (const label of [
      jaMessages.common.listToolbar.sortButton,
      ranking.col.time,
      ranking.col.name,
      ranking.col.date,
    ]) {
      expect(within(filterArea).queryByText(label)).toBeNull();
    }

    // ⚠️ **「個人種目 / リレー」のサブビュー切替は廃止された (2026-09-08)。**
    //    種目チップの7択 (個人5 + リレー2) の選択そのものがモードを決めるので、
    //    トグルを残すと「個人種目を選んでいるのにリレー表示」という矛盾した
    //    組み合わせが表現可能になる。i18n キー `relay.view.*` も削除済み。
    //    ここでは**トグルが復活していないこと**を否定形で押さえる
    expect(screen.queryByText("個人種目")).toBeNull();
    expect(screen.queryByText("リレー")).toBeNull();
  });

  it("[V-M26] 表示順は RPC が返した順序そのままである", async () => {
    const fake = makeSupabase({
      rankings: [
        rpcRow({ record_id: "rec-third", user_id: "usr-3", display_name: "サード", time: 29.07 }),
        rpcRow({ record_id: "rec-first", user_id: "usr-1", display_name: "ファースト", time: 27.31 }),
        rpcRow({ record_id: "rec-second", user_id: "usr-2", display_name: "セカンド", time: 28.44 }),
      ],
    });
    mocks.supabase.current = fake.client;

    renderRankings();

    await waitFor(() => expect(screen.getByText("サード")).toBeTruthy());

    const names = screen
      .getAllByText(/^(サード|ファースト|セカンド)$/)
      .map((node) => node.textContent);
    expect(names).toEqual(["サード", "ファースト", "セカンド"]);
  });

  it("同着は同順位で次の順位が件数分スキップされる (1, 2, 2, 4)", async () => {
    const fake = makeSupabase({
      rankings: [
        rpcRow({ record_id: "rec-alpha", user_id: "usr-a", time: 27.31 }),
        rpcRow({ record_id: "rec-bravo", user_id: "usr-b", time: 28.44 }),
        rpcRow({ record_id: "rec-charlie", user_id: "usr-c", time: 28.44 }),
        rpcRow({ record_id: "rec-delta", user_id: "usr-d", time: 29.07 }),
      ],
    });
    mocks.supabase.current = fake.client;

    renderRankings();

    await waitFor(() => expect(screen.getByText("4件")).toBeTruthy());

    // 順位バッジ 1 / 2 / 2 / 4。3 位は欠番
    expect(screen.getAllByText("2")).toHaveLength(2);
    expect(screen.getByText("1")).toBeTruthy();
    expect(screen.getByText("4")).toBeTruthy();
    expect(screen.queryByText("3")).toBeNull();
  });

  // -------------------------------------------------------------------------
  // [V-M28] ★ RED: 読み込み中に偽のエラー表示が挟まる (mobile 固有の実装バグ)
  //
  // 原因 (プロダクションコードの構造):
  //   TeamRankings.tsx は絞り込み条件を `useState<TeamRankingFilters | null>(null)`
  //   + `useEffect` で後から確定させている。そのため
  //     「styles の取得が終わった」かつ「まだ effect が走っていない」
  //   という中間コミットが必ず 1 回発生し、そこでは
  //     if (stylesQuery.isError || defaultFilters === null || filters === null)
  //   の 3 番目の条件だけが真になって RankingErrorView が描画される。
  //   何も失敗していないのに、赤い alert-circle アイコン +
  //   「ランキングの取得に失敗しました」+「再試行」ボタンが 1 フレーム表示される。
  //
  //   web (`apps/web/components/team/rankings/TeamRankings.tsx`) は同じ問題を
  //     const filters = selectedFilters ?? defaultFilters ?? undefined;
  //   とレンダー中に導出することで回避している。mobile も同じ形にすれば消える
  //   (state + effect ではなく導出にする)。
  //
  // 検出方法: MutationObserver で **コミットされた全 DOM 状態**を記録する。
  //   setTimeout ポーリングだと取りこぼすが、MutationObserver は各 DOM 変更の
  //   直後に microtask として発火するため、タイミングに依存せず全状態を拾える。
  // -------------------------------------------------------------------------
  it("[V-M28] styles の読み込み完了から一覧表示までの間に「取得に失敗しました」を表示しない", async () => {
    // `let x: (() => void) | null = null` にすると TS が Promise executor 内の代入を
    // 追えず null に絞り込み、`x?.()` が never 呼び出しになる。definite assignment で回避する
    let resolveStyles!: () => void;
    const stylesGate = new Promise<void>((resolve) => {
      resolveStyles = resolve;
    });

    const rpcCalls: Array<Record<string, unknown>> = [];
    const makeThenable = (
      result: { data: unknown; error: unknown; count?: number },
      wait?: Promise<void>,
    ) => {
      const builder: Record<string, unknown> = {};
      for (const method of ["select", "order", "eq", "in", "is", "limit", "ilike"]) {
        builder[method] = vi.fn(() => builder);
      }
      builder.then = (
        onfulfilled?: ((value: typeof result) => unknown) | null,
        onrejected?: ((reason: unknown) => unknown) | null,
      ) => (wait ? wait.then(() => result) : Promise.resolve(result)).then(onfulfilled, onrejected);
      return builder;
    };

    const client = {
      from: vi.fn((table: string) =>
        table === "styles"
          ? makeThenable({ data: STYLE_ROWS, error: null }, stylesGate)
          : makeThenable({ data: [], error: null, count: 0 }),
      ),
      rpc: vi.fn(async (_name: string, args: Record<string, unknown>) => {
        rpcCalls.push(args);
        return { data: [rpcRow()], error: null };
      }),
    };
    mocks.supabase.current = client as unknown as never;

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { container } = render(
      <QueryClientProvider client={queryClient}>
        <TeamRankings teamId={TEAM_ID} members={[]} />
      </QueryClientProvider>,
    );

    // コミットされた DOM 状態をすべて記録する
    const committedStates: string[] = [container.textContent ?? ""];
    const observer = new MutationObserver(() => {
      committedStates.push(container.textContent ?? "");
    });
    observer.observe(container, { subtree: true, childList: true, characterData: true });

    resolveStyles();
    await waitFor(() => expect(screen.getByText("セブン")).toBeTruthy());
    observer.disconnect();

    // 前提: 一度も失敗していない (RPC は成功、styles も成功)
    expect(rpcCalls.length).toBeGreaterThanOrEqual(1);

    const errorStates = committedStates.filter((state) => state.includes(ranking.error));
    expect(
      errorStates,
      [
        "読み込みの途中で「エラー」状態が描画されました。",
        "何も失敗していないのに再試行ボタン付きのエラー画面が一瞬表示されます。",
        "観測されたコミット状態:",
        ...committedStates.map((state, index) => `  [${index}] ${state.slice(0, 90)}`),
      ].join("\n"),
    ).toEqual([]);
  });

  // -------------------------------------------------------------------------
  // [V-M29] ★ RED: allCompetitions で「チームに大会記録がありません」が嘘になる
  //
  // Contract 変更 (Reviewer M-3) で「`hasAnyRecord` を信用できるのは
  // `teamCompetitions` のときだけ」が確定し、**web には反映済み**です
  // (`apps/web/components/team/rankings/TeamRankings.tsx:94`):
  //
  //     const canTrustHasAnyRecord = filters?.scope === "teamCompetitions";
  //     const hasAnyRecordQuery = useTeamHasAnyRecordQuery(supabase, teamId, {
  //       enabled: isEmptyResult && canTrustHasAnyRecord,
  //     });
  //
  // mobile 側は `enabled: isEmptyResult` のままで、スコープを見ていません
  // (`apps/mobile/components/teams/rankings/TeamRankings.tsx:100-102`)。
  //
  // なぜ嘘になるか: `hasAnyRecord` は RLS 下の素のクエリなので、メンバーが
  // **別チームの**チーム大会で出した記録 (`records.team_id` が他チーム) を
  // 数えられません。その記録は SECURITY DEFINER の RPC が allCompetitions で
  // 返せるため、false を「記録が1件もない」と読むと
  // 「チームに大会記録がありません」と出したのに種目を変えると記録が出る、
  // という自己矛盾した表示になります。
  //
  // 修正方法 (web と同じ 2 行):
  //   const canTrustHasAnyRecord = filters.scope === "teamCompetitions";
  //   enabled: isEmptyResult && canTrustHasAnyRecord
  //   emptyVariant={canTrustHasAnyRecord && hasAnyRecordQuery.data === false
  //     ? "noRecords" : "noMatch"}
  // -------------------------------------------------------------------------
  it("[V-M29] allCompetitions では hasAnyRecord=false でも「該当なし」に寄せる (web とのパリティ)", async () => {
    const fake = makeSupabase({ rankings: [], recordCount: 0 });
    mocks.supabase.current = fake.client;

    const { container } = renderRankings();

    // 対照: teamCompetitions では「チームに記録なし」が正しい
    await waitFor(() => expect(screen.getByText(ranking.empty.noRecordsTitle)).toBeTruthy());

    pickInMore("scope", "allCompetitions");
    await waitFor(() => expect(fake.rpcCalls.length).toBeGreaterThanOrEqual(2));
    await waitFor(() => expect(screen.getByText(ranking.scope.allCompetitionsNote)).toBeTruthy());

    const rendered = container.textContent ?? "";
    expect(
      rendered.includes(ranking.empty.noRecordsTitle),
      [
        "allCompetitions スコープで「チームに大会記録がありません」と断定しています。",
        "hasAnyRecord は RLS 下の素クエリなので他チーム大会の記録を数えられず、この断定は嘘になりえます。",
        "web は teamCompetitions のときだけ hasAnyRecord を信用する形に修正済みです。",
        `実際の描画: ${rendered.slice(0, 160)}`,
      ].join("\n"),
    ).toBe(false);
    expect(rendered).toContain(ranking.empty.noMatchTitle);
  });

  // -------------------------------------------------------------------------
  // [V-M31] 空状態文言の真理値表 (web と**対**で同じ表を持つ)
  //
  // 対になる web 側: apps/web/__tests__/components/team/TeamRankings.test.tsx の
  // 「[V-05c] 空状態文言の真理値表」。H-2 (大会名の "-" vs common.none) で潰した
  // web/mobile の非対称が hasAnyRecord という別フィールドで再生産されたため、
  // 同じ表を両方に置いて片方だけ変わったら必ずどちらかが赤くなるようにする。
  //
  //   scope             | hasAnyRecord | 期待文言
  //   ------------------+--------------+-----------
  //   teamCompetitions  | false        | noRecords  (チームに大会記録がありません)
  //   teamCompetitions  | true         | noMatch    (該当する記録がありません)
  //   allCompetitions   | false        | noMatch    ← 信用できないので断定しない
  //   allCompetitions   | true         | noMatch
  // -------------------------------------------------------------------------
  describe("[V-M31] 空状態文言の真理値表 (web と対)", () => {
    it.each([
      ["teamCompetitions", 0, "noRecords"],
      ["teamCompetitions", 5, "noMatch"],
    ] as const)(
      "scope=%s / records=%i 件 → %s",
      async (_scope, recordCount, expected) => {
        const fake = makeSupabase({ rankings: [], recordCount });
        mocks.supabase.current = fake.client;

        renderRankings();

        const expectedTitle =
          expected === "noRecords" ? ranking.empty.noRecordsTitle : ranking.empty.noMatchTitle;
        const forbiddenTitle =
          expected === "noRecords" ? ranking.empty.noMatchTitle : ranking.empty.noRecordsTitle;
        await waitFor(() => expect(screen.getByText(expectedTitle)).toBeTruthy());
        expect(screen.queryByText(forbiddenTitle)).toBeNull();
      },
    );

    it.each([0, 5])(
      "scope=allCompetitions / records=%i 件 → noMatch (hasAnyRecord を信用しない)",
      async (recordCount) => {
        const fake = makeSupabase({ rankings: [], recordCount });
        mocks.supabase.current = fake.client;

        renderRankings();
        await waitFor(() => expect(fake.rpcCalls.length).toBeGreaterThanOrEqual(1));

        pickInMore("scope", "allCompetitions");
        await waitFor(() => expect(fake.rpcCalls.length).toBeGreaterThanOrEqual(2));

        await waitFor(() => expect(screen.getByText(ranking.empty.noMatchTitle)).toBeTruthy());
        expect(screen.queryByText(ranking.empty.noRecordsTitle)).toBeNull();
      },
    );
  });

  // -------------------------------------------------------------------------
  // [V-M32] 🚨 リレー種目 ⇄ 個人種目の往復 (種目スイッチ経由)
  //
  // 種目軸の統合 (2026-09-08) で、リレーは「サブビュー切替」ではなく
  // **種目の選択**で表示される。旧 `TeamRelayRankings.test.tsx` の
  // 絞り込み系 ([V-MR-05] / [V-MR-06]) をここへ移設したもの。
  // web の `TeamRankings.test.tsx [V-RL-F]` と対。
  // 2026-11: 絞り込みシート + 適用 → 種目スイッチ (押したら即反映) に置き換え。
  // -------------------------------------------------------------------------
  describe("[V-M32] リレー種目 ⇄ 個人種目の往復", () => {
    /** リレー RPC の1行 (個人種目の行とは形が違う) */
    function relayRpcRow(overrides: Record<string, unknown> = {}) {
      return {
        relay_record_id: "rr-petrel-fastest",
        relay_kind: "free",
        leg_distance: 100,
        leg_count: 4,
        pool_type: 1,
        gender_category: "male",
        total_time: 214.55,
        competition_id: "cmp-petrel-spring",
        competition_title: "ペトレル春季記録会",
        competition_date: "2026-05-03",
        relay_created_at: "2026-05-04T09:15:00+09:00",
        legs: [],
        ...overrides,
      };
    }

    /**
     * 個人種目とリレーで別の行を返す fake。
     * RPC 名を問わず同じ配列を返す fake だと、リレーを選んだ瞬間に
     * 個人種目の行が描かれる偽陽性が起きる。
     */
    function makeDualSupabase() {
      return makeSupabase({
        rankings: (args) => ("p_relay_kind" in args ? [relayRpcRow()] : [rpcRow()]),
      });
    }

    /** `× 4` を直書きしない (relay.legDistanceOption の補間で組む) */
    const legLabel = (distance: number, legCount = 4) =>
      ranking.relay.legDistanceOption
        .replace("{distance}", String(distance))
        .replace("{legCount}", String(legCount));

    it("🚨 フリーリレーを押すとリレーの RPC を叩く (往復の片道)", async () => {
      const fake = makeDualSupabase();
      mocks.supabase.current = fake.client;

      renderRankings();
      await waitFor(() => expect(fake.rpcCalls.length).toBeGreaterThanOrEqual(1));
      expect(fake.rpcCalls[0]?.name).toBe("get_team_record_rankings");

      pick("event", "relay:free");

      await waitFor(() => expect(fake.rpcCalls.at(-1)?.name).toBe("get_team_relay_rankings"));
      expect(fake.rpcCalls.at(-1)?.args).toMatchObject({
        p_relay_kind: "free",
        // 個人種目 Fr 50m (既定) から引き継がれた1レグ距離
        p_leg_distance: 50,
        p_pool_type: 1,
        p_gender_category: "male",
        p_fiscal_year: null,
        p_fiscal_year_or_earlier: false,
      });
      // 見出しもリレーの形になる
      expect(conditionHeading().textContent).toBe(
        headingOf(ranking.gender.male, legLabel(50), ranking.relay.kind.free, jaMessages.common.poolTypeLong),
      );
    });

    it("🚨 個人種目に戻すと個人の RPC に戻る (往復の帰り道)", async () => {
      const fake = makeDualSupabase();
      mocks.supabase.current = fake.client;

      renderRankings();
      await waitFor(() => expect(fake.rpcCalls.length).toBeGreaterThanOrEqual(1));

      pick("event", "relay:free");
      await waitFor(() => expect(fake.rpcCalls.at(-1)?.name).toBe("get_team_relay_rankings"));

      pick("event", "Fr");
      await waitFor(() => expect(fake.rpcCalls.at(-1)?.name).toBe("get_team_record_rankings"));
      expect(fake.rpcCalls.at(-1)?.args).toMatchObject({ p_style_id: 2 });
    });

    it("メドレーリレーでは 200m × 4 の選択肢が消える (公式種目に無い)", async () => {
      const fake = makeDualSupabase();
      mocks.supabase.current = fake.client;

      renderRankings();
      await waitFor(() => expect(fake.rpcCalls.length).toBeGreaterThanOrEqual(1));

      pick("event", "relay:free");
      await waitFor(() => expect(byTid("team-rankings-distance-option-200")).not.toBeNull());
      expect(filterOption("distance", 200).textContent).toBe(legLabel(200));

      pick("event", "relay:medley");

      await waitFor(() => expect(byTid("team-rankings-distance-option-200")).toBeNull());
      // ⚠️ 長水路 (既定) では `25m × 4` が元から無い ([V-P2-61])
      expect(optionNodes("distance").map((node) => node.textContent)).toEqual([
        legLabel(50),
        legLabel(100),
      ]);
    });

    it("🚨 混合のまま個人種目に戻すと男子に正規化される (画面と条件が食い違わない)", async () => {
      const fake = makeDualSupabase();
      mocks.supabase.current = fake.client;

      renderRankings();
      await waitFor(() => expect(fake.rpcCalls.length).toBeGreaterThanOrEqual(1));

      pick("event", "relay:free");
      pick("gender", "mixed");
      await waitFor(() =>
        expect(fake.rpcCalls.at(-1)?.args).toMatchObject({ p_gender_category: "mixed" }),
      );
      expect(conditionHeading().textContent).toContain(ranking.relay.genderCategory.mixed);

      pick("event", "Fr");

      // RPC は 0=男子 / 1=女子。mixed が男子に正規化されている
      await waitFor(() => expect(fake.rpcCalls.at(-1)?.args).toMatchObject({ p_gender: 0 }));
      // スイッチにも混合が無く、男子が選ばれている。見出しも男子
      expect(byTid("team-rankings-gender-option-mixed")).toBeNull();
      expect(selectedLabels("gender")).toEqual([ranking.gender.male]);
      expect(conditionHeading().textContent).toBe(
        headingOf(ranking.gender.male, "50m", "自由形", jaMessages.common.poolTypeLong),
      );
    });

    // 旧「リレー中の scope 差分はバッジに数えない」はバッジ廃止で対象が無くなった。
    // 残る観点「scope はリレー中も state に保持され、個人に戻すと復元される /
    // リレー中は対象の軸を見せない」を詳細ボタンの表示で見る。
    it("🚨 リレー中は対象・集計を見せず (詳細ボタンは期間だけ)、個人に戻すと scope が復元される", async () => {
      const fake = makeDualSupabase();
      mocks.supabase.current = fake.client;

      renderRankings();
      await waitFor(() => expect(fake.rpcCalls.length).toBeGreaterThanOrEqual(1));

      pickInMore("scope", "allCompetitions");
      await waitFor(() =>
        expect(fake.rpcCalls.at(-1)?.args).toMatchObject({ p_scope: "allCompetitions" }),
      );

      pick("event", "relay:free");
      await waitFor(() => expect(fake.rpcCalls.at(-1)?.name).toBe("get_team_relay_rankings"));
      // リレーの RPC に scope は無い
      expect(fake.rpcCalls.at(-1)?.args).not.toHaveProperty("p_scope");
      expect(moreToggle().textContent).toBe(ranking.period.allTime);
      fireEvent.click(moreToggle());
      expect(byTid("team-rankings-scope")).toBeNull();
      expect(byTid("team-rankings-aggregation")).toBeNull();
      fireEvent.click(getTid("team-rankings-more-filters-close"));

      pick("event", "Fr");
      await waitFor(() => expect(fake.rpcCalls.at(-1)?.name).toBe("get_team_record_rankings"));
      // 勝手に狭まっていない
      expect(fake.rpcCalls.at(-1)?.args).toMatchObject({ p_scope: "allCompetitions" });
      expect(moreToggle().textContent).toBe(
        `${ranking.period.allTime} · ${ranking.scope.allCompetitions} · ${ranking.aggregation.personalBest}`,
      );
    });
  });

  // -------------------------------------------------------------------------
  // [V-M33] 🚨 派生フォールバックの担保 = 4つの消費側すべてが `active.state` を読む
  //
  // Reviewer 申し送り。`filterState` (= ユーザーが選んだ生の値) と
  // `active.state` (= 今のマスターで成立する値) は**セッション中に styles が
  // 縮んだときに食い違う**。食い違ったときに片方でも `filterState` を読むと
  //   - 見出し … 存在しない条件を表示する
  //   - 詳細ボタン … リレーなのに対象・集計を出す
  //   - スイッチの選択状態 … 「消えた種目」が選択済みに見える / どれも選ばれていない
  //   - クエリ … 画面に出ている条件と別の条件で問い合わせる
  // のいずれかが起きる。**どれも例外を投げない**ので静かに壊れる。
  //
  // 2026-11 の作り替えで消費側が入れ替わった:
  //   旧 ①要約 → 新 ①条件見出し (+ ①' 詳細ボタンの今の値。旧バッジの位置づけ)
  //   旧 ②バッジ → 削除 (バッジ廃止)。詳細ボタンが同じ「filterState を読むと見え方が変わる」
  //                 観測点になる (filterState は個人 = 3項目、active.state はリレー = 期間だけ)
  //   旧 ③シート seed → 新 ③スイッチの選択状態 (RankingFilterBar に active.state を渡す)
  //   ④クエリ は変わらず
  //
  // 食い違う状態の作り方 (それぞれが**区別できる観測値**を持つ):
  //   selectedState = {Fr, 400m} を作る → styles マスターを空にする
  //   → filterState は {Fr, 400m} のまま / active.state はリレー既定
  //     {free, 100m×4, 長水路, 男子}
  //
  // ⚠️ `styles` は再取得トリガーが無いので invalidate で縮ませる
  //    (React Query の正規の機構。実運用でも別画面からの invalidate や
  //     再マウントで同じ経路を通る)。
  // -------------------------------------------------------------------------
  describe("[V-M33] 4つの消費側すべてが active.state を読む", () => {
    function relayRpcRow(overrides: Record<string, unknown> = {}) {
      return {
        relay_record_id: "rr-kingfisher-m33",
        relay_kind: "free",
        leg_distance: 100,
        leg_count: 4,
        pool_type: 1,
        gender_category: "male",
        total_time: 214.55,
        competition_id: null,
        competition_title: null,
        competition_date: null,
        relay_created_at: "2026-05-04T09:15:00+09:00",
        legs: [],
        ...overrides,
      };
    }

    /**
     * `filterState !== active.state` の状態を作る。
     * 戻り値の `fake` で RPC 名/引数を、DOM で見出し・詳細ボタン・スイッチを観測する。
     */
    async function reachDivergedState() {
      let stylesCalls = 0;
      const fake = makeSupabase({
        // 1回目は完全なマスター、2回目以降は空
        stylesRows: () => {
          stylesCalls += 1;
          return stylesCalls === 1 ? STYLE_ROWS : [];
        },
        rankings: (args) => ("p_relay_kind" in args ? [relayRpcRow()] : [rpcRow()]),
      });
      mocks.supabase.current = fake.client;

      const { queryClient } = renderRankings();
      await waitFor(() => expect(fake.rpcCalls.length).toBeGreaterThanOrEqual(1));

      // ユーザーが Fr 400m を選ぶ (= selectedState が非 null になる)
      pick("distance", 400);
      await waitFor(() => expect(fake.rpcCalls.at(-1)?.args).toMatchObject({ p_style_id: 5 }));

      const before = fake.fromCalls.filter((table) => table === "styles").length;
      expect(before).toBe(1);

      // セッション中にマスターが空になる
      await queryClient.invalidateQueries({ queryKey: styleKeys.list() });
      // 🚨 空振り防止: 再取得が実際に起きたことを確認する。起きていなければ
      //    食い違う状態に到達しておらず、以降の assert は全部トートロジーになる
      await waitFor(() =>
        expect(
          fake.fromCalls.filter((table) => table === "styles").length,
          "invalidate 後に styles の再取得が起きていない (状態に到達していない)",
        ).toBeGreaterThan(before),
      );
      // 個人種目の選択肢が消えている = マスターが空になったことの実証
      await waitFor(() => expect(byTid("team-rankings-event-option-Fr")).toBeNull());

      return fake;
    }

    const RELAY_DEFAULT_HEADING = () =>
      headingOf(
        ranking.gender.male,
        ranking.relay.legDistanceOption.replace("{distance}", "100").replace("{legCount}", "4"),
        ranking.relay.kind.free,
        jaMessages.common.poolTypeLong,
      );

    it("🚨 消費側①見出し: リレー既定を表示する (消えた 400m 自由形を表示しない)", async () => {
      await reachDivergedState();

      // 期待値は本番の rankingConditionLabel では作らず、i18n の雛形にリテラルを埋めて作る
      const text = conditionHeading().textContent ?? "";
      expect(text).toBe(RELAY_DEFAULT_HEADING());
      // 🚨 `filterState` を読んでいたら「400m」と「自由形」が出る
      expect(text).not.toContain("400m");
      expect(text).not.toContain(jaMessages.practice.styles.Fr);
    });

    it("🚨 消費側②詳細ボタン: リレーなので期間だけ (filterState の個人3項目を出さない)", async () => {
      await reachDivergedState();

      // `filterState` ({Fr,400m} = 個人) を読むと「通算 · チームの大会 · 各自のベスト」になる
      expect(moreToggle().textContent).toBe(ranking.period.allTime);
      expect(moreToggle().getAttribute("accessibilitylabel")).toBe(
        `${ranking.filter.more}: ${ranking.period.allTime}`,
      );
    });

    it("🚨 消費側③スイッチ: リレーと 100m × 4 が選択済み (消えた種目・距離が選択済みに見えない)", async () => {
      await reachDivergedState();

      expect(selectedLabels("event")).toEqual([ranking.relay.kind.free]);
      expect(selectedLabels("distance")).toEqual([
        ranking.relay.legDistanceOption.replace("{distance}", "100").replace("{legCount}", "4"),
      ]);
      // 400m の選択肢は無い (リレーの距離は 50/100/200 × 4)
      expect(byTid("team-rankings-distance-option-400")).toBeNull();
      // リレーの性別は3択 (filterState を読むと個人の2択になる)
      expect(optionNodes("gender").map((node) => node.textContent)).toEqual([
        ranking.relay.genderCategory.male,
        ranking.relay.genderCategory.female,
        ranking.relay.genderCategory.mixed,
      ]);
    });

    it("🚨 消費側④クエリ: リレーの RPC だけを叩く (個人 RPC を叩かない)", async () => {
      const fake = await reachDivergedState();

      await waitFor(() => expect(fake.rpcCalls.at(-1)?.name).toBe("get_team_relay_rankings"));
      expect(fake.rpcCalls.at(-1)?.args).toMatchObject({
        p_relay_kind: "free",
        p_leg_distance: 100,
        p_pool_type: 1,
        p_gender_category: "male",
      });
    });

    it("マスターが復活すると `selectedState` が蘇る (派生値なので破壊していない)", async () => {
      // 上の4件が「常に既定へ戻す」実装でも緑になるので対で置く。
      // `selectedState` を破壊していないことの実証
      let stylesCalls = 0;
      const fake = makeSupabase({
        stylesRows: () => {
          stylesCalls += 1;
          return stylesCalls === 2 ? [] : STYLE_ROWS;
        },
        rankings: (args) => ("p_relay_kind" in args ? [relayRpcRow()] : [rpcRow()]),
      });
      mocks.supabase.current = fake.client;

      const { queryClient } = renderRankings();
      await waitFor(() => expect(fake.rpcCalls.length).toBeGreaterThanOrEqual(1));

      pick("distance", 400);
      await waitFor(() => expect(fake.rpcCalls.at(-1)?.args).toMatchObject({ p_style_id: 5 }));

      // 空になる → リレーへ倒れる
      await queryClient.invalidateQueries({ queryKey: styleKeys.list() });
      await waitFor(() => expect(fake.rpcCalls.at(-1)?.name).toBe("get_team_relay_rankings"));

      // 復活する → ユーザーの選択 (Fr 400m) が戻る
      await queryClient.invalidateQueries({ queryKey: styleKeys.list() });
      await waitFor(() => expect(fake.rpcCalls.at(-1)?.name).toBe("get_team_record_rankings"));
      expect(fake.rpcCalls.at(-1)?.args).toMatchObject({ p_style_id: 5 });
      // 旧: バッジ "1"。新: スイッチと見出しが Fr 400m を指す
      expect(selectedLabels("event")).toEqual(["自由形"]);
      expect(selectedLabels("distance")).toEqual(["400m"]);
      expect(conditionHeading().textContent).toBe(
        headingOf(ranking.gender.male, "400m", "自由形", jaMessages.common.poolTypeLong),
      );
    });

    it("派生フォールバック先が `defaultState` である (無条件のリレーではない)", () => {
      // 🚨 唯一残すソース走査。`buildDefaultRelayRankingFilters` へ「簡素化」されると
      //    groups 非空 (= 個人種目が使える) でも**説明なしでリレーへ飛ばされる**。
      //    この形は挙動でも [V-M32] 系で捕まるが、意図を明示するために
      //    実ファイル1本だけ固定する (合成文字列への assert はしない)。
      const source = readFileSync(path.resolve(__dirname, "../TeamRankings.tsx"), "utf8");
      expect(source).toContain("toRankingQueryTarget(styleGroups, defaultState)");
      expect(source).not.toContain("buildDefaultRelayRankingFilters");
    });
  });

  // -------------------------------------------------------------------------
  // [V-P2-67'] 詳細ボタンの今の値 (旧: 要約の集計は allRaces のときだけ)
  //
  // 旧 PM 裁定 (2026-09-09) は「1行要約に `集計` を出すのは allRaces のときだけ」だった
  // (要約が5項目になると溢れるため)。2026-11 に要約を廃止し、期間・対象・集計は
  // 「詳細」ボタンに**常に今の値として**出す形になった (ユーザー指定)。よって
  //   - 「既定 (personalBest) では『各自のベスト』を含まない」→ 反転 (常に出す)
  //   - 「numberOfLines={3}」のソース走査 → 要約ごと消えたので削除
  // 残る観点「allRaces が見えないと同一メンバーが複数行に出る意味に気付けない」
  // 「戻したら残留しない」「期間は既定でも出す」はそのまま見る。
  // -------------------------------------------------------------------------
  describe("[V-P2-67'] 詳細ボタンの今の値", () => {
    it("🚨 既定では『通算 · チームの大会 · 各自のベスト』を出す", async () => {
      const fake = makeSupabase({ rankings: [rpcRow()] });
      mocks.supabase.current = fake.client;

      renderRankings();
      await waitFor(() => expect(fake.rpcCalls.length).toBeGreaterThanOrEqual(1));

      expect(moreToggle().textContent).toBe(
        `${ranking.period.allTime} · ${ranking.scope.teamCompetitions} · ${ranking.aggregation.personalBest}`,
      );
    });

    it("🚨 allRaces に変えると『全レース』が詳細ボタンに現れる", async () => {
      const fake = makeSupabase({ rankings: [rpcRow()] });
      mocks.supabase.current = fake.client;

      renderRankings();
      await waitFor(() => expect(fake.rpcCalls.length).toBeGreaterThanOrEqual(1));

      pickInMore("aggregation", "allRaces");

      await waitFor(() =>
        expect(fake.rpcCalls.at(-1)?.args).toMatchObject({ p_aggregation: "allRaces" }),
      );
      expect(moreToggle().textContent).toContain(ranking.aggregation.allRaces);
      expect(moreToggle().textContent).not.toContain(ranking.aggregation.personalBest);
    });

    it("🚨 personalBest に戻すと『全レース』が消える (残留しない)", async () => {
      const fake = makeSupabase({ rankings: [rpcRow()] });
      mocks.supabase.current = fake.client;

      renderRankings();
      await waitFor(() => expect(fake.rpcCalls.length).toBeGreaterThanOrEqual(1));

      pickInMore("aggregation", "allRaces");
      await waitFor(() => expect(moreToggle().textContent).toContain(ranking.aggregation.allRaces));

      pickInMore("aggregation", "personalBest");

      await waitFor(() =>
        expect(fake.rpcCalls.at(-1)?.args).toMatchObject({ p_aggregation: "personalBest" }),
      );
      expect(moreToggle().textContent).not.toContain(ranking.aggregation.allRaces);
    });

    it("🚨 `期間` は既定 (通算) でも出す / 年度を選ぶとその年度に変わる", async () => {
      const fake = makeSupabase({ rankings: [rpcRow()] });
      mocks.supabase.current = fake.client;

      renderRankings();
      await waitFor(() => expect(fake.rpcCalls.length).toBeGreaterThanOrEqual(1));
      expect(moreToggle().textContent?.startsWith(ranking.period.allTime)).toBe(true);

      fireEvent.click(moreToggle());
      const latest = optionNodes("period").find((node) =>
        (node.getAttribute("testid") ?? "").includes("-option-fy:"),
      );
      if (!latest) throw new Error("年度の選択肢が無い");
      fireEvent.click(latest);
      fireEvent.click(getTid("team-rankings-more-filters-close"));

      await waitFor(() =>
        expect(moreToggle().textContent?.startsWith(latest.textContent ?? "__")).toBe(true),
      );
      expect(moreToggle().textContent).not.toContain(ranking.period.allTime);
    });

    it("結果の見出しには期間・対象・集計を混ぜない (詳細ボタンと役割を分ける)", async () => {
      const fake = makeSupabase({ rankings: [rpcRow()] });
      mocks.supabase.current = fake.client;

      renderRankings();
      await waitFor(() => expect(fake.rpcCalls.length).toBeGreaterThanOrEqual(1));
      pickInMore("aggregation", "allRaces");
      pickInMore("scope", "allCompetitions");
      await waitFor(() =>
        expect(fake.rpcCalls.at(-1)?.args).toMatchObject({ p_scope: "allCompetitions" }),
      );

      expect(conditionHeading().textContent).toBe(
        headingOf(ranking.gender.male, "50m", "自由形", jaMessages.common.poolTypeLong),
      );
    });
  });

  // -------------------------------------------------------------------------
  // [V-P2-41] 🚨 取得上限に達したことの明示 (mobile 個人)
  //
  // ⚠️ **`PAGE_SIZE` が web (50) と違い mobile は 20** で、`RankingList.tsx` が
  //    独自に持っている。「注記と『さらに表示』が同時に出る」は
  //    **`PAGE_SIZE` が違えば別の条件**なので、web で緑でも mobile は無保護。
  //
  // ⚠️ mobile の注記に testID は無いので**文言 (i18n キーの補間結果) で引く**。
  // -------------------------------------------------------------------------
  describe("[V-P2-41] 取得上限に達したことの明示", () => {
    const TRUNCATED = ranking.truncatedNote.replace("{limit}", "500");

    const manyRows = (n: number) =>
      Array.from({ length: n }, (_, index) =>
        rpcRow({
          record_id: `rec-bulk-${index}`,
          user_id: `usr-bulk-${index}`,
          display_name: `QA Bulk ${index}`,
          time: 25 + index / 100,
        }),
      );

    it("🚨 500 件 (上限) 返ると切り詰め注記が出る", async () => {
      const fake = makeSupabase({ rankings: manyRows(500) });
      mocks.supabase.current = fake.client;

      renderRankings();

      await waitFor(() => expect(screen.getByText(TRUNCATED)).toBeTruthy());
    });

    it("🚨 499 件では出ない (上限未満で誤発火しない)", async () => {
      const fake = makeSupabase({ rankings: manyRows(499) });
      mocks.supabase.current = fake.client;

      renderRankings();

      // 件数表示が出るまで待ってから否定形を見る
      await waitFor(() =>
        expect(screen.getByText(ranking.resultCount.replace("{count}", "499"))).toBeTruthy(),
      );
      expect(screen.queryByText(TRUNCATED)).toBeNull();
    });

    it("🚨 上限到達時は注記と「さらに表示」が同時に出る (PAGE_SIZE=20 でも同居)", async () => {
      // web は PAGE_SIZE 50 / mobile は 20。**別の条件なので別に見る**
      const fake = makeSupabase({ rankings: manyRows(500) });
      mocks.supabase.current = fake.client;

      renderRankings();

      await waitFor(() => expect(screen.getByText(TRUNCATED)).toBeTruthy());
      expect(screen.getByRole("button", { name: ranking.showMore })).toBeTruthy();
    });

    it("0 件では出ない (空状態と混ざらない)", async () => {
      const fake = makeSupabase({ rankings: [], recordCount: 5 });
      mocks.supabase.current = fake.client;

      renderRankings();

      await waitFor(() => expect(screen.getByText(ranking.empty.noMatchTitle)).toBeTruthy());
      expect(screen.queryByText(TRUNCATED)).toBeNull();
    });
  });

});
