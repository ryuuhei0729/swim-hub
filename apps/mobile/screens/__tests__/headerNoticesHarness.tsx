// =============================================================================
// headerNoticesHarness.tsx
// 共通ヘッダー (TabScreenHeader) の ToDo バッジ・お知らせの赤い点と、そこから開く TodoScreen / NotificationsScreen を
// render するテストの共通モック。QA (Evaluator) が所有するテスト支援コード。
// (2026-12-18 Sprint Contract v1: mobile 共通ヘッダー + 5タブ)
// =============================================================================
//
// このファイルを import するだけで、下記モジュールが vi.mock される。値は `h` のプロパティを書き換える
// (各テストの beforeEach で resetHeaderNotices() を呼ぶ)。
//
//   @react-navigation/native    useNavigation (navigate = h.navigate / push = h.push) /
//                               useFocusEffect (マウント時に1回だけ発火) / useIsFocused (true)
//   @/contexts/AuthProvider     自動モック (contexts/__mocks__)。user は resetHeaderNotices / setUser で決める
//   @/hooks/usePullToRefresh    渡された refresh を h.refreshAll に記録し、そのまま返す
//   @apps/shared/hooks/queries/teams           useTeamsQuery (h.teams / h.teamsState)
//   @apps/shared/hooks/queries/notifications   useUnansweredAttendancesQuery (h.attendance) / useUnsubmittedEntriesQuery (h.entries)
//   @apps/shared/hooks/queries/dashboard       useUnrecordedCompetitionsQuery (h.unrecorded)
//   @apps/shared/hooks/queries/announcements   useTeamsAnnouncementsQuery (h.announcements: teamId → 一覧)
//   @apps/shared/hooks/queries/recordFeedbacks useUnreadRecordFeedbacksQuery (h.unread) / useReceivedRecordFeedbacksQuery (h.received)
//       (shared のモジュールは importOriginal で残りの export を実物のまま残す)
//       渡された teams / teamIds は h.calls に記録する (承認済み・有効なチームだけを渡しているかの検証用)
//
// AsyncStorage は vitest.setup.ts のモックをそのまま使い、resetHeaderNotices() で h.storage (Map) を読み書きするよう設定する。
// 各フックの戻り値は useQuery と同じ形 ({ data, isLoading, isPending, isError, error, refetch })。
//
// ★ 記録 FB の受信一覧 (RecordFeedbackAPI.listReceived / useReceivedRecordFeedbacksQuery) の1行は
//    receivedFeedback() の形 (ReceivedRecordFeedback。author_name / competition_* は平らにしたもの) を前提にする。
//    実装と食い違うときは QA に相談。
//
// 🚨 テストファイル側で上記モジュールを vi.mock し直してはいけない (ハーネスの import 時に上書きされ、黙って無効になる)。
//    挙動を変えたいときは h にプロパティを足す。
// このファイルはテスト対象 (TabScreenHeader / TodoScreen / NotificationsScreen) の import より前に import する。

import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import type { TeamAnnouncement, TeamMembershipWithUser, UnreadRecordFeedback } from "@swim-hub/shared/types";
import { vi } from "vitest";
import { useAuth } from "@/contexts/AuthProvider";
import { buildAuthContext } from "@/__tests__/helpers/authContext";

export interface QueryState<T> {
  data: T | undefined;
  isLoading: boolean;
  isPending: boolean;
  isError: boolean;
  error: unknown;
  refetch: ReturnType<typeof vi.fn>;
}

export function loadedState<T>(data: T): QueryState<T> {
  return { data, isLoading: false, isPending: false, isError: false, error: null, refetch: vi.fn(async () => undefined) };
}
export function loadingState<T>(): QueryState<T> {
  return { data: undefined, isLoading: true, isPending: true, isError: false, error: null, refetch: vi.fn(async () => undefined) };
}
export function errorState<T>(): QueryState<T> {
  return {
    data: undefined,
    isLoading: false,
    isPending: false,
    isError: true,
    error: new Error("network down"),
    refetch: vi.fn(async () => undefined),
  };
}

