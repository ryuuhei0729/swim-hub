// =============================================================================
// tabNavigatorHarness.tsx
// 本物の TabNavigator (ボトムタブ + 共通ヘッダー TabScreenHeader) を描くナビゲーション統合テストの共通モック。
// QA (Evaluator) が所有するテスト支援コード。
// =============================================================================
//
// 5タブの画面はスタブにし、共通ヘッダーの ToDo バッジ・お知らせの赤い点・チームタブのバッジが読むデータは
// 既存の shared のフックをモックして navHarness から返す (フックの実体はモックしないで、組み合わせ方は本物を通す)。
// このファイルを import するだけで、下記モジュールが vi.mock される。値は navHarness のプロパティを書き換える
// (各テストの beforeEach で resetNavHarness() を呼ぶ)。
//
//   @/screens/DashboardScreen / PracticesScreen / CompetitionsScreen / TeamsScreen / GoalsScreen
//       識別できるスタブ (data-testid="screen-<タブ>")。
//       TeamsScreen は route.params を data-team-id / data-initial-tab / data-as-member に出す。
//       CompetitionsScreen は openRecordRequest.recordId を data-open-record に出し、
//       data-testid="competitions-open-record-handled" のボタンで onOpenRecordRequestHandled を呼ぶ
//   @/screens/MyPageScreen      アカウント (MainStack の Account)。data-testid="screen-account"
//   @/contexts/AuthProvider     user.id = navHarness.userId (同じ userId の間は同じ参照を返す)
//   @apps/shared/hooks/queries/teams           useTeamsQuery / usePendingMembersCountsByTeamQuery
//   @apps/shared/hooks/queries/notifications   useUnansweredAttendancesQuery / useUnsubmittedEntriesQuery
//   @apps/shared/hooks/queries/dashboard       useUnrecordedCompetitionsQuery
//   @apps/shared/hooks/queries/announcements   useTeamsAnnouncementsQuery
//   @apps/shared/hooks/queries/recordFeedbacks useUnreadRecordFeedbacksQuery / useReceivedRecordFeedbacksQuery
//       (上の shared のモジュールは importOriginal で残りの export を実物のまま残す)。
//       渡された teams / teamIds は navHarness.calls に記録する (承認済み・有効なチームだけを渡しているかの検証用)
//   @react-native-async-storage/async-storage  navHarness.storage (Map) を読み書きする
//   @/hooks/usePullToRefresh    何もしない
//   react-i18next               ja.json の値を返し、{var} を埋める (キーが無ければキーをそのまま返す)
//   @expo/vector-icons          data-testid="icon-<name>" の span
//
// 🚨 テストファイル側で上記モジュールを vi.mock し直してはいけない (ハーネスの import 時に上書きされ、黙って無効になる)。
//    挙動を変えたいときは navHarness にプロパティを足す。
// このファイルは `import { TabNavigator } from "@/navigation/TabNavigator"` より前に import する。

import React from "react";
import { act } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { RouteProp } from "@react-navigation/native";
import type { NavigationContainerRefWithCurrent } from "@react-navigation/native";
import { vi } from "vitest";

type QueryState<T> = {
  data: T;
  isLoading: boolean;
  isPending: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => Promise<unknown>;
};

const navHarness = vi.hoisted(() => ({
  userId: "u1",
  teams: [] as unknown[],
  unanswered: [] as unknown[],
  unsubmitted: [] as unknown[],
  unrecorded: [] as unknown[],
  /** teamId → そのチームの公開中のお知らせ */
  announcements: {} as Record<string, unknown[]>,
  unreadFeedbacks: [] as unknown[],
  receivedFeedbacks: [] as unknown[],
  /** 自分が管理者の承認済みチームの先頭に付く承認待ちメンバー数 */
  pendingCount: 0,
  storage: new Map<string, string>(),
  calls: {
    pendingTeamIds: [] as Array<readonly string[]>,
    unansweredTeams: [] as Array<Array<{ team_id: string }>>,
    unsubmittedTeams: [] as Array<Array<{ team_id: string }>>,
    announcementTeamIds: [] as Array<readonly string[]>,
  },
}));

