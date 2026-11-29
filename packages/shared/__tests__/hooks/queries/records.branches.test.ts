// @vitest-environment jsdom
// =============================================================================
// hooks/queries/records.ts の分岐テスト
// =============================================================================
// records.test.ts / useRecords.test.tsx が正常系を見ているのに対し、ここでは
// - リアルタイム購読 (記録: 無効化 / 大会: キャッシュの差し替え・追加) と解除
// - isLoading / isError / error の合成
// - Google Calendar 同期の条件分岐と google_event_id の保存
// - マイルストーン判定の呼び出し条件と失敗時の握りつぶし
// - 大会更新で水路を変えたときだけ records 全体を取り直す分岐
// - enabled 条件 (useRecordByIdQuery / useListBestCandidatesQuery / useCompetitionInfoQuery)
// を検証する。
// =============================================================================
import { describe, expect, it, vi, beforeEach, afterEach, type MockInstance } from "vitest";
import { act, waitFor } from "@testing-library/react";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  createMockCompetition,
  createMockRecord,
  createMockRecordWithDetails,
} from "../../../__mocks__/supabase";
import type { RecordAPI } from "../../../api/records";
import type { Competition } from "../../../types";
import {
  useRecordsQuery,
  useCompetitionsListQuery,
  useCreateRecordMutation,
  useUpdateRecordMutation,
  useDeleteRecordMutation,
  useCreateCompetitionMutation,
  useUpdateCompetitionMutation,
  useDeleteCompetitionMutation,
  useCreateSplitTimesMutation,
  useReplaceSplitTimesMutation,
  useRecordByIdQuery,
  useRecordsCountQuery,
  useBestTimesQuery,
  useListBestCandidatesQuery,
  useCompetitionInfoQuery,
} from "../../../hooks/queries/records";
import { recordKeys, teamKeys } from "../../../hooks/queries/keys";
import { goalKeys } from "../../../hooks/queries/goals";
import { renderQueryHook } from "../../utils/test-utils";

const h = vi.hoisted(() => ({
  judge: vi.fn(),
  sync: vi.fn(),
  ctor: vi.fn(),
  defaultApi: null as unknown,
}));

vi.mock("../../../api/records", () => ({
  RecordAPI: class {
    constructor(client: unknown) {
      h.ctor(client);
      return h.defaultApi as object;
    }
  },
}));

vi.mock("../../../api/goals", () => ({
  GoalAPI: class {
    updateAllMilestoneStatuses = h.judge;
  },
}));

vi.mock("../../../api/google-calendar", () => ({
  syncCompetitionToGoogleCalendar: h.sync,
}));

const createApi = () => ({
  getRecords: vi.fn(),
  countRecords: vi.fn(),
  getCompetitions: vi.fn(),
  createRecord: vi.fn(),
  updateRecord: vi.fn(),
  deleteRecord: vi.fn(),
  createCompetition: vi.fn(),
  updateCompetition: vi.fn(),
  deleteCompetition: vi.fn(),
  getBestTimes: vi.fn(),
  getListBestCandidates: vi.fn(),
  getRecordById: vi.fn(),
  createSplitTimes: vi.fn(),
  replaceSplitTimes: vi.fn(),
  subscribeToRecords: vi.fn(),
  subscribeToCompetitions: vi.fn(),
});
type MockApi = ReturnType<typeof createApi>;

interface SupabaseOptions {
  /** undefined なら既定ユーザー (user-1)、null なら未ログイン */
  user?: { id: string } | null;
  getUserError?: Error;
  profile?: {
    google_calendar_enabled?: boolean;
    google_calendar_sync_competitions?: boolean;
  } | null;
  /** competitions.select(...).single() の結果。Error なら例外を投げる */
  competitionRow?: Record<string, unknown> | null | Error;
  competitionError?: unknown;
  /** undefined なら既定トークン、null ならセッション無し */
  session?: { access_token: string } | null;
}

const SYNC_ON = { google_calendar_enabled: true, google_calendar_sync_competitions: true };

function createSupabase(opts: SupabaseOptions = {}) {
  const updates: { table: string; values: unknown; column: string; value: unknown }[] = [];
  const selects: { table: string; columns: string; id: unknown }[] = [];

  const from = vi.fn((table: string) => {
    if (table === "users") {
      return {
        select: () => ({
          eq: () => ({
            single: async () => ({ data: opts.profile ?? null, error: null }),
          }),
        }),
      };
    }
    if (table === "competitions") {
      return {
        select: (columns: string) => ({
          eq: (_column: string, id: unknown) => ({
            single: async () => {
              selects.push({ table, columns, id });
              if (opts.competitionRow instanceof Error) throw opts.competitionRow;
              return { data: opts.competitionRow ?? null, error: opts.competitionError ?? null };
            },
          }),
        }),
        update: (values: unknown) => ({
          eq: async (column: string, value: unknown) => {
            updates.push({ table, values, column, value });
            return { error: null };
          },
        }),
      };
    }
    throw new Error(`Unexpected table in test mock: ${table}`);
  });

  const client = {
    auth: {
      getUser: vi.fn(async () => {
        if (opts.getUserError) throw opts.getUserError;
        return { data: { user: opts.user === undefined ? { id: "user-1" } : opts.user } };
      }),
      getSession: vi.fn(async () => ({
        data: {
          session: opts.session === undefined ? { access_token: "token-1" } : opts.session,
        },
      })),
    },
    from,
    removeChannel: vi.fn(),
  };

  return { supabase: client as unknown as SupabaseClient, client, from, updates, selects };
}

