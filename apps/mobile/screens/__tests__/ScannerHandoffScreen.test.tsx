/**
 * ScannerHandoffScreen — SwimHub Scanner の解析結果の取り込み先を選ぶ画面 (mobile)
 *
 * 仕様: docs/specs/scanner-handoff.md §1.6 / §2 A2・A3・A6 / §3、付録 A-2 (案 1)
 * 成功条件: 14 / 15 / 20 (開き直し) / 21 / 24 (開き直し) / 26 / 50 / 51
 *
 * 前提 (★ は QA が決めた名前・形。実装と食い違うときは QA に相談):
 *   ★ export const ScannerHandoffScreen: React.FC  (screens/ScannerHandoffScreen.tsx。route params は { handoffId })
 *   状態: supabase.rpc("get_scanner_handoff_status", { p_id })
 *   行:   supabase.from("scanner_handoffs") の select (RLS で ok の行だけ読める)
 *   個人の開き直し: practice_logs に id = handoffId の自分の行があれば consume(handoffId, その practice_id, handoffId) だけ
 *   チームの開き直し: AsyncStorage の scannerHandoffSaved:{userId}:{handoffId} があれば consume(handoffId, その値) だけ。
 *                     consume が成功したらマーカーを消す。状態が consumed / expired / not_found のときも消す (§7.2-9)
 *   consume: supabase.rpc("consume_scanner_handoff", { p_id, p_practice_id, p_practice_log_id? })
 *   管理者のチーム: getMyTeams() のうち role === "admin" かつ承認済み・現役 (team_memberships を読む)
 *   自分の名前: プロフィール (users.name)。pickOwnSwimmer で初期選択した選手の no を scannerSwimmerNo で渡す
 *   遷移:
 *     チーム・既存練習 → navigate("TeamPracticeLogBulkForm", { practiceId, teamId, scannerHandoffId })
 *     チーム・新規     → navigate("PracticeTabForm", { teamId, date, origin: "teamAdmin", scannerHandoffId })
 *     個人・既存練習   → navigate("PracticeTabForm", { practiceId, date, initialTab: "log", scannerHandoffId, scannerSwimmerNo })
 *     個人・新規       → navigate("PracticeTabForm", { date, initialTab: "practice", scannerHandoffId, scannerSwimmerNo })
 *     date の初期値は created_at の JST 日付
 *   画面の操作 (付録 A-2 案 1 の文言): 「チームに取り込む」「自分の練習に取り込む」のカード → (チーム名) →
 *   その日の練習 (タイトルで表示) を押す / 「新しく作る」を押す
 *   文言は §3 の要旨の一部で照合する (ja.json の実際のキーは問わない)
 *
 * Supabase は scannerHandoffSupabaseFake (テーブル単位で返す行を決める) で、フックはモックしない。
 */

import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CommonActions, StackActions, StackRouter, type NavigationAction } from "@react-navigation/routers";
import { buildAuthContext, type AuthContextOverrides } from "@/__tests__/helpers/authContext";
import {
  createScannerHandoffSupabaseFake,
  scannerHandoffRow,
  type RpcResult,
} from "./scannerHandoffSupabaseFake";

const H = "8f5b8c2e-1a2b-4c3d-9e8f-0123456789ab";
const MARKER_KEY = `scannerHandoffSaved:user-1:${H}`;

const nav = vi.hoisted(() => ({
  params: { handoffId: "8f5b8c2e-1a2b-4c3d-9e8f-0123456789ab" } as Record<string, unknown>,
  navigate: vi.fn(),
  replace: vi.fn(),
  goBack: vi.fn(),
  reset: vi.fn(),
  dispatch: vi.fn(),
  popToTop: vi.fn(),
  popTo: vi.fn(),
  pop: vi.fn(),
  setOptions: vi.fn(),
  focusListeners: new Set<() => void>(),
}));

vi.mock("@/contexts/AuthProvider");