export { navHarness };

/** 各テストの beforeEach で呼ぶ */
export function resetNavHarness() {
  navHarness.userId = "u1";
  navHarness.teams = [];
  navHarness.unanswered = [];
  navHarness.unsubmitted = [];
  navHarness.unrecorded = [];
  navHarness.announcements = {};
  navHarness.unreadFeedbacks = [];
  navHarness.receivedFeedbacks = [];
  navHarness.pendingCount = 0;
  navHarness.storage.clear();
  navHarness.calls.pendingTeamIds = [];
  navHarness.calls.unansweredTeams = [];
  navHarness.calls.unsubmittedTeams = [];
  navHarness.calls.announcementTeamIds = [];
}

function loaded<T>(data: T): QueryState<T> {
  return { data, isLoading: false, isPending: false, isError: false, error: null, refetch: async () => undefined };
}

// ---------------------------------------------------------------------------
// タブの画面
// ---------------------------------------------------------------------------
vi.mock("@/screens/DashboardScreen", () => ({ DashboardScreen: () => <span data-testid="screen-dashboard" /> }));
vi.mock("@/screens/PracticesScreen", () => ({ PracticesScreen: () => <span data-testid="screen-practices" /> }));
vi.mock("@/screens/CompetitionsScreen", () => ({
  CompetitionsScreen: (props: {
    openRecordRequest?: { recordId?: string };
    onOpenRecordRequestHandled?: () => void;
  }) => (
    <span data-testid="screen-competitions" data-open-record={props.openRecordRequest?.recordId ?? ""}>
      <button
        type="button"
        data-testid="competitions-open-record-handled"
        onClick={() => props.onOpenRecordRequestHandled?.()}
      >
        handled
      </button>
    </span>
  ),
}));
vi.mock("@/screens/TeamsScreen", () => ({
  TeamsScreen: ({ route }: { route: RouteProp<Record<string, { teamId?: string; initialTab?: string; asMember?: boolean } | undefined>, string> }) => (
    <span
      data-testid="screen-teams"
      data-team-id={route.params?.teamId ?? ""}
      data-initial-tab={route.params?.initialTab ?? ""}
      data-as-member={route.params?.asMember ? "true" : ""}
    />
  ),
}));
vi.mock("@/screens/GoalsScreen", () => ({ GoalsScreen: () => <span data-testid="screen-goals" /> }));
vi.mock("@/screens/MyPageScreen", () => ({ MyPageScreen: () => <span data-testid="screen-account" /> }));

// ---------------------------------------------------------------------------
// 認証・データ
// ---------------------------------------------------------------------------
vi.mock("@/contexts/AuthProvider", () => {
  const supabase = {};
  const users = new Map<string, { id: string }>();
  return {
    useAuth: () => {
      const id = navHarness.userId;
      if (!users.has(id)) users.set(id, { id });
      return { supabase, user: users.get(id), isGuardian: false };
    },
    AuthProvider: ({ children }: { children: React.ReactNode }) => children,
  };
});

vi.mock("@apps/shared/hooks/queries/teams", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useTeamsQuery: () => ({
    teams: navHarness.teams,
    hasTeamsData: true,
    currentTeam: null,
    members: [],
    announcements: [],
    isLoading: false,
    isError: false,
    error: undefined,
    refetch: async () => undefined,
  }),
  usePendingMembersCountsByTeamQuery: (_supabase: unknown, teamIds: readonly string[]) => {
    navHarness.calls.pendingTeamIds.push(teamIds);
    return navHarness.pendingCount > 0 && teamIds[0] ? { [teamIds[0]]: navHarness.pendingCount } : {};
  },
}));

vi.mock("@apps/shared/hooks/queries/notifications", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useUnansweredAttendancesQuery: (_s: unknown, _u: unknown, teams: Array<{ team_id: string }>) => {
    navHarness.calls.unansweredTeams.push(teams);
    return loaded(navHarness.unanswered);
  },
  useUnsubmittedEntriesQuery: (_s: unknown, _u: unknown, teams: Array<{ team_id: string }>) => {
    navHarness.calls.unsubmittedTeams.push(teams);
    return loaded(navHarness.unsubmitted);
  },
}));