const asApi = (api: MockApi) => api as unknown as RecordAPI;
const messagesOf = (spy: { mock: { calls: unknown[][] } }) => spy.mock.calls.map((c) => c[0]);
const rankingInvalidated = (invalidate: { mock: { calls: unknown[][] } }) =>
  invalidate.mock.calls.some((c) => {
    const arg = c[0] as { predicate?: (q: { queryKey: readonly unknown[] }) => boolean } | undefined;
    return !!arg?.predicate?.({ queryKey: teamKeys.rankings("team-1", undefined) });
  });

let api: MockApi;
let consoleError: MockInstance<typeof console.error>;

beforeEach(() => {
  api = createApi();
  h.defaultApi = api;
  h.judge.mockReset().mockResolvedValue(undefined);
  h.sync.mockReset().mockResolvedValue({ success: true, googleEventId: "ev-new" });
  h.ctor.mockReset();
  consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  consoleError.mockRestore();
});

// =============================================================================
// useRecordsQuery
// =============================================================================
describe("useRecordsQuery", () => {
  const range = { startDate: "2025-01-01", endDate: "2025-12-31" };

  it("api 未指定なら PracticeAPI と同じく supabase から組み立て、offset=(page-1)*pageSize で取得する", async () => {
    const sb = createSupabase();
    api.getRecords.mockResolvedValue([]);
    api.getCompetitions.mockResolvedValue([]);

    const { result } = renderQueryHook(() =>
      useRecordsQuery(sb.supabase, { ...range, styleId: 3, page: 2, pageSize: 5, enableRealtime: false }),
    );

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(h.ctor).toHaveBeenCalledWith(sb.supabase);
    expect(api.getRecords).toHaveBeenCalledWith("2025-01-01", "2025-12-31", 3, 5, 5);
    expect(api.getCompetitions).toHaveBeenCalledWith("2025-01-01", "2025-12-31");
  });

  it("取得中は records / competitions を空配列で返し isLoading=true", async () => {
    const sb = createSupabase();
    api.getRecords.mockReturnValue(new Promise(() => {}));
    api.getCompetitions.mockReturnValue(new Promise(() => {}));

    const { result } = renderQueryHook(() =>
      useRecordsQuery(sb.supabase, { api: asApi(api), enableRealtime: false }),
    );

    expect(result.current.isLoading).toBe(true);
    expect(result.current.records).toEqual([]);
    expect(result.current.competitions).toEqual([]);
  });

  it("大会一覧だけ失敗しても isError=true で、error には大会側のエラーが入る", async () => {
    const sb = createSupabase();
    const compError = new Error("competitions failed");
    api.getRecords.mockResolvedValue([createMockRecordWithDetails()]);
    api.getCompetitions.mockRejectedValue(compError);

    const { result } = renderQueryHook(() =>
      useRecordsQuery(sb.supabase, { api: asApi(api), enableRealtime: false }),
    );

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toBe(compError);
    expect(result.current.records).toHaveLength(1);
    expect(result.current.isLoading).toBe(false);
  });

  it("記録一覧が失敗したら error には記録側のエラーが優先して入る", async () => {
    const sb = createSupabase();
    const recError = new Error("records failed");
    api.getRecords.mockRejectedValue(recError);
    api.getCompetitions.mockRejectedValue(new Error("competitions failed"));

    const { result } = renderQueryHook(() =>
      useRecordsQuery(sb.supabase, { api: asApi(api), enableRealtime: false }),
    );

    await waitFor(() => expect(result.current.isError).toBe(true));
    await waitFor(() => expect(api.getCompetitions).toHaveBeenCalled());
    expect(result.current.error).toBe(recError);
  });

  it("refetch は記録と大会の両方を取り直す", async () => {
    const sb = createSupabase();
    api.getRecords.mockResolvedValue([]);
    api.getCompetitions.mockResolvedValue([]);

    const { result } = renderQueryHook(() =>
      useRecordsQuery(sb.supabase, { api: asApi(api), enableRealtime: false }),
    );
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    act(() => {
      result.current.refetch();
    });

    await waitFor(() => expect(api.getRecords).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(api.getCompetitions).toHaveBeenCalledTimes(2));
  });

  describe("リアルタイム購読", () => {
    const setup = async (competitions: Competition[]) => {
      const sb = createSupabase();
      const recordsChannel = { name: "records" };
      const competitionsChannel = { name: "competitions" };
      api.getRecords.mockResolvedValue([createMockRecordWithDetails()]);
      api.getCompetitions.mockResolvedValue(competitions);
      api.subscribeToRecords.mockReturnValue(recordsChannel);
      api.subscribeToCompetitions.mockReturnValue(competitionsChannel);

      const rendered = renderQueryHook(() => useRecordsQuery(sb.supabase, { ...range, api: asApi(api) }));
      await waitFor(() => expect(api.subscribeToRecords).toHaveBeenCalled());
      await waitFor(() => expect(api.subscribeToCompetitions).toHaveBeenCalled());
      const [onRecord, recordUserId] = api.subscribeToRecords.mock.calls[0] as [() => void, string];
      const [onCompetition, compUserId] = api.subscribeToCompetitions.mock.calls[0] as [
        (c: Competition) => void,
        string,
      ];
      return {
        ...rendered,
        sb,
        onRecord,
        onCompetition,
        recordUserId,
        compUserId,
        recordsChannel,
        competitionsChannel,
      };
    };

    const compKey = recordKeys.competitionsList(range);

    it("ログインユーザーで両方を購読し、アンマウントで両方の channel を外す", async () => {
      const { recordUserId, compUserId, unmount, sb, recordsChannel, competitionsChannel } = await setup([
        createMockCompetition() as Competition,
      ]);

      expect(recordUserId).toBe("user-1");
      expect(compUserId).toBe("user-1");
      unmount();
      expect(sb.client.removeChannel).toHaveBeenCalledWith(recordsChannel);
      expect(sb.client.removeChannel).toHaveBeenCalledWith(competitionsChannel);
    });

    it("記録の変更通知で記録一覧とチームランキングを無効化する", async () => {
      const { onRecord, queryClient } = await setup([createMockCompetition() as Competition]);
      const invalidate = vi.spyOn(queryClient, "invalidateQueries");

      act(() => onRecord());

      expect(invalidate).toHaveBeenCalledWith({ queryKey: recordKeys.lists() });
      expect(rankingInvalidated(invalidate)).toBe(true);
    });

    it("既存の大会の変更は同じ位置で差し替える", async () => {
      const a = createMockCompetition({ id: "c-1", title: "旧" }) as Competition;
      const b = createMockCompetition({ id: "c-2" }) as Competition;
      const { onCompetition, queryClient } = await setup([a, b]);
      const changed = createMockCompetition({ id: "c-1", title: "新" }) as Competition;

      act(() => onCompetition(changed));

      expect(queryClient.getQueryData<Competition[]>(compKey)).toEqual([changed, b]);
    });

    it("新しい大会は先頭に追加する", async () => {
      const a = createMockCompetition({ id: "c-1" }) as Competition;
      const { onCompetition, queryClient } = await setup([a]);
      const added = createMockCompetition({ id: "c-9" }) as Competition;

      act(() => onCompetition(added));

      expect(queryClient.getQueryData<Competition[]>(compKey)).toEqual([added, a]);
    });

    it("大会キャッシュが消えていれば何も作らない", async () => {
      const { onCompetition, queryClient } = await setup([createMockCompetition() as Competition]);
      queryClient.removeQueries({ queryKey: compKey });

      act(() => onCompetition(createMockCompetition({ id: "c-9" }) as Competition));

      expect(queryClient.getQueryData(compKey)).toBeUndefined();
    });

    it("未ログインならどちらも購読しない", async () => {
      const sb = createSupabase({ user: null });
      api.getRecords.mockResolvedValue([]);
      api.getCompetitions.mockResolvedValue([]);

      const { result, unmount } = renderQueryHook(() =>
        useRecordsQuery(sb.supabase, { api: asApi(api) }),
      );
      await waitFor(() => expect(result.current.isLoading).toBe(false));
      await waitFor(() => expect(sb.client.auth.getUser).toHaveBeenCalledTimes(2));
      await act(async () => {});

      expect(api.subscribeToRecords).not.toHaveBeenCalled();
      expect(api.subscribeToCompetitions).not.toHaveBeenCalled();
      unmount();
      expect(sb.client.removeChannel).not.toHaveBeenCalled();
    });

    it("getUser が失敗したら購読せずエラーをログに残す", async () => {
      const sb = createSupabase({ getUserError: new Error("auth down") });
      api.getRecords.mockResolvedValue([]);
      api.getCompetitions.mockResolvedValue([]);

      renderQueryHook(() => useRecordsQuery(sb.supabase, { api: asApi(api) }));

      await waitFor(() =>
        expect(messagesOf(consoleError)).toEqual(
          expect.arrayContaining([
            "Failed to setup records subscription:",
            "Failed to setup competitions subscription:",
          ]),
        ),
      );
      expect(api.subscribeToRecords).not.toHaveBeenCalled();
      expect(api.subscribeToCompetitions).not.toHaveBeenCalled();
    });

    it("getUser 解決前にアンマウントされたら購読を開始しない", async () => {
      const sb = createSupabase();
      const resolvers: ((v: unknown) => void)[] = [];
      sb.client.auth.getUser.mockImplementation(
        () => new Promise((resolve) => resolvers.push(resolve)) as never,
      );
      api.getRecords.mockResolvedValue([]);
      api.getCompetitions.mockResolvedValue([]);

      const { unmount } = renderQueryHook(() => useRecordsQuery(sb.supabase, { api: asApi(api) }));
      await waitFor(() => expect(resolvers).toHaveLength(2));
      unmount();
      await act(async () => {
        for (const resolve of resolvers) resolve({ data: { user: { id: "user-1" } } });
      });

      expect(api.subscribeToRecords).not.toHaveBeenCalled();
      expect(api.subscribeToCompetitions).not.toHaveBeenCalled();
    });
  });
});