vi.mock("@react-navigation/native", async () => {
  const ReactMod = await import("react");
  return {
    useRoute: () => ({ params: nav.params }),
    useNavigation: () => ({
      navigate: nav.navigate,
      replace: nav.replace,
      goBack: nav.goBack,
      reset: nav.reset,
      dispatch: nav.dispatch,
      popToTop: nav.popToTop,
      popTo: nav.popTo,
      pop: nav.pop,
      setOptions: nav.setOptions,
      addListener: (event: string, cb: () => void) => {
        if (event === "focus") nav.focusListeners.add(cb);
        return () => nav.focusListeners.delete(cb);
      },
      isFocused: () => true,
    }),
    // マウント時に 1 回 + focusListeners から呼び直せる
    useFocusEffect: (cb: () => void | (() => void)) => {
      const ref = ReactMod.useRef(cb);
      ref.current = cb;
      ReactMod.useEffect(() => {
        const run = () => {
          ref.current();
        };
        nav.focusListeners.add(run);
        const cleanup = ref.current();
        return () => {
          nav.focusListeners.delete(run);
          if (typeof cleanup === "function") cleanup();
        };
      }, []);
    },
    useIsFocused: () => true,
  };
});

import { useAuth } from "@/contexts/AuthProvider";
import { ScannerHandoffScreen } from "../ScannerHandoffScreen";

type Fake = ReturnType<typeof createScannerHandoffSupabaseFake>;

const ADMIN_TEAM = {
  id: "m-1",
  team_id: "team-1",
  user_id: "user-1",
  role: "admin",
  status: "approved",
  is_active: true,
  joined_at: "2026-01-01",
  teams: { id: "team-1", name: "QA高校水泳部" },
  users: { id: "user-1", name: "山田太郎" },
};

function setup(opts: {
  status?: string | (() => string);
  row?: Record<string, unknown> | null;
  teams?: unknown[];
  practices?: unknown[];
  practiceLogs?: unknown[];
  consume?: RpcResult | ((args: Record<string, unknown>) => RpcResult);
  auth?: AuthContextOverrides;
} = {}): Fake {
  const status = opts.status ?? "ok";
  const fake = createScannerHandoffSupabaseFake({
    tables: {
      scanner_handoffs: opts.row === null ? [] : [opts.row ?? scannerHandoffRow()],
      team_memberships: opts.teams ?? [ADMIN_TEAM],
      practices: opts.practices ?? [],
      practice_logs: opts.practiceLogs ?? [],
      users: [{ id: "user-1", name: "山田太郎" }],
    },
    rpc: {
      get_scanner_handoff_status: () => ({ data: typeof status === "function" ? status() : status, error: null }),
      consume_scanner_handoff: opts.consume ?? { data: "ok", error: null },
    },
  });
  vi.mocked(useAuth).mockReturnValue(
    buildAuthContext({ supabase: fake.supabase, user: { id: "user-1", email: "taro@example.com" }, ...opts.auth }),
  );
  return fake;
}

function renderScreen() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <ScannerHandoffScreen />
    </QueryClientProvider>,
  );
}

const pageText = () => document.body.textContent ?? "";

/** 文言 (正規表現) を含む一番内側のクリックできる要素を押す */
async function press(pattern: RegExp) {
  const el = await screen.findByText(pattern);
  fireEvent.click(el);
}

/** チームを選ぶ段があれば、そのチーム名を押す */
async function chooseTeamIfAsked(name: string) {
  await waitFor(() => expect(pageText()).toMatch(new RegExp(`${name}|新しく作る`)));
  const team = screen.queryByText(name);
  if (team) fireEvent.click(team);
}

/**
 * この画面が出した遷移を、実物の StackRouter (@react-navigation/routers) で
 * [MainTabs, ScannerHandoff] のスタックに順に当て、最後のスタックを返す。
 * navigate("MainTabs") は React Navigation 7 では底の MainTabs に戻らず新しく積むので、
 * 「呼んだか」ではなく「スタックがどうなるか」で見る (§7.2 F1)
 */