vi.mock("@apps/shared/hooks/queries/dashboard", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useUnrecordedCompetitionsQuery: () => loaded(navHarness.unrecorded),
}));

vi.mock("@apps/shared/hooks/queries/announcements", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useTeamsAnnouncementsQuery: (_s: unknown, teamIds: readonly string[]) => {
    navHarness.calls.announcementTeamIds.push(teamIds);
    return teamIds.map((teamId) => ({
      teamId,
      announcements: navHarness.announcements[teamId] ?? [],
      isLoading: false,
      isError: false,
    }));
  },
}));

vi.mock("@apps/shared/hooks/queries/recordFeedbacks", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useUnreadRecordFeedbacksQuery: () => loaded(navHarness.unreadFeedbacks),
  useReceivedRecordFeedbacksQuery: () => loaded(navHarness.receivedFeedbacks),
}));

vi.mock("@react-native-async-storage/async-storage", () => {
  const storage = {
    getItem: async (key: string) => navHarness.storage.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      navHarness.storage.set(key, value);
    },
    removeItem: async (key: string) => {
      navHarness.storage.delete(key);
    },
    clear: async () => navHarness.storage.clear(),
    multiGet: async (keys: string[]) => keys.map((k) => [k, navHarness.storage.get(k) ?? null]),
  };
  return { default: storage, ...storage };
});

vi.mock("@/hooks/usePullToRefresh", () => ({
  usePullToRefresh: () => ({ refreshing: false, handleRefresh: async () => undefined }),
}));

// react-native-reanimated は react-native-web の下でも読み込めない (lib/module/initializers の解決で落ちる)。
// components/ui の共通部品 (PressableScale / Skeleton / ListItemEnter) が使うので、vitest.setup.ts と同じ方針
// (アニメーションは終端の値を即時に返し、構造だけを残す) の最小スタブにする
vi.mock("react-native-reanimated", async () => {
  const RN = await import("react-native");
  type AnyProps = Record<string, unknown> & { children?: React.ReactNode };
  const strip = ({ entering: _e, exiting: _x, layout: _l, ...props }: AnyProps) => props;
  const createAnimatedComponent = (Component: React.ComponentType<AnyProps>) => (props: AnyProps) =>
    React.createElement(Component, strip(props));
  const chainable = (): Record<string, unknown> => {
    const builder: Record<string, unknown> = {};
    for (const m of ["delay", "duration", "springify", "damping", "stiffness", "mass", "easing", "withInitialValues", "withCallback", "reduceMotion", "build"]) {
      builder[m] = () => builder;
    }
    return builder;
  };
  const identity = <T,>(v: T) => v;
  const easing = (t: number) => t;
  const Animated = {
    View: createAnimatedComponent(RN.View as unknown as React.ComponentType<AnyProps>),
    Text: createAnimatedComponent(RN.Text as unknown as React.ComponentType<AnyProps>),
    ScrollView: createAnimatedComponent(RN.ScrollView as unknown as React.ComponentType<AnyProps>),
    FlatList: createAnimatedComponent(RN.FlatList as unknown as React.ComponentType<AnyProps>),
    createAnimatedComponent,
  };
  return {
    default: Animated,
    ...Animated,
    useSharedValue: (initial: unknown) => {
      const ref = React.useRef<{ value: unknown; get: () => unknown; set: (n: unknown) => void } | null>(null);
      if (ref.current === null) {
        const shared = {
          value: initial,
          get: () => shared.value,
          set: (n: unknown) => {
            shared.value = typeof n === "function" ? (n as (v: unknown) => unknown)(shared.value) : n;
          },
        };
        ref.current = shared;
      }
      return ref.current;
    },
    useAnimatedStyle: (fn: () => unknown) => fn(),
    useAnimatedScrollHandler: () => () => {},
    useDerivedValue: (fn: () => unknown) => ({ value: fn() }),
    useAnimatedReaction: () => {},
    useReducedMotion: () => false,
    withTiming: identity,
    withSpring: identity,
    withRepeat: identity,
    withDelay: (_ms: number, v: unknown) => v,
    withSequence: (...v: unknown[]) => v[v.length - 1],
    cancelAnimation: () => {},
    runOnJS: (fn: (...a: unknown[]) => unknown) => (...a: unknown[]) => fn(...a),
    runOnUI: (fn: (...a: unknown[]) => unknown) => (...a: unknown[]) => fn(...a),
    Easing: { linear: easing, ease: easing, quad: easing, cubic: easing, in: () => easing, out: () => easing, inOut: () => easing, bezier: () => easing },
    ReduceMotion: { System: "system", Always: "always", Never: "never" },
    FadeIn: chainable(),
    FadeInDown: chainable(),
    FadeInUp: chainable(),
    FadeOut: chainable(),
    FadeOutDown: chainable(),
    FadeOutUp: chainable(),
    LinearTransition: chainable(),
    Layout: chainable(),
  };
});