// =============================================================================
// useCompetitionsListQuery
// =============================================================================
describe("useCompetitionsListQuery", () => {
  it("useRecordsQuery と同じキーに大会一覧を入れる (キャッシュ共有)", async () => {
    const sb = createSupabase();
    const comps = [createMockCompetition() as Competition];
    api.getCompetitions.mockResolvedValue(comps);

    const { result, queryClient } = renderQueryHook(() =>
      useCompetitionsListQuery(sb.supabase, { startDate: "2025-04-01", endDate: "2026-03-31" }),
    );

    await waitFor(() => expect(result.current.data).toEqual(comps));
    expect(h.ctor).toHaveBeenCalledWith(sb.supabase);
    expect(api.getCompetitions).toHaveBeenCalledWith("2025-04-01", "2026-03-31");
    expect(
      queryClient.getQueryData(
        recordKeys.competitionsList({ startDate: "2025-04-01", endDate: "2026-03-31" }),
      ),
    ).toEqual(comps);
  });
});

// =============================================================================
// 記録の作成・更新 (マイルストーン判定あり)
// =============================================================================
type JudgingCase = {
  name: string;
  useHook: (sb: SupabaseClient, a?: RecordAPI) => { mutateAsync: (v: never) => Promise<unknown> };
  variables: unknown;
  apiMethod: keyof MockApi;
  expectedArgs: unknown[];
  extraKey?: readonly unknown[];
};