function stackAfterNavigation(): Array<{ name: string; params?: object }> {
  const router = StackRouter({});
  const options = {
    routeNames: ["MainTabs", "ScannerHandoff", "PracticeTabForm", "TeamPracticeLogBulkForm"],
    routeParamList: {},
    routeGetIdList: {},
  };
  let state = router.getInitialState(options);
  type RouterAction = Parameters<typeof router.getStateForAction>[1];
  const apply = (action: NavigationAction) => {
    // dispatch で受けた任意の action も渡すので、router の action 型に広げて渡す
    state = (router.getStateForAction(state, action as RouterAction, options) as typeof state | null) ?? state;
  };
  apply(CommonActions.navigate("ScannerHandoff", { handoffId: H }));
  type Call = { order: number; action: NavigationAction };
  const calls: Call[] = [];
  const collect = (mock: ReturnType<typeof vi.fn>, toAction: (args: unknown[]) => NavigationAction) =>
    mock.mock.calls.forEach((args, i) => calls.push({ order: mock.mock.invocationCallOrder[i]!, action: toAction(args) }));
  collect(nav.navigate, (a) => CommonActions.navigate(a[0] as string, a[1] as object));
  collect(nav.popTo, (a) => StackActions.popTo(a[0] as string, a[1] as object));
  collect(nav.popToTop, () => StackActions.popToTop());
  collect(nav.pop, (a) => StackActions.pop(a[0] as number | undefined));
  collect(nav.goBack, () => CommonActions.goBack());
  collect(nav.replace, (a) => StackActions.replace(a[0] as string, a[1] as object));
  collect(nav.reset, (a) => CommonActions.reset(a[0] as Parameters<typeof CommonActions.reset>[0]));
  collect(nav.dispatch, (a) => a[0] as NavigationAction);
  calls.sort((x, y) => x.order - y.order).forEach((c) => apply(c.action));
  return state.routes.map((r) => ({ name: r.name, params: r.params as object | undefined }));
}

/** navigate の呼び出しのうち、画面名が name のものの params */
function navigatedParams(name: string): Record<string, unknown> | undefined {
  const call = nav.navigate.mock.calls.find((c) => c[0] === name);
  return call?.[1] as Record<string, unknown> | undefined;
}