// ---------------------------------------------------------------------------
// 文言・アイコン
// ---------------------------------------------------------------------------
vi.mock("react-i18next", async () => {
  const messages = (await import("@apps/shared/messages/ja.json")).default as unknown as Record<string, unknown>;
  const t = (key: string, options?: Record<string, unknown>) => {
    const value = key
      .split(".")
      .reduce<unknown>((node, k) => (node && typeof node === "object" ? (node as Record<string, unknown>)[k] : undefined), messages);
    if (typeof value !== "string") return key;
    return value.replace(/\{(\w+)\}/g, (m, name: string) => (options && name in options ? String(options[name]) : m));
  };
  return {
    useTranslation: () => ({ t, i18n: { language: "ja", changeLanguage: vi.fn() } }),
    Trans: ({ children }: { children?: React.ReactNode }) => children ?? null,
    initReactI18next: { type: "3rdParty", init: () => {} },
  };
});

vi.mock("@expo/vector-icons", () => {
  const icon = ({ name }: { name: string }) => <span data-testid={`icon-${name}`} />;
  return { Feather: icon, Ionicons: icon, MaterialCommunityIcons: icon, MaterialIcons: icon, AntDesign: icon };
});

// ---------------------------------------------------------------------------
// 描画・状態の読み取り
// ---------------------------------------------------------------------------

/** react-query を使う実装でも動くよう、テストごとに新しい QueryClient で包む */
export function NavTestProviders({ children }: { children: React.ReactNode }) {
  const [client] = React.useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } }),
  );
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

type AnyRef = NavigationContainerRefWithCurrent<ReactNavigation.RootParamList>;

export function stackRouteNames(ref: AnyRef): string[] {
  return (ref.getRootState()?.routes ?? []).map((r) => r.name);
}

export function tabState(ref: AnyRef) {
  const main = (ref.getRootState()?.routes ?? []).find((r) => r.name === "MainTabs");
  return main?.state as
    | { index?: number; routeNames?: string[]; routes?: Array<{ name: string; params?: Record<string, unknown> }> }
    | undefined;
}

export function currentTab(ref: AnyRef): string {
  const s = tabState(ref);
  if (!s?.routeNames || typeof s.index !== "number") return "(unknown)";
  return s.routeNames[s.index] ?? "(unknown)";
}

export function tabRouteParams(ref: AnyRef, tab: string): Record<string, unknown> | undefined {
  return tabState(ref)?.routes?.find((r) => r.name === tab)?.params;
}

/** 表示中 (祖先に display:none が無い) の要素だけを返す。フォーカスの外れたタブは display:none で残る */
export function visibleAll(testId: string): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`)).filter((el) => {
    for (let node: HTMLElement | null = el; node; node = node.parentElement) {
      if (node.style?.display === "none") return false;
    }
    return true;
  });
}

export function visible(testId: string): HTMLElement | null {
  return visibleAll(testId)[0] ?? null;
}

export async function settle() {
  await act(async () => {
    await new Promise((r) => requestAnimationFrame(() => r(null)));
    await new Promise((r) => setTimeout(r, 150));
  });
}