const judgingCases: JudgingCase[] = [
  {
    name: "useCreateRecordMutation",
    useHook: (sb, a) => useCreateRecordMutation(sb, a) as never,
    variables: { style_id: 1, time: 60.1, competition_id: "c-1" },
    apiMethod: "createRecord",
    expectedArgs: [{ style_id: 1, time: 60.1, competition_id: "c-1" }],
  },
  {
    name: "useUpdateRecordMutation",
    useHook: (sb, a) => useUpdateRecordMutation(sb, a) as never,
    variables: { id: "r-1", updates: { time: 59.9 } },
    apiMethod: "updateRecord",
    expectedArgs: ["r-1", { time: 59.9 }],
    extraKey: recordKeys.detail("r-1"),
  },
];

describe.each(judgingCases)("$name", ({ useHook, variables, apiMethod, expectedArgs, extraKey }) => {
  it("既定 API で保存し、一覧・ランキングを無効化してログインユーザーで判定・ゴール無効化する", async () => {
    const sb = createSupabase();
    api[apiMethod].mockResolvedValue(createMockRecord());

    const { result, queryClient } = renderQueryHook(() => useHook(sb.supabase));
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    await act(async () => {
      await result.current.mutateAsync(variables as never);
    });

    expect(h.ctor).toHaveBeenCalledWith(sb.supabase);
    expect(api[apiMethod]).toHaveBeenCalledWith(...expectedArgs);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: recordKeys.lists() });
    if (extraKey) expect(invalidate).toHaveBeenCalledWith({ queryKey: extraKey });
    expect(rankingInvalidated(invalidate)).toBe(true);
    await waitFor(() => expect(h.judge).toHaveBeenCalledWith("user-1"));
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: goalKeys.all }));
  });

  it("未ログインなら判定しない", async () => {
    const sb = createSupabase({ user: null });
    api[apiMethod].mockResolvedValue(createMockRecord());

    const { result, queryClient } = renderQueryHook(() => useHook(sb.supabase, asApi(api)));
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    await act(async () => {
      await result.current.mutateAsync(variables as never);
    });
    await waitFor(() => expect(sb.client.auth.getUser).toHaveBeenCalled());
    await act(async () => {});

    expect(h.judge).not.toHaveBeenCalled();
    expect(invalidate).not.toHaveBeenCalledWith({ queryKey: goalKeys.all });
  });

  it("判定が失敗しても保存は成功扱いのまま、ゴールは無効化せずログに残す", async () => {
    const sb = createSupabase();
    api[apiMethod].mockResolvedValue(createMockRecord());
    h.judge.mockRejectedValue(new Error("judge failed"));

    const { result, queryClient } = renderQueryHook(() => useHook(sb.supabase, asApi(api)));
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    await act(async () => {
      await result.current.mutateAsync(variables as never);
    });

    await waitFor(() =>
      expect(messagesOf(consoleError)).toContain("マイルストーンステータス更新エラー:"),
    );
    expect(invalidate).not.toHaveBeenCalledWith({ queryKey: goalKeys.all });
  });

  it("保存 API が失敗したら判定もキャッシュ無効化もしない", async () => {
    const sb = createSupabase();
    api[apiMethod].mockRejectedValue(new Error("save failed"));

    const { result, queryClient } = renderQueryHook(() => useHook(sb.supabase, asApi(api)));
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    await act(async () => {
      await expect(result.current.mutateAsync(variables as never)).rejects.toThrow("save failed");
    });

    expect(h.judge).not.toHaveBeenCalled();
    expect(invalidate).not.toHaveBeenCalled();
  });
});

describe("useDeleteRecordMutation", () => {
  it("既定 API で削除し、records 全体とランキングを無効化する", async () => {
    const sb = createSupabase();
    api.deleteRecord.mockResolvedValue(undefined);

    const { result, queryClient } = renderQueryHook(() => useDeleteRecordMutation(sb.supabase));
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    await act(async () => {
      await result.current.mutateAsync("r-1");
    });

    expect(h.ctor).toHaveBeenCalledWith(sb.supabase);
    expect(api.deleteRecord).toHaveBeenCalledWith("r-1");
    expect(invalidate).toHaveBeenCalledWith({ queryKey: recordKeys.all });
    expect(rankingInvalidated(invalidate)).toBe(true);
  });
});