beforeEach(() => {
  nav.params = { handoffId: H };
  nav.focusListeners.clear();
  vi.mocked(AsyncStorage.getItem).mockImplementation(() => Promise.resolve(null));
  vi.mocked(AsyncStorage.removeItem).mockImplementation(() => Promise.resolve());
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

// =============================================================================
// 状態が ok 以外 (成功条件 14 / 26)
// =============================================================================
describe("状態が ok 以外は §3 の文言を出し、行を読まずフォームを開かない", () => {
  it.each([
    ["not_found", /見つかりません/],
    ["expired", /期限/],
    ["consumed", /すでに練習ログに保存されています/],
    ["other_account", /別のアカウント/],
  ])("%s", async (status, message) => {
    const fake = setup({ status });
    renderScreen();

    await waitFor(() => expect(pageText()).toMatch(message));
    expect(fake.rpcCalls("get_scanner_handoff_status")).toEqual([{ p_id: H }]);
    expect(fake.readTables()).not.toContain("scanner_handoffs");
    expect(fake.rpcCalls("consume_scanner_handoff")).toEqual([]);
    expect(nav.navigate).not.toHaveBeenCalledWith("TeamPracticeLogBulkForm", expect.anything());
    expect(nav.navigate).not.toHaveBeenCalledWith("PracticeTabForm", expect.anything());
    expect(pageText()).not.toMatch(/チームに取り込む|自分の練習に取り込む/);
  });

  it("other_account では今ログイン中のアカウント (メール) を出す", async () => {
    setup({ status: "other_account" });
    renderScreen();
    await waitFor(() => expect(pageText()).toContain("taro@example.com"));
  });

  it("状態の取得に失敗したら取り込みの選択肢を出さない", async () => {
    const fake = setup();
    fake.state.rpcHandlers.get_scanner_handoff_status = { data: null, error: { message: "network" } };
    renderScreen();
    await waitFor(() => expect(fake.rpcCalls("get_scanner_handoff_status")).toHaveLength(1));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(pageText()).not.toMatch(/チームに取り込む|自分の練習に取り込む/);
    expect(nav.navigate).not.toHaveBeenCalled();
  });
});

describe("使えなくなった受け渡しのチームマーカーを消す (§7.2-9)", () => {
  it.each(["consumed", "expired", "not_found"])("%s → scannerHandoffSaved:{userId}:{handoffId} を消す", async (status) => {
    vi.mocked(AsyncStorage.getItem).mockImplementation((key: string) =>
      Promise.resolve(key === MARKER_KEY ? "p-team" : null),
    );
    const fake = setup({ status });
    renderScreen();

    await waitFor(() => expect(AsyncStorage.removeItem).toHaveBeenCalledWith(MARKER_KEY));
    // マーカーがあっても consume はしない (状態が ok ではない)
    expect(fake.rpcCalls("consume_scanner_handoff")).toEqual([]);
  });

  it("ok のときは (マーカーで consume する場合を除き) 消さない", async () => {
    setup({ status: "ok" });
    renderScreen();
    await waitFor(() => expect(pageText()).toMatch(/自分の練習に取り込む/));
    expect(AsyncStorage.removeItem).not.toHaveBeenCalledWith(MARKER_KEY);
  });
});

describe("保護者アカウント", () => {
  it("開かずに案内を出す (行を読まない・遷移しない)", async () => {
    const fake = setup({ auth: { isGuardian: true } });
    renderScreen();
    await waitFor(() => expect(pageText()).toMatch(/保護者/));
    expect(fake.readTables()).not.toContain("scanner_handoffs");
    expect(nav.navigate).not.toHaveBeenCalledWith("PracticeTabForm", expect.anything());
    expect(nav.navigate).not.toHaveBeenCalledWith("TeamPracticeLogBulkForm", expect.anything());
  });
});

// =============================================================================
// 形の検証 (成功条件 50)
// =============================================================================
describe("解析結果の形が不正なら開かない", () => {
  it.each([
    ["distance 4001", { menu: { distance: 4001, repCount: 6, setCount: 3, circle: 90, description: "" } }],
    ["style XX", { swimmers: [{ no: 1, name: "山田", style: "XX", times: [] }] }],
    ["times が rep×set を超える", { swimmers: [{ no: 1, name: "山田", style: "Fr", times: Array(19).fill(30) }] }],
  ])("%s → 「形式が不正」を出し、取り込み先を出さない", async (_label, over) => {
    setup({ row: scannerHandoffRow(over) });
    renderScreen();
    await waitFor(() => expect(pageText()).toMatch(/形式が不正/));
    expect(pageText()).not.toMatch(/チームに取り込む|自分の練習に取り込む/);
    expect(nav.navigate).not.toHaveBeenCalled();
  });
});

// =============================================================================
// 取り込み先の選択肢 (成功条件 15)
// =============================================================================
describe("取り込み先の選択肢", () => {
  it("管理者のチームがあるときは「チームに取り込む」と「自分の練習に取り込む」を出す", async () => {
    setup();
    renderScreen();
    await waitFor(() => expect(pageText()).toMatch(/チームに取り込む/));
    expect(pageText()).toMatch(/自分の練習に取り込む/);
  });

  it.each([
    ["一般メンバーのチームだけ", [{ ...ADMIN_TEAM, role: "user" }]],
    ["承認待ちの管理者だけ (status pending、is_active は true)", [{ ...ADMIN_TEAM, status: "pending" }]],
    ["現役でない管理者だけ (承認済み、is_active false)", [{ ...ADMIN_TEAM, is_active: false }]],
    ["保護者のチームだけ", [{ ...ADMIN_TEAM, role: "guardian" }]],
    ["チームなし", []],
  ])("%s → 「チームに取り込む」を出さず案内を出す。自分の練習は出す", async (_label, teams) => {
    setup({ teams });
    renderScreen();
    await waitFor(() => expect(pageText()).toMatch(/自分の練習に取り込む/));
    expect(pageText()).not.toMatch(/チームに取り込む/);
    expect(pageText()).toMatch(/管理者になっているチーム/);
  });

  it("要約に選手数を出す", async () => {
    setup();
    renderScreen();
    await waitFor(() => expect(pageText()).toMatch(/自分の練習に取り込む/));
    expect(pageText()).toMatch(/3\s*人/);
  });
});

// =============================================================================
// 遷移 (A3 / A6、成功条件 21 / 51)
// =============================================================================
describe("取り込み先を選んだあとの遷移", () => {
  it("チーム・その日の既存練習 → TeamPracticeLogBulkForm に scannerHandoffId を渡す", async () => {
    setup({ practices: [{ id: "p-1", team_id: "team-1", user_id: "user-1", date: "2026-12-06", title: "朝練", place: "市民プール" }] });
    renderScreen();
    await press(/チームに取り込む/);
    await chooseTeamIfAsked("QA高校水泳部");
    await press(/朝練/);

    await waitFor(() =>
      expect(navigatedParams("TeamPracticeLogBulkForm")).toEqual({ practiceId: "p-1", teamId: "team-1", scannerHandoffId: H }),
    );
  });

  it("チーム・新しく作る → PracticeTabForm (origin: teamAdmin、日付は created_at の JST 日付)", async () => {
    setup();
    renderScreen();
    await press(/チームに取り込む/);
    await chooseTeamIfAsked("QA高校水泳部");
    await press(/新しく作る/);

    await waitFor(() =>
      expect(navigatedParams("PracticeTabForm")).toEqual(
        expect.objectContaining({ teamId: "team-1", date: "2026-12-06", origin: "teamAdmin", scannerHandoffId: H }),
      ),
    );
  });

  it("自分の練習・新しく作る → PracticeTabForm (練習タブから。自分に近い名前の選手を初期選択)", async () => {
    setup();
    renderScreen();
    await press(/自分の練習に取り込む/);
    await press(/新しく作る/);

    await waitFor(() => expect(navigatedParams("PracticeTabForm")).toBeDefined());
    const params = navigatedParams("PracticeTabForm")!;
    expect(params).toEqual(
      expect.objectContaining({ date: "2026-12-06", initialTab: "practice", scannerHandoffId: H, scannerSwimmerNo: 2 }),
    );
    // 個人の取り込みはチームの練習を作らない
    expect(params.teamId).toBeUndefined();
    expect(params.origin).toBeUndefined();
  });

  it("自分の練習・その日の既存練習 → PracticeTabForm (練習ログタブから)", async () => {
    setup({ practices: [{ id: "p-own", team_id: null, user_id: "user-1", date: "2026-12-06", title: "自主練", place: null }] });
    renderScreen();
    await press(/自分の練習に取り込む/);
    await press(/自主練/);

    await waitFor(() =>
      expect(navigatedParams("PracticeTabForm")).toEqual(
        expect.objectContaining({ practiceId: "p-own", initialTab: "log", scannerHandoffId: H, scannerSwimmerNo: 2 }),
      ),
    );
  });

  it("フォームから戻ってきて状態が consumed なら「取り込みました」を出し、底の MainTabs (練習タブ) に戻る (新しく積まない。§7.2 F1)", async () => {
    let status = "ok";
    setup({ status: () => status });
    renderScreen();
    await waitFor(() => expect(pageText()).toMatch(/自分の練習に取り込む/));

    status = "consumed";
    await act(async () => {
      nav.focusListeners.forEach((cb) => cb());
    });

    await waitFor(() => expect(pageText()).toMatch(/取り込みました/));
    // 「取り込みました」を見せてから移る。移った後のスタックが [MainTabs] だけ (取り込み画面は残らない)
    await waitFor(() => expect(stackAfterNavigation().map((r) => r.name)).toEqual(["MainTabs"]), { timeout: 3000 });
    // 2026-12-18 (Sprint Contract v1: 5タブ化) で記録タブは練習・大会タブに分かれた。取り込んだのは練習なので練習タブ
    expect(stackAfterNavigation()[0]!.params).toEqual({ screen: "Practices" });
    expect(navigatedParams("PracticeTabForm")).toBeUndefined();
  });
});

// =============================================================================
// 日付を前後に動かす (§7.2 F3。書き方を直しても結果が変わらないことの確認)
// =============================================================================
describe("日付の前後", () => {
  /** Feather のモックは data-testid="icon-<name>" を出す。その親のボタンを押す */
  function pressIcon(name: string) {
    const icon = document.querySelector(`[data-testid="icon-${name}"]`);
    if (!icon) throw new Error(`icon-${name} が見つからない`);
    fireEvent.click((icon.closest("button") ?? icon) as HTMLElement);
  }

  it.each(["Asia/Tokyo", "America/Los_Angeles", "UTC"])(
    "年をまたいで前後に動かせ、進んだ先に動かした日付を渡す (端末のタイムゾーン %s)",
    async (tz) => {
      vi.stubEnv("TZ", tz);
      try {
        // created_at は UTC 2026-12-31 15:30 = JST 2027-01-01 00:30
        setup({ row: scannerHandoffRow({ created_at: "2026-12-31T15:30:00+00:00" }) });
        renderScreen();
        await waitFor(() => expect(pageText()).toContain("2027-01-01"));

        pressIcon("chevron-left");
        await waitFor(() => expect(pageText()).toContain("2026-12-31"));
        pressIcon("chevron-right");
        pressIcon("chevron-right");
        await waitFor(() => expect(pageText()).toContain("2027-01-02"));

        await press(/自分の練習に取り込む/);
        await press(/新しく作る/);
        await waitFor(() =>
          expect(navigatedParams("PracticeTabForm")).toEqual(expect.objectContaining({ date: "2027-01-02" })),
        );
      } finally {
        vi.unstubAllEnvs();
      }
    },
  );

  it("月末・うるう年の前後 (2028-02-29 → 03-01、03-01 → 02-29。端末は Asia/Tokyo)", async () => {
    vi.stubEnv("TZ", "Asia/Tokyo");
    try {
      // created_at は UTC 2028-02-28 15:30 = JST 2028-02-29 00:30
      setup({ row: scannerHandoffRow({ created_at: "2028-02-28T15:30:00+00:00" }) });
      renderScreen();
      await waitFor(() => expect(pageText()).toContain("2028-02-29"));
      pressIcon("chevron-right");
      await waitFor(() => expect(pageText()).toContain("2028-03-01"));
      pressIcon("chevron-left");
      await waitFor(() => expect(pageText()).toContain("2028-02-29"));
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

// =============================================================================
// 保存済みのリンクを開き直したとき (§1.6、成功条件 20 / 24)
// =============================================================================
describe("保存済みで consume だけ失敗していたリンクを開き直す", () => {
  it("個人: practice_logs に id = handoffId の自分の行があれば、フォームを開かず consume だけ行う", async () => {
    const fake = setup({ practiceLogs: [{ id: H, practice_id: "p-own", user_id: "user-1" }] });
    renderScreen();

    await waitFor(() =>
      expect(fake.rpcCalls("consume_scanner_handoff")).toEqual([
        { p_id: H, p_practice_id: "p-own", p_practice_log_id: H },
      ]),
    );
    await waitFor(() => expect(pageText()).toMatch(/すでに保存されています/));
    expect(nav.navigate).not.toHaveBeenCalledWith("PracticeTabForm", expect.anything());
    expect(pageText()).not.toMatch(/チームに取り込む|自分の練習に取り込む/);
  });

  it("チーム: 端末マーカーがあれば、フォームを開かず consume(handoffId, マーカーの練習) だけ行い、成功したらマーカーを消す", async () => {
    vi.mocked(AsyncStorage.getItem).mockImplementation((key: string) =>
      Promise.resolve(key === MARKER_KEY ? "p-team" : null),
    );
    const fake = setup();
    renderScreen();

    await waitFor(() => expect(fake.rpcCalls("consume_scanner_handoff")).toHaveLength(1));
    const args = fake.rpcCalls("consume_scanner_handoff")[0]!;
    expect(args.p_id).toBe(H);
    expect(args.p_practice_id).toBe("p-team");
    expect(args.p_practice_log_id ?? null).toBeNull();
    await waitFor(() => expect(pageText()).toMatch(/すでに保存されています/));
    await waitFor(() => expect(AsyncStorage.removeItem).toHaveBeenCalledWith(MARKER_KEY));
    expect(nav.navigate).not.toHaveBeenCalledWith("TeamPracticeLogBulkForm", expect.anything());
  });

  it("チーム: マーカーは別のユーザーのものを使わない (キーに userId を含む)", async () => {
    vi.mocked(AsyncStorage.getItem).mockImplementation((key: string) =>
      Promise.resolve(key === `scannerHandoffSaved:someone-else:${H}` ? "p-team" : null),
    );
    const fake = setup();
    renderScreen();
    await waitFor(() => expect(pageText()).toMatch(/自分の練習に取り込む/));
    expect(fake.rpcCalls("consume_scanner_handoff")).toEqual([]);
  });

  it("状態が ok でもログもマーカーも無ければ、通常どおり取り込み先を出す (consume しない)", async () => {
    const fake = setup();
    renderScreen();
    await waitFor(() => expect(pageText()).toMatch(/自分の練習に取り込む/));
    expect(fake.rpcCalls("consume_scanner_handoff")).toEqual([]);
  });
});