/** ★ 自分宛ての記録 FB の受信一覧の1行 */
export interface ReceivedRecordFeedbackFixture {
  id: string;
  record_id: string;
  team_id: string;
  author_id: string | null;
  author_name: string | null;
  content: string;
  read_at: string | null;
  created_at: string;
  updated_at: string;
  competition_id: string | null;
  competition_title: string | null;
  competition_date: string | null;
  style_id: number;
}

const h = vi.hoisted(() => ({
  navigate: vi.fn(),
  push: vi.fn(),
  goBack: vi.fn(),
  refreshAll: null as null | (() => Promise<unknown>),
  storage: new Map<string, string>(),
  teams: [] as unknown[],
  teamsState: { isLoading: false, isError: false, refetch: vi.fn(async () => undefined) },
  attendance: null as unknown,
  entries: null as unknown,
  unrecorded: null as unknown,
  /** teamId → 公開中のお知らせ (新しい順) */
  announcements: {} as Record<string, unknown[]>,
  unread: null as unknown,
  received: null as unknown,
  calls: {
    unansweredTeams: [] as Array<Array<{ team_id: string }>>,
    unsubmittedTeams: [] as Array<Array<{ team_id: string }>>,
    announcementTeamIds: [] as Array<readonly string[]>,
  },
}));

export { h };

vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({
    navigate: h.navigate,
    push: h.push,
    goBack: h.goBack,
    setOptions: vi.fn(),
    addListener: vi.fn(() => () => {}),
    getParent: () => ({ navigate: h.navigate, push: h.push }),
  }),
  useFocusEffect: (callback: () => void | (() => void)) => {
    React.useEffect(() => {
      const cleanup = callback();
      return typeof cleanup === "function" ? cleanup : undefined;
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
  },
  useIsFocused: () => true,
}));

vi.mock("@/contexts/AuthProvider");

vi.mock("@/hooks/usePullToRefresh", () => ({
  usePullToRefresh: (refresh: () => Promise<unknown>) => {
    h.refreshAll = refresh;
    return { refreshing: false, handleRefresh: refresh };
  },
}));

vi.mock("@apps/shared/hooks/queries/teams", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useTeamsQuery: () => ({
    teams: h.teams,
    hasTeamsData: !h.teamsState.isLoading,
    currentTeam: null,
    members: [],
    announcements: [],
    isLoading: h.teamsState.isLoading,
    isError: h.teamsState.isError,
    error: h.teamsState.isError ? new Error("network down") : undefined,
    refetch: h.teamsState.refetch,
  }),
  usePendingMembersCountsByTeamQuery: () => ({}),
}));

vi.mock("@apps/shared/hooks/queries/notifications", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useUnansweredAttendancesQuery: (_s: unknown, _u: unknown, teams: Array<{ team_id: string }>) => {
    h.calls.unansweredTeams.push(teams);
    return h.attendance;
  },
  useUnsubmittedEntriesQuery: (_s: unknown, _u: unknown, teams: Array<{ team_id: string }>) => {
    h.calls.unsubmittedTeams.push(teams);
    return h.entries;
  },
}));

vi.mock("@apps/shared/hooks/queries/dashboard", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useUnrecordedCompetitionsQuery: () => h.unrecorded,
}));

vi.mock("@apps/shared/hooks/queries/announcements", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useTeamsAnnouncementsQuery: (_s: unknown, teamIds: readonly string[]) => {
    h.calls.announcementTeamIds.push(teamIds);
    return teamIds.map((teamId) => ({
      teamId,
      announcements: h.announcements[teamId] ?? [],
      isLoading: false,
      isError: false,
    }));
  },
}));

vi.mock("@apps/shared/hooks/queries/recordFeedbacks", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useUnreadRecordFeedbacksQuery: () => h.unread,
  useReceivedRecordFeedbacksQuery: () => h.received,
}));

export const USER_ID = "user-1";

/** お知らせを最後に開いた時刻の保存先 (Sprint Contract: AsyncStorage、userId ごと) */
export const lastOpenedKey = (userId: string) => `swimhub:notifications:lastOpenedAt:${userId}`;

export function setUser(userId: string) {
  vi.mocked(useAuth).mockReturnValue(buildAuthContext({ user: { id: userId } }));
}