// =============================================================================
// useCreateCompetitionMutation
// =============================================================================
describe("useCreateCompetitionMutation", () => {
  const input = { title: "新大会", date: "2025-05-01", pool_type: 1 } as never;

  it("同期 ON・同期成功なら作成した大会に google_event_id を保存する", async () => {
    const sb = createSupabase({ profile: SYNC_ON });
    const created = createMockCompetition({ id: "c-new" }) as Competition;
    api.createCompetition.mockResolvedValue(created);

    const { result } = renderQueryHook(() => useCreateCompetitionMutation(sb.supabase));
    let returned: unknown;
    await act(async () => {
      returned = await result.current.mutateAsync(input);
    });

    expect(returned).toBe(created);
    expect(h.ctor).toHaveBeenCalledWith(sb.supabase);
    expect(h.sync).toHaveBeenCalledWith(created, "create", undefined, "token-1");
    expect(sb.updates).toEqual([
      { table: "competitions", values: { google_event_id: "ev-new" }, column: "id", value: "c-new" },
    ]);
  });

  it.each([
    ["同期失敗", { success: false, googleEventId: "ev-x" }],
    ["成功だが event id 無し", { success: true }],
  ])("%s なら保存しない (セッション無しなら token は undefined)", async (_label, syncResult) => {
    const sb = createSupabase({ profile: SYNC_ON, session: null });
    api.createCompetition.mockResolvedValue(createMockCompetition());
    h.sync.mockResolvedValue(syncResult);

    const { result } = renderQueryHook(() => useCreateCompetitionMutation(sb.supabase, asApi(api)));
    await act(async () => {
      await result.current.mutateAsync(input);
    });

    expect(h.sync).toHaveBeenCalledWith(expect.anything(), "create", undefined, undefined);
    expect(sb.updates).toEqual([]);
  });

  it.each([
    ["カレンダー連携 OFF", { google_calendar_enabled: false, google_calendar_sync_competitions: true }],
    ["大会の同期 OFF", { google_calendar_enabled: true, google_calendar_sync_competitions: false }],
    ["プロフィール無し", null],
  ])("%s なら同期しない", async (_label, profile) => {
    const sb = createSupabase({ profile });
    api.createCompetition.mockResolvedValue(createMockCompetition());

    const { result } = renderQueryHook(() => useCreateCompetitionMutation(sb.supabase, asApi(api)));
    await act(async () => {
      await result.current.mutateAsync(input);
    });

    expect(h.sync).not.toHaveBeenCalled();
  });

  it("未ログインならプロフィールを見ない / 同期チェックの例外は握りつぶす", async () => {
    const anon = createSupabase({ user: null, profile: SYNC_ON });
    api.createCompetition.mockResolvedValue(createMockCompetition());
    const { result } = renderQueryHook(() => useCreateCompetitionMutation(anon.supabase, asApi(api)));
    await act(async () => {
      await result.current.mutateAsync(input);
    });
    expect(anon.from).not.toHaveBeenCalled();

    const broken = createSupabase({ getUserError: new Error("auth down") });
    const { result: r2 } = renderQueryHook(() =>
      useCreateCompetitionMutation(broken.supabase, asApi(api)),
    );
    await act(async () => {
      await r2.current.mutateAsync(input);
    });
    expect(messagesOf(consoleError)).toContain("Google Calendar同期チェックエラー:");
  });

  it("成功時は既存の大会一覧キャッシュの先頭に追加し、大会キャッシュを無効化する", async () => {
    const sb = createSupabase();
    const existing = createMockCompetition({ id: "c-1" }) as Competition;
    const created = createMockCompetition({ id: "c-new" }) as Competition;
    api.createCompetition.mockResolvedValue(created);

    const { result, queryClient } = renderQueryHook(() =>
      useCreateCompetitionMutation(sb.supabase, asApi(api)),
    );
    const key = recordKeys.competitionsList({ startDate: "a", endDate: "b" });
    queryClient.setQueryDefaults(key, { gcTime: Infinity });
    queryClient.setQueryData(key, [existing]);
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");

    await act(async () => {
      await result.current.mutateAsync(input);
    });

    expect(queryClient.getQueryData(key)).toEqual([created, existing]);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: recordKeys.competitions() });
    // 作成直後の大会には記録が無いのでランキングは落とさない
    expect(rankingInvalidated(invalidate)).toBe(false);
  });
});

// =============================================================================
// useUpdateCompetitionMutation
// =============================================================================
describe("useUpdateCompetitionMutation", () => {
  it("既存の google_event_id で update 同期し、新しい id を保存する", async () => {
    const sb = createSupabase({ profile: SYNC_ON, competitionRow: { google_event_id: "ev-old" } });
    const updated = createMockCompetition({ id: "c-1", title: "改" }) as Competition;
    api.updateCompetition.mockResolvedValue(updated);

    const { result } = renderQueryHook(() => useUpdateCompetitionMutation(sb.supabase));
    await act(async () => {
      await result.current.mutateAsync({ id: "c-1", updates: { title: "改" } });
    });

    expect(h.ctor).toHaveBeenCalledWith(sb.supabase);
    expect(sb.selects).toEqual([{ table: "competitions", columns: "google_event_id", id: "c-1" }]);
    expect(h.sync).toHaveBeenCalledWith(updated, "update", "ev-old", "token-1");
    expect(sb.updates).toEqual([
      { table: "competitions", values: { google_event_id: "ev-new" }, column: "id", value: "c-1" },
    ]);
  });

  it("google_event_id が無ければ undefined で同期し、同期失敗なら保存しない", async () => {
    const sb = createSupabase({ profile: SYNC_ON, competitionRow: null, session: null });
    api.updateCompetition.mockResolvedValue(createMockCompetition());
    h.sync.mockResolvedValue({ success: false });

    const { result } = renderQueryHook(() => useUpdateCompetitionMutation(sb.supabase, asApi(api)));
    await act(async () => {
      await result.current.mutateAsync({ id: "c-1", updates: {} });
    });

    expect(h.sync).toHaveBeenCalledWith(expect.anything(), "update", undefined, undefined);
    expect(sb.updates).toEqual([]);
  });

  it("google_event_id の取得が例外でも更新を続行しログに残す", async () => {
    const sb = createSupabase({ profile: SYNC_ON, competitionRow: new Error("lookup failed") });
    api.updateCompetition.mockResolvedValue(createMockCompetition());

    const { result } = renderQueryHook(() => useUpdateCompetitionMutation(sb.supabase, asApi(api)));
    await act(async () => {
      await result.current.mutateAsync({ id: "c-1", updates: {} });
    });

    expect(api.updateCompetition).toHaveBeenCalledWith("c-1", {});
    expect(messagesOf(consoleError)).toContain("google_event_id取得エラー:");
    expect(h.sync).toHaveBeenCalledWith(expect.anything(), "update", undefined, "token-1");
  });

  it("同期設定 OFF / 未ログインなら同期しない", async () => {
    const off = createSupabase({ profile: { google_calendar_enabled: true } });
    api.updateCompetition.mockResolvedValue(createMockCompetition());
    const { result } = renderQueryHook(() => useUpdateCompetitionMutation(off.supabase, asApi(api)));
    await act(async () => {
      await result.current.mutateAsync({ id: "c-1", updates: {} });
    });

    const anon = createSupabase({ user: null, profile: SYNC_ON });
    const { result: r2 } = renderQueryHook(() =>
      useUpdateCompetitionMutation(anon.supabase, asApi(api)),
    );
    await act(async () => {
      await r2.current.mutateAsync({ id: "c-1", updates: {} });
    });

    expect(h.sync).not.toHaveBeenCalled();
    expect(anon.from.mock.calls.map((c) => c[0])).toEqual(["competitions"]);
  });

  it("同期チェックの例外は握りつぶす", async () => {
    const sb = createSupabase({ getUserError: new Error("auth down") });
    api.updateCompetition.mockResolvedValue(createMockCompetition());

    const { result } = renderQueryHook(() => useUpdateCompetitionMutation(sb.supabase, asApi(api)));
    await act(async () => {
      await result.current.mutateAsync({ id: "c-1", updates: {} });
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(messagesOf(consoleError)).toContain("Google Calendar同期チェックエラー:");
  });

  it("成功時は一覧の該当大会だけ差し替え、ランキングを無効化する。水路を変えない更新では records 全体は取り直さない", async () => {
    const sb = createSupabase();
    const target = createMockCompetition({ id: "c-1", title: "旧" }) as Competition;
    const other = createMockCompetition({ id: "c-2" }) as Competition;
    const updated = createMockCompetition({ id: "c-1", title: "新" }) as Competition;
    api.updateCompetition.mockResolvedValue(updated);

    const { result, queryClient } = renderQueryHook(() =>
      useUpdateCompetitionMutation(sb.supabase, asApi(api)),
    );
    const key = recordKeys.competitionsList({ startDate: "a", endDate: "b" });
    const detailKey = recordKeys.competitionDetail("c-1");
    queryClient.setQueryDefaults(recordKeys.competitions(), { gcTime: Infinity });
    queryClient.setQueryData(key, [target, other]);
    const info = { title: "旧" };
    queryClient.setQueryData(detailKey, info);
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");

    await act(async () => {
      await result.current.mutateAsync({ id: "c-1", updates: { title: "新" } });
    });

    expect(queryClient.getQueryData(key)).toEqual([updated, other]);
    // 配列でない詳細キャッシュ (CompetitionInfo) は壊さない
    expect(queryClient.getQueryData(detailKey)).toBe(info);
    expect(rankingInvalidated(invalidate)).toBe(true);
    expect(invalidate).not.toHaveBeenCalledWith({ queryKey: recordKeys.all });
  });

  it("水路 (pool_type) を変えたら records 全体を取り直す", async () => {
    const sb = createSupabase();
    api.updateCompetition.mockResolvedValue(createMockCompetition({ pool_type: 0 }));

    const { result, queryClient } = renderQueryHook(() =>
      useUpdateCompetitionMutation(sb.supabase, asApi(api)),
    );
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    await act(async () => {
      await result.current.mutateAsync({ id: "c-1", updates: { pool_type: 0 } });
    });

    expect(invalidate).toHaveBeenCalledWith({ queryKey: recordKeys.all });
  });
});

// =============================================================================
// useDeleteCompetitionMutation
// =============================================================================
describe("useDeleteCompetitionMutation", () => {
  const row = { ...createMockCompetition({ id: "c-1" }), google_event_id: "ev-1" };

  it("同期 ON かつ google_event_id があれば削除前に読んだ大会で delete 同期し、関連キャッシュを落とす", async () => {
    const sb = createSupabase({ profile: SYNC_ON, competitionRow: row });
    api.deleteCompetition.mockResolvedValue(undefined);

    const { result, queryClient } = renderQueryHook(() => useDeleteCompetitionMutation(sb.supabase));
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    await act(async () => {
      await result.current.mutateAsync("c-1");
    });

    expect(h.ctor).toHaveBeenCalledWith(sb.supabase);
    expect(api.deleteCompetition).toHaveBeenCalledWith("c-1");
    expect(h.sync).toHaveBeenCalledWith(row, "delete", "ev-1", "token-1");
    expect(invalidate).toHaveBeenCalledWith({ queryKey: recordKeys.competitions() });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: goalKeys.all });
    expect(rankingInvalidated(invalidate)).toBe(true);
  });

  it("google_event_id が無い / 同期設定 OFF なら同期しない", async () => {
    const noEvent = createSupabase({
      profile: SYNC_ON,
      competitionRow: { ...row, google_event_id: null },
    });
    const { result } = renderQueryHook(() => useDeleteCompetitionMutation(noEvent.supabase, asApi(api)));
    await act(async () => {
      await result.current.mutateAsync("c-1");
    });

    const off = createSupabase({
      profile: { google_calendar_enabled: true, google_calendar_sync_competitions: false },
      competitionRow: row,
    });
    const { result: r2 } = renderQueryHook(() => useDeleteCompetitionMutation(off.supabase, asApi(api)));
    await act(async () => {
      await r2.current.mutateAsync("c-1");
    });

    expect(api.deleteCompetition).toHaveBeenCalledTimes(2);
    expect(h.sync).not.toHaveBeenCalled();
  });

  it("未ログインならプロフィールを見ない", async () => {
    const sb = createSupabase({ user: null, profile: SYNC_ON, competitionRow: row });

    const { result } = renderQueryHook(() => useDeleteCompetitionMutation(sb.supabase, asApi(api)));
    await act(async () => {
      await result.current.mutateAsync("c-1");
    });

    expect(sb.from.mock.calls.map((c) => c[0])).toEqual(["competitions"]);
    expect(h.sync).not.toHaveBeenCalled();
  });

  it.each([
    ["大会が見つからない", null],
    ["事前取得が例外", new Error("lookup failed")],
  ])("%s 場合も削除は続行し、同期はしない", async (_label, competitionRow) => {
    const sb = createSupabase({ profile: SYNC_ON, competitionRow });

    const { result } = renderQueryHook(() => useDeleteCompetitionMutation(sb.supabase, asApi(api)));
    await act(async () => {
      await result.current.mutateAsync("c-1");
    });

    expect(api.deleteCompetition).toHaveBeenCalledWith("c-1");
    expect(sb.client.auth.getUser).not.toHaveBeenCalled();
    expect(h.sync).not.toHaveBeenCalled();
  });

  it("同期の例外は握りつぶして削除を成功させる", async () => {
    const sb = createSupabase({ profile: SYNC_ON, competitionRow: row, session: null });
    h.sync.mockRejectedValue(new Error("calendar down"));

    const { result } = renderQueryHook(() => useDeleteCompetitionMutation(sb.supabase, asApi(api)));
    await act(async () => {
      await result.current.mutateAsync("c-1");
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(h.sync).toHaveBeenCalledWith(row, "delete", "ev-1", undefined);
    expect(messagesOf(consoleError)).toContain("Google Calendar同期チェックエラー:");
  });

  it("削除 API が失敗したら同期もキャッシュ無効化もしない", async () => {
    const sb = createSupabase({ profile: SYNC_ON, competitionRow: row });
    api.deleteCompetition.mockRejectedValue(new Error("delete failed"));

    const { result, queryClient } = renderQueryHook(() =>
      useDeleteCompetitionMutation(sb.supabase, asApi(api)),
    );
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    await act(async () => {
      await expect(result.current.mutateAsync("c-1")).rejects.toThrow("delete failed");
    });

    expect(h.sync).not.toHaveBeenCalled();
    expect(invalidate).not.toHaveBeenCalled();
  });
});

// =============================================================================
// スプリットタイム
// =============================================================================
describe("useCreateSplitTimesMutation", () => {
  it("split_time を優先し、無ければ splitTime、どちらも無ければ 0 で保存する", async () => {
    const sb = createSupabase();
    api.createSplitTimes.mockResolvedValue([]);

    const { result } = renderQueryHook(() => useCreateSplitTimesMutation(sb.supabase));
    await act(async () => {
      await result.current.mutateAsync({
        recordId: "r-1",
        splitTimes: [
          { distance: 25, split_time: 12.3, splitTime: 99 },
          { distance: 50, splitTime: 26.4 },
          { distance: 75 },
          { distance: 100, split_time: 0, splitTime: 55 },
        ],
      });
    });

    expect(h.ctor).toHaveBeenCalledWith(sb.supabase);
    expect(api.createSplitTimes).toHaveBeenCalledWith([
      { record_id: "r-1", distance: 25, split_time: 12.3 },
      { record_id: "r-1", distance: 50, split_time: 26.4 },
      { record_id: "r-1", distance: 75, split_time: 0 },
      // 0 は「値あり」なので splitTime にフォールバックしない
      { record_id: "r-1", distance: 100, split_time: 0 },
    ]);
  });
});

describe("useReplaceSplitTimesMutation", () => {
  it("既定 API で置き換え、記録一覧を無効化する", async () => {
    const sb = createSupabase();
    api.replaceSplitTimes.mockResolvedValue([]);

    const { result, queryClient } = renderQueryHook(() => useReplaceSplitTimesMutation(sb.supabase));
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    await act(async () => {
      await result.current.mutateAsync({ recordId: "r-1", splitTimes: [{ distance: 50, split_time: 30 }] });
    });

    expect(h.ctor).toHaveBeenCalledWith(sb.supabase);
    expect(api.replaceSplitTimes).toHaveBeenCalledWith("r-1", [{ distance: 50, split_time: 30 }]);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: recordKeys.lists() });
  });
});