/** 各テストの beforeEach で呼ぶ */
export function resetHeaderNotices() {
  setUser(USER_ID);
  h.refreshAll = null;
  h.storage.clear();
  h.teams = [];
  h.teamsState = { isLoading: false, isError: false, refetch: vi.fn(async () => undefined) };
  h.attendance = loadedState([]);
  h.entries = loadedState([]);
  h.unrecorded = loadedState([]);
  h.announcements = {};
  h.unread = loadedState([]);
  h.received = loadedState([]);
  h.calls.unansweredTeams = [];
  h.calls.unsubmittedTeams = [];
  h.calls.announcementTeamIds = [];
  vi.mocked(AsyncStorage.getItem).mockImplementation(async (key: string) => h.storage.get(key) ?? null);
  vi.mocked(AsyncStorage.setItem).mockImplementation(async (key: string, value: string) => {
    h.storage.set(key, value);
  });
}

// ---------------------------------------------------------------------------
// フィクスチャ
// ---------------------------------------------------------------------------

export function membership(
  teamId: string,
  name: string,
  overrides: Partial<{ status: string; is_active: boolean | null; role: string }> = {},
): TeamMembershipWithUser {
  return {
    id: `m-${teamId}`,
    team_id: teamId,
    user_id: USER_ID,
    role: "member",
    status: "approved",
    is_active: true,
    teams: { id: teamId, name },
    ...overrides,
  } as unknown as TeamMembershipWithUser;
}

export function attendanceItem(
  teamId: string,
  teamName: string,
  eventId: string,
  eventName: string,
  eventDate = "2026-12-20",
  eventType: "practice" | "competition" = "practice",
) {
  return { teamId, teamName, eventId, eventType, eventName, eventDate };
}

export function entryItem(teamId: string, teamName: string, competitionId: string, competitionName: string, competitionDate: string) {
  return { teamId, teamName, competitionId, competitionName, competitionDate };
}

export function unrecordedItem(competitionId: string, competitionName: string, competitionDate: string) {
  return { competitionId, competitionName, competitionDate };
}

export function announcement(id: string, teamId: string, at: string, overrides: Partial<TeamAnnouncement> = {}): TeamAnnouncement {
  return {
    id,
    team_id: teamId,
    title: `お知らせ ${id}`,
    content: `本文 ${id}`,
    created_by: "coach-1",
    is_published: true,
    start_at: null,
    end_at: null,
    // 作成日時と更新日時は同じにする (どちらで新しさを比べても同じ結果になるように)
    created_at: at,
    updated_at: at,
    ...overrides,
  };
}

export function receivedFeedback(
  id: string,
  at: string,
  overrides: Partial<ReceivedRecordFeedbackFixture> = {},
): ReceivedRecordFeedbackFixture {
  return {
    id,
    record_id: `rec-${id}`,
    team_id: "team-1",
    author_id: "coach-1",
    author_name: "田中コーチ",
    content: `コメント ${id}`,
    read_at: "2026-12-01T00:00:00Z",
    created_at: at,
    updated_at: at,
    competition_id: "comp-1",
    competition_title: "秋季大会",
    competition_date: "2026-11-20",
    style_id: 1,
    ...overrides,
  };
}

export function unreadFeedback(id: string, at: string): UnreadRecordFeedback {
  return {
    id,
    record_id: `rec-${id}`,
    team_id: "team-1",
    author_id: "coach-1",
    author_name: "田中コーチ",
    updated_at: at,
    competition_id: "comp-1",
    competition_title: "秋季大会",
    competition_date: "2026-11-20",
    style_id: 1,
    time: 61.23,
    pool_type: 0,
    is_relaying: false,
    record_created_at: at,
  };
}

// ---------------------------------------------------------------------------
// 描画・読み取り
// ---------------------------------------------------------------------------

export function renderWithQueryClient(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

/** RN モックは testID を DOM 属性 testid にそのまま落とす */
export function byTestId(root: ParentNode, testId: string): HTMLElement | null {
  return root.querySelector<HTMLElement>(`[testid="${testId}"]`);
}

/** navigate / push のどちらで呼ばれても、その画面へ渡した params を返す (最後の呼び出し) */
export function openedParams(screen: string): unknown {
  const calls = [...h.navigate.mock.calls, ...h.push.mock.calls].filter(([name]) => name === screen);
  return calls.length > 0 ? calls[calls.length - 1]![1] : undefined;
}