// =============================================================================
// 取得系クエリ
// =============================================================================
describe("useRecordByIdQuery", () => {
  it("ID 指定で getRecordById の結果を返す", async () => {
    const sb = createSupabase();
    const record = createMockRecordWithDetails({ id: "r-5" });
    api.getRecordById.mockResolvedValue(record);

    const { result } = renderQueryHook(() => useRecordByIdQuery(sb.supabase, "r-5"));

    await waitFor(() => expect(result.current.data).toEqual(record));
    expect(h.ctor).toHaveBeenCalledWith(sb.supabase);
    expect(api.getRecordById).toHaveBeenCalledWith("r-5");
  });

  it("ID が空なら取得しない", async () => {
    const sb = createSupabase();

    const { result } = renderQueryHook(() =>
      useRecordByIdQuery(sb.supabase, "", { api: asApi(api) }),
    );
    await act(async () => {});

    expect(result.current.fetchStatus).toBe("idle");
    expect(api.getRecordById).not.toHaveBeenCalled();
  });
});

describe("useRecordsCountQuery / useBestTimesQuery (api 未指定)", () => {
  it("件数とベストタイムを既定 API から取得する", async () => {
    const sb = createSupabase();
    api.countRecords.mockResolvedValue(12);
    api.getBestTimes.mockResolvedValue([{ id: "b-1" }]);

    const { result: count } = renderQueryHook(() =>
      useRecordsCountQuery(sb.supabase, { startDate: "2025-01-01", styleId: 2 }),
    );
    const { result: best } = renderQueryHook(() => useBestTimesQuery(sb.supabase, { userId: "u-2" }));

    await waitFor(() => expect(count.current.data).toBe(12));
    await waitFor(() => expect(best.current.data).toEqual([{ id: "b-1" }]));
    expect(api.countRecords).toHaveBeenCalledWith("2025-01-01", undefined, 2);
    expect(api.getBestTimes).toHaveBeenCalledWith("u-2");
  });
});

describe("useListBestCandidatesQuery", () => {
  it("isRelaying / poolType を省略したら false / null で取得する", async () => {
    const sb = createSupabase();
    api.getListBestCandidates.mockResolvedValue({ all: [] });

    const { result } = renderQueryHook(() =>
      useListBestCandidatesQuery(sb.supabase, { userId: "u-1", styleId: 4 }),
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(h.ctor).toHaveBeenCalledWith(sb.supabase);
    expect(api.getListBestCandidates).toHaveBeenCalledWith("u-1", 4, false, null);
  });

  it("指定した isRelaying / poolType をそのまま渡す", async () => {
    const sb = createSupabase();
    api.getListBestCandidates.mockResolvedValue({ all: [] });

    const { result } = renderQueryHook(() =>
      useListBestCandidatesQuery(sb.supabase, {
        userId: "u-1",
        styleId: 4,
        isRelaying: true,
        poolType: 1,
        api: asApi(api),
      }),
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.getListBestCandidates).toHaveBeenCalledWith("u-1", 4, true, 1);
  });

  it.each([
    ["userId 無し", { styleId: 4 }],
    ["styleId 無し", { userId: "u-1" }],
    ["enabled=false", { userId: "u-1", styleId: 4, enabled: false }],
  ])("%s なら取得しない", async (_label, opts) => {
    const sb = createSupabase();

    const { result } = renderQueryHook(() =>
      useListBestCandidatesQuery(sb.supabase, { ...opts, api: asApi(api) }),
    );
    await act(async () => {});

    expect(result.current.fetchStatus).toBe("idle");
    expect(api.getListBestCandidates).not.toHaveBeenCalled();
  });
});

describe("useCompetitionInfoQuery", () => {
  it("大会のタイトル・日付・水路を CompetitionInfo に詰め替える", async () => {
    const sb = createSupabase({
      competitionRow: { title: "県大会", date: "2025-06-01", pool_type: 0 },
    });

    const { result } = renderQueryHook(() => useCompetitionInfoQuery(sb.supabase, "c-1"));

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    // pool_type=0 (短水路) は falsy でも undefined にしない
    expect(result.current.data).toEqual({ title: "県大会", date: "2025-06-01", poolType: 0 });
    expect(sb.selects).toEqual([{ table: "competitions", columns: "title, date, pool_type", id: "c-1" }]);
  });

  it("空文字・null の項目は undefined にする", async () => {
    const sb = createSupabase({ competitionRow: { title: "", date: null, pool_type: null } });

    const { result } = renderQueryHook(() => useCompetitionInfoQuery(sb.supabase, "c-1"));

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual({ title: undefined, date: undefined, poolType: undefined });
  });

  it.each([
    ["エラー", { competitionRow: { title: "x" }, competitionError: { message: "boom" } }],
    ["行が無い", { competitionRow: null }],
  ])("%s なら null を返す", async (_label, opts) => {
    const sb = createSupabase(opts);

    const { result } = renderQueryHook(() => useCompetitionInfoQuery(sb.supabase, "c-1"));

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toBeNull();
  });

  it("competitionId が未指定なら取得しない", async () => {
    const sb = createSupabase();

    const { result } = renderQueryHook(() => useCompetitionInfoQuery(sb.supabase, undefined));
    await act(async () => {});

    expect(result.current.fetchStatus).toBe("idle");
    expect(sb.from).not.toHaveBeenCalled();
  });
});
