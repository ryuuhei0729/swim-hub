// @vitest-environment jsdom
// =============================================================================
// hooks/queries/practices.ts の分岐テスト
// =============================================================================
// practices.test.ts / usePractices.test.tsx が正常系を見ているのに対し、ここでは
// - リアルタイム購読のキャッシュ反映 (既存更新 / 範囲内追加 / 範囲外無視 / 解除)
// - Google Calendar 同期の条件分岐 (設定 OFF / 同期失敗 / google_event_id の有無)
// - マイルストーン判定の呼び出し条件と失敗時の握りつぶし
// - api 未指定時に PracticeAPI を自前で組み立てる経路
// を検証する。
// =============================================================================
import { describe, expect, it, vi, beforeEach, afterEach, type MockInstance } from "vitest";
import { act, waitFor } from "@testing-library/react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createMockPractice, createMockPracticeWithLogs } from "../../../__mocks__/supabase";
import type { PracticeAPI } from "../../../api/practices";
import type { Practice, PracticeWithLogs } from "../../../types";
import {
  usePracticesQuery,
  usePracticesCountQuery,
  usePracticeByIdQuery,
  useCreatePracticeMutation,
  useUpdatePracticeMutation,
  useDeletePracticeMutation,
  useCreatePracticeLogMutation,
  useUpdatePracticeLogMutation,
  useDeletePracticeLogMutation,
  useCreatePracticeTimesMutation,
  useReplacePracticeTimesMutation,
  usePracticeTagsQuery,
  useCreatePracticeTagMutation,
  useUpdatePracticeTagMutation,
  useDeletePracticeTagMutation,
} from "../../../hooks/queries/practices";
import { practiceKeys } from "../../../hooks/queries/keys";
import { goalKeys } from "../../../hooks/queries/goals";
import { renderQueryHook } from "../../utils/test-utils";

const h = vi.hoisted(() => ({
  judge: vi.fn(),
  sync: vi.fn(),
  ctor: vi.fn(),
  // api 未指定時に `new PracticeAPI(supabase)` が返すインスタンス
  defaultApi: null as unknown,
}));

vi.mock("../../../api/practices", () => ({
  PracticeAPI: class {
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
  syncPracticeToGoogleCalendar: h.sync,
}));

const createApi = () => ({
  getPractices: vi.fn(),
  countPractices: vi.fn(),
  getPracticeById: vi.fn(),
  createPractice: vi.fn(),
  updatePractice: vi.fn(),
  deletePractice: vi.fn(),
  createPracticeLog: vi.fn(),
  updatePracticeLog: vi.fn(),
  deletePracticeLog: vi.fn(),
  createPracticeTimes: vi.fn(),
  replacePracticeTimes: vi.fn(),
  getPracticeTags: vi.fn(),
  createPracticeTag: vi.fn(),
  updatePracticeTag: vi.fn(),
  deletePracticeTag: vi.fn(),
  subscribeToPractices: vi.fn(),
});
type MockApi = ReturnType<typeof createApi>;

interface SupabaseOptions {
  /** undefined なら既定ユーザー (user-1)、null なら未ログイン */
  user?: { id: string } | null;
  getUserError?: Error;
  profile?: {
    google_calendar_enabled?: boolean;
    google_calendar_sync_practices?: boolean;
  } | null;
  existingEventId?: string | null;
  /** practices.select(google_event_id) が例外を投げる */
  eventIdLookupThrows?: boolean;
  /** undefined なら既定トークン、null ならセッション無し */
  session?: { access_token: string } | null;
}

const SYNC_ON = { google_calendar_enabled: true, google_calendar_sync_practices: true };

/**
 * テーブルごとの呼び出しを最小限に再現する Supabase モック。
 * 想定外のテーブルに触れたら即座に例外にして、テストの前提崩れを見逃さない。
 */
function createSupabase(opts: SupabaseOptions = {}) {
  const updates: { table: string; values: unknown; column: string; value: unknown }[] = [];
  const handlers: { table: string; filter?: string; cb: () => void }[] = [];
  const channelNames: string[] = [];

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
    if (table === "practices") {
      return {
        select: () => ({
          eq: () => ({
            single: async () => {
              if (opts.eventIdLookupThrows) throw new Error("lookup failed");
              return { data: { google_event_id: opts.existingEventId ?? null }, error: null };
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

  const channel = {
    on: vi.fn((_event: string, config: { table: string; filter?: string }, cb: () => void) => {
      handlers.push({ table: config.table, filter: config.filter, cb });
      return channel;
    }),
    subscribe: vi.fn(() => channel),
  };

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
    channel: vi.fn((name: string) => {
      channelNames.push(name);
      return channel;
    }),
    removeChannel: vi.fn(),
  };

  return {
    supabase: client as unknown as SupabaseClient,
    client,
    from,
    updates,
    handlers,
    channel,
    channelNames,
  };
}

const asApi = (api: MockApi) => api as unknown as PracticeAPI;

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
  vi.unstubAllEnvs();
});

// =============================================================================
// usePracticesQuery
// =============================================================================
describe("usePracticesQuery", () => {
  const range = { startDate: "2025-01-01", endDate: "2025-01-31" };

  it("api 未指定なら渡した supabase で PracticeAPI を組み立て、offset=(page-1)*pageSize で取得する", async () => {
    const { supabase } = createSupabase();
    api.getPractices.mockResolvedValue([]);

    const { result } = renderQueryHook(() =>
      usePracticesQuery(supabase, { ...range, page: 3, pageSize: 10, enableRealtime: false }),
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(h.ctor).toHaveBeenCalledWith(supabase);
    expect(api.getPractices).toHaveBeenCalledWith("2025-01-01", "2025-01-31", 10, 20);
  });

  describe("リアルタイム購読", () => {
    const setup = async (initial: PracticeWithLogs[]) => {
      const sb = createSupabase();
      const channelHandle = { name: "practices-channel" };
      api.getPractices.mockResolvedValue(initial);
      api.subscribeToPractices.mockReturnValue(channelHandle);

      const rendered = renderQueryHook(() =>
        usePracticesQuery(sb.supabase, { ...range, api: asApi(api) }),
      );
      await waitFor(() => expect(api.subscribeToPractices).toHaveBeenCalled());
      const [callback, userId] = api.subscribeToPractices.mock.calls[0] as [
        (p: Practice) => void,
        string,
      ];
      return { ...rendered, sb, callback, userId, channelHandle };
    };

    const listKey = practiceKeys.list({ ...range, page: 1, pageSize: 20 });

    it("ログインユーザーの id でフィルタして購読し、アンマウントで channel を外す", async () => {
      const { userId, unmount, sb, channelHandle } = await setup([createMockPracticeWithLogs()]);

      expect(userId).toBe("user-1");
      unmount();
      expect(sb.client.removeChannel).toHaveBeenCalledWith(channelHandle);
    });

    it("既存の練習の変更は practice_logs を保ったままフィールドだけ上書きする", async () => {
      const logs = [{ id: "log-1" }] as unknown as PracticeWithLogs["practice_logs"];
      const existing = createMockPracticeWithLogs({ id: "p-1", place: "旧プール", practice_logs: logs });
      const other = createMockPracticeWithLogs({ id: "p-2" });
      const { callback, queryClient } = await setup([existing, other] as PracticeWithLogs[]);

      act(() => {
        callback(createMockPractice({ id: "p-1", place: "新プール" }) as Practice);
      });

      const data = queryClient.getQueryData<PracticeWithLogs[]>(listKey)!;
      expect(data).toHaveLength(2);
      expect(data[0]).toMatchObject({ id: "p-1", place: "新プール" });
      expect(data[0]!.practice_logs).toBe(logs);
      expect(data[1]).toBe(other);
    });

    it.each([
      ["開始日ちょうど", "2025-01-01"],
      ["終了日ちょうど", "2025-01-31"],
    ])("範囲内 (%s) の新しい練習は先頭に追加する", async (_label, date) => {
      const existing = createMockPracticeWithLogs({ id: "p-1" });
      const { callback, queryClient } = await setup([existing] as PracticeWithLogs[]);

      act(() => {
        callback(createMockPractice({ id: "p-new", date }) as Practice);
      });

      const data = queryClient.getQueryData<PracticeWithLogs[]>(listKey)!;
      expect(data.map((p) => p.id)).toEqual(["p-new", "p-1"]);
    });

    it.each([
      ["開始日の前日", "2024-12-31"],
      ["終了日の翌日", "2025-02-01"],
    ])("範囲外 (%s) の新しい練習は追加しない", async (_label, date) => {
      const existing = createMockPracticeWithLogs({ id: "p-1" });
      const { callback, queryClient } = await setup([existing] as PracticeWithLogs[]);

      act(() => {
        callback(createMockPractice({ id: "p-new", date }) as Practice);
      });

      const data = queryClient.getQueryData<PracticeWithLogs[]>(listKey)!;
      expect(data.map((p) => p.id)).toEqual(["p-1"]);
    });

    it("一覧キャッシュが配列でない場合はそのまま残す", async () => {
      const { callback, queryClient } = await setup([createMockPracticeWithLogs()]);
      const otherKey = practiceKeys.list({ startDate: "x", endDate: "y" });
      const nonArray = { broken: true };
      // 観測者のいないキャッシュはテスト用 QueryClient (gcTime: 0) だと即 GC されるため残す
      queryClient.setQueryDefaults(otherKey, { gcTime: Infinity });
      queryClient.setQueryData(otherKey, nonArray);

      act(() => {
        callback(createMockPractice({ id: "p-new", date: "2025-01-10" }) as Practice);
      });

      expect(queryClient.getQueryData(otherKey)).toBe(nonArray);
    });

    it("未ログインなら購読しない", async () => {
      const sb = createSupabase({ user: null });
      api.getPractices.mockResolvedValue([createMockPracticeWithLogs()]);

      const { result, unmount } = renderQueryHook(() =>
        usePracticesQuery(sb.supabase, { ...range, api: asApi(api) }),
      );
      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      await waitFor(() => expect(sb.client.auth.getUser).toHaveBeenCalled());
      await act(async () => {});

      expect(api.subscribeToPractices).not.toHaveBeenCalled();
      unmount();
      expect(sb.client.removeChannel).not.toHaveBeenCalled();
    });

    it("getUser 解決前にアンマウントされたら購読を開始しない", async () => {
      const sb = createSupabase();
      let resolveUser!: (v: unknown) => void;
      sb.client.auth.getUser.mockImplementationOnce(
        () => new Promise((resolve) => (resolveUser = resolve)) as never,
      );
      api.getPractices.mockResolvedValue([createMockPracticeWithLogs()]);

      const { unmount } = renderQueryHook(() =>
        usePracticesQuery(sb.supabase, { ...range, api: asApi(api) }),
      );
      await waitFor(() => expect(sb.client.auth.getUser).toHaveBeenCalled());
      unmount();
      await act(async () => {
        resolveUser({ data: { user: { id: "user-1" } } });
      });

      expect(api.subscribeToPractices).not.toHaveBeenCalled();
    });
  });
});

// =============================================================================
// usePracticesCountQuery / usePracticeTagsQuery (api 未指定経路)
// =============================================================================
describe("api 未指定時の既定 PracticeAPI", () => {
  it("usePracticesCountQuery は指定期間で countPractices を呼ぶ", async () => {
    const { supabase } = createSupabase();
    api.countPractices.mockResolvedValue(7);

    const { result } = renderQueryHook(() =>
      usePracticesCountQuery(supabase, { startDate: "2025-02-01", endDate: "2025-02-28" }),
    );

    await waitFor(() => expect(result.current.data).toBe(7));
    expect(h.ctor).toHaveBeenCalledWith(supabase);
    expect(api.countPractices).toHaveBeenCalledWith("2025-02-01", "2025-02-28");
  });

  it("usePracticeTagsQuery は getPracticeTags の結果を返す", async () => {
    const { supabase } = createSupabase();
    const tags = [{ id: "t1", name: "A", color: "#000" }];
    api.getPracticeTags.mockResolvedValue(tags);

    const { result } = renderQueryHook(() => usePracticeTagsQuery(supabase));

    await waitFor(() => expect(result.current.data).toEqual(tags));
    expect(h.ctor).toHaveBeenCalledWith(supabase);
  });
});

// =============================================================================
// usePracticeByIdQuery
// =============================================================================
describe("usePracticeByIdQuery", () => {
  it("practices / practice_logs / practice_times の変更でいずれも詳細キャッシュを無効化し、アンマウントで外す", async () => {
    const sb = createSupabase();
    api.getPracticeById.mockResolvedValue(createMockPracticeWithLogs({ id: "p-9" }));

    const { queryClient, unmount } = renderQueryHook(() =>
      usePracticeByIdQuery(sb.supabase, "p-9", { api: asApi(api) }),
    );
    await waitFor(() => expect(sb.channel.subscribe).toHaveBeenCalled());

    expect(sb.channelNames).toEqual(["practice-detail-p-9"]);
    expect(sb.handlers.map((x) => [x.table, x.filter])).toEqual([
      ["practices", "id=eq.p-9"],
      ["practice_logs", "practice_id=eq.p-9"],
      ["practice_times", undefined],
    ]);

    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    for (const { cb } of sb.handlers) cb();
    expect(invalidate).toHaveBeenCalledTimes(3);
    for (const call of invalidate.mock.calls) {
      expect(call[0]).toEqual({ queryKey: practiceKeys.detail("p-9") });
    }

    unmount();
    expect(sb.client.removeChannel).toHaveBeenCalledWith(sb.channel);
  });

  it("practiceId が空なら取得も購読もしない", async () => {
    const sb = createSupabase();

    const { result } = renderQueryHook(() => usePracticeByIdQuery(sb.supabase, ""));
    await act(async () => {});

    expect(result.current.fetchStatus).toBe("idle");
    expect(api.getPracticeById).not.toHaveBeenCalled();
    expect(sb.client.channel).not.toHaveBeenCalled();
    expect(h.ctor).toHaveBeenCalledWith(sb.supabase);
  });

  it("データが null (存在しない練習) なら購読しない", async () => {
    const sb = createSupabase();
    api.getPracticeById.mockResolvedValue(null);

    const { result } = renderQueryHook(() =>
      usePracticeByIdQuery(sb.supabase, "p-x", { api: asApi(api) }),
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(sb.client.channel).not.toHaveBeenCalled();
  });
});

// =============================================================================
// useCreatePracticeMutation
// =============================================================================
describe("useCreatePracticeMutation", () => {
  const input = { date: "2025-01-15", place: "プール" } as never;

  it("同期 ON かつ同期成功なら、作成した練習に google_event_id を保存し、判定とゴール無効化を行う", async () => {
    const sb = createSupabase({ profile: SYNC_ON });
    const created = createMockPractice({ id: "p-new" });
    api.createPractice.mockResolvedValue(created);

    const { result, queryClient } = renderQueryHook(() => useCreatePracticeMutation(sb.supabase));
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");

    let returned: unknown;
    await act(async () => {
      returned = await result.current.mutateAsync(input);
    });

    expect(returned).toBe(created);
    expect(h.ctor).toHaveBeenCalledWith(sb.supabase);
    expect(h.sync).toHaveBeenCalledWith(created, "create", undefined, "token-1");
    expect(sb.updates).toEqual([
      { table: "practices", values: { google_event_id: "ev-new" }, column: "id", value: "p-new" },
    ]);
    await waitFor(() => expect(h.judge).toHaveBeenCalledWith("user-1"));
    await waitFor(() =>
      expect(invalidate).toHaveBeenCalledWith({ queryKey: goalKeys.all }),
    );
    expect(invalidate).toHaveBeenCalledWith({ queryKey: practiceKeys.lists() });
  });

  it.each([
    ["同期失敗", { success: false, googleEventId: "ev-x" }],
    ["成功だが event id 無し", { success: true }],
  ])("%s なら google_event_id を保存しない", async (_label, syncResult) => {
    const sb = createSupabase({ profile: SYNC_ON, session: null });
    api.createPractice.mockResolvedValue(createMockPractice({ id: "p-new" }));
    h.sync.mockResolvedValue(syncResult);

    const { result } = renderQueryHook(() =>
      useCreatePracticeMutation(sb.supabase, asApi(api)),
    );
    await act(async () => {
      await result.current.mutateAsync(input);
    });

    // セッションが無ければ access token は undefined で渡す
    expect(h.sync).toHaveBeenCalledWith(expect.anything(), "create", undefined, undefined);
    expect(sb.updates).toEqual([]);
  });

  it.each([
    ["カレンダー連携 OFF", { google_calendar_enabled: false, google_calendar_sync_practices: true }],
    ["練習の同期 OFF", { google_calendar_enabled: true, google_calendar_sync_practices: false }],
    ["プロフィール無し", null],
  ])("%s なら同期しない", async (_label, profile) => {
    const sb = createSupabase({ profile });
    api.createPractice.mockResolvedValue(createMockPractice());

    const { result } = renderQueryHook(() =>
      useCreatePracticeMutation(sb.supabase, asApi(api)),
    );
    await act(async () => {
      await result.current.mutateAsync(input);
    });

    expect(h.sync).not.toHaveBeenCalled();
  });

  it("未ログインなら同期設定もマイルストーン判定も見ない", async () => {
    const sb = createSupabase({ user: null, profile: SYNC_ON });
    api.createPractice.mockResolvedValue(createMockPractice());

    const { result } = renderQueryHook(() =>
      useCreatePracticeMutation(sb.supabase, asApi(api)),
    );
    await act(async () => {
      await result.current.mutateAsync(input);
    });

    expect(sb.from).not.toHaveBeenCalled();
    expect(h.sync).not.toHaveBeenCalled();
    expect(h.judge).not.toHaveBeenCalled();
  });

  it("同期チェックや判定が例外を投げても作成自体は成功し、開発環境ではログに出す", async () => {
    const sb = createSupabase({ getUserError: new Error("auth down") });
    const created = createMockPractice();
    api.createPractice.mockResolvedValue(created);

    const { result } = renderQueryHook(() =>
      useCreatePracticeMutation(sb.supabase, asApi(api)),
    );
    let returned: unknown;
    await act(async () => {
      returned = await result.current.mutateAsync(input);
    });

    expect(returned).toBe(created);
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    const messages = consoleError.mock.calls.map((c) => c[0]);
    expect(messages).toContain("Google Calendar同期チェックエラー:");
    await waitFor(() =>
      expect(consoleError.mock.calls.map((c) => c[0])).toContain(
        "マイルストーンステータス更新エラー:",
      ),
    );
  });

  it("本番環境では握りつぶした例外をログに出さない", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const sb = createSupabase({ getUserError: new Error("auth down") });
    api.createPractice.mockResolvedValue(createMockPractice());

    const { result } = renderQueryHook(() =>
      useCreatePracticeMutation(sb.supabase, asApi(api)),
    );
    await act(async () => {
      await result.current.mutateAsync(input);
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    await act(async () => {});

    expect(consoleError).not.toHaveBeenCalled();
  });

  it("作成 API が失敗したら同期もキャッシュ無効化もしない", async () => {
    const sb = createSupabase({ profile: SYNC_ON });
    api.createPractice.mockRejectedValue(new Error("insert failed"));

    const { result, queryClient } = renderQueryHook(() =>
      useCreatePracticeMutation(sb.supabase, asApi(api)),
    );
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");

    await act(async () => {
      await expect(result.current.mutateAsync(input)).rejects.toThrow("insert failed");
    });

    expect(h.sync).not.toHaveBeenCalled();
    expect(invalidate).not.toHaveBeenCalled();
  });
});

// =============================================================================
// useUpdatePracticeMutation
// =============================================================================
describe("useUpdatePracticeMutation", () => {
  it("既存の google_event_id で update 同期し、新しい id を保存する", async () => {
    const sb = createSupabase({ profile: SYNC_ON, existingEventId: "ev-old" });
    const updated = createMockPractice({ id: "p-1", place: "新" });
    api.updatePractice.mockResolvedValue(updated);

    const { result } = renderQueryHook(() => useUpdatePracticeMutation(sb.supabase));
    await act(async () => {
      await result.current.mutateAsync({ id: "p-1", updates: { place: "新" } });
    });

    expect(h.ctor).toHaveBeenCalledWith(sb.supabase);
    expect(h.sync).toHaveBeenCalledWith(updated, "update", "ev-old", "token-1");
    expect(sb.updates).toEqual([
      { table: "practices", values: { google_event_id: "ev-new" }, column: "id", value: "p-1" },
    ]);
  });

  it("google_event_id が無ければ undefined で同期し、同期失敗なら保存しない", async () => {
    const sb = createSupabase({ profile: SYNC_ON, existingEventId: null, session: null });
    api.updatePractice.mockResolvedValue(createMockPractice());
    h.sync.mockResolvedValue({ success: false });

    const { result } = renderQueryHook(() =>
      useUpdatePracticeMutation(sb.supabase, asApi(api)),
    );
    await act(async () => {
      await result.current.mutateAsync({ id: "p-1", updates: {} });
    });

    expect(h.sync).toHaveBeenCalledWith(expect.anything(), "update", undefined, undefined);
    expect(sb.updates).toEqual([]);
  });

  it("google_event_id の取得が失敗しても更新は続行し、ログに残す", async () => {
    const sb = createSupabase({ eventIdLookupThrows: true, profile: SYNC_ON });
    api.updatePractice.mockResolvedValue(createMockPractice());

    const { result } = renderQueryHook(() =>
      useUpdatePracticeMutation(sb.supabase, asApi(api)),
    );
    await act(async () => {
      await result.current.mutateAsync({ id: "p-1", updates: {} });
    });

    expect(api.updatePractice).toHaveBeenCalledWith("p-1", {});
    expect(consoleError.mock.calls.map((c) => c[0])).toContain("google_event_id取得エラー:");
    expect(h.sync).toHaveBeenCalledWith(expect.anything(), "update", undefined, "token-1");
  });

  it("同期設定 OFF なら同期しない / 同期チェックの例外は握りつぶす", async () => {
    const off = createSupabase({ profile: { google_calendar_enabled: false } });
    api.updatePractice.mockResolvedValue(createMockPractice());
    const { result } = renderQueryHook(() => useUpdatePracticeMutation(off.supabase, asApi(api)));
    await act(async () => {
      await result.current.mutateAsync({ id: "p-1", updates: {} });
    });
    expect(h.sync).not.toHaveBeenCalled();

    const broken = createSupabase({ getUserError: new Error("auth down") });
    const { result: r2 } = renderQueryHook(() =>
      useUpdatePracticeMutation(broken.supabase, asApi(api)),
    );
    await act(async () => {
      await r2.current.mutateAsync({ id: "p-1", updates: {} });
    });
    expect(r2.current.isError).toBe(false);
    expect(consoleError.mock.calls.map((c) => c[0])).toContain("Google Calendar同期チェックエラー:");
  });

  it("未ログインなら同期設定を見に行かない", async () => {
    const sb = createSupabase({ user: null });
    api.updatePractice.mockResolvedValue(createMockPractice());

    const { result } = renderQueryHook(() => useUpdatePracticeMutation(sb.supabase, asApi(api)));
    await act(async () => {
      await result.current.mutateAsync({ id: "p-1", updates: {} });
    });

    expect(sb.from.mock.calls.map((c) => c[0])).toEqual(["practices"]);
  });

  it("成功時は一覧キャッシュの該当練習だけ差し替え、practice_logs は保持する", async () => {
    const sb = createSupabase();
    const logs = [{ id: "log-1" }] as unknown as PracticeWithLogs["practice_logs"];
    const target = createMockPracticeWithLogs({ id: "p-1", place: "旧", practice_logs: logs });
    const other = createMockPracticeWithLogs({ id: "p-2", place: "他" });
    api.updatePractice.mockResolvedValue(createMockPractice({ id: "p-1", place: "新" }));

    const { result, queryClient } = renderQueryHook(() =>
      useUpdatePracticeMutation(sb.supabase, asApi(api)),
    );
    const key = practiceKeys.list({ startDate: "a", endDate: "b" });
    // 観測者のいないキャッシュはテスト用 QueryClient (gcTime: 0) だと即 GC されるため残す
    queryClient.setQueryDefaults(key, { gcTime: Infinity });
    queryClient.setQueryData(key, [target, other]);

    await act(async () => {
      await result.current.mutateAsync({ id: "p-1", updates: { place: "新" } });
    });

    const data = queryClient.getQueryData<PracticeWithLogs[]>(key)!;
    expect(data[0]).toMatchObject({ id: "p-1", place: "新" });
    expect(data[0]!.practice_logs).toBe(logs);
    expect(data[1]).toBe(other);
  });
});

// =============================================================================
// useDeletePracticeMutation
// =============================================================================
describe("useDeletePracticeMutation", () => {
  it("自分の練習で同期 ON かつ google_event_id があれば delete 同期し、一覧を無効化する", async () => {
    const sb = createSupabase({ profile: SYNC_ON, existingEventId: "ev-1" });
    const practice = createMockPractice({ id: "p-1", user_id: "user-1" });
    api.getPracticeById.mockResolvedValue(practice);
    api.deletePractice.mockResolvedValue(undefined);

    const { result, queryClient } = renderQueryHook(() => useDeletePracticeMutation(sb.supabase));
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    await act(async () => {
      await result.current.mutateAsync("p-1");
    });

    expect(h.ctor).toHaveBeenCalledWith(sb.supabase);
    expect(h.sync).toHaveBeenCalledWith(practice, "delete", "ev-1", "token-1");
    expect(invalidate).toHaveBeenCalledWith({ queryKey: practiceKeys.lists() });
  });

  it("google_event_id が無ければ同期しない", async () => {
    const sb = createSupabase({ profile: SYNC_ON, existingEventId: null });
    api.getPracticeById.mockResolvedValue(createMockPractice({ user_id: "user-1" }));

    const { result } = renderQueryHook(() => useDeletePracticeMutation(sb.supabase, asApi(api)));
    await act(async () => {
      await result.current.mutateAsync("p-1");
    });

    expect(api.deletePractice).toHaveBeenCalledWith("p-1");
    expect(h.sync).not.toHaveBeenCalled();
  });

  it("同期設定 OFF なら同期しない", async () => {
    const sb = createSupabase({
      profile: { google_calendar_enabled: true, google_calendar_sync_practices: false },
      existingEventId: "ev-1",
    });
    api.getPracticeById.mockResolvedValue(createMockPractice({ user_id: "user-1" }));

    const { result } = renderQueryHook(() => useDeletePracticeMutation(sb.supabase, asApi(api)));
    await act(async () => {
      await result.current.mutateAsync("p-1");
    });

    expect(h.sync).not.toHaveBeenCalled();
  });

  it("未ログインなら所有者判定で弾き、プロフィールも見ない", async () => {
    const sb = createSupabase({ user: null, profile: SYNC_ON, existingEventId: "ev-1" });
    api.getPracticeById.mockResolvedValue(createMockPractice({ user_id: "user-1" }));

    const { result } = renderQueryHook(() => useDeletePracticeMutation(sb.supabase, asApi(api)));
    await act(async () => {
      await result.current.mutateAsync("p-1");
    });

    expect(sb.from.mock.calls.map((c) => c[0])).not.toContain("users");
    expect(h.sync).not.toHaveBeenCalled();
  });

  it("練習の事前取得が失敗しても削除は続行し、同期はしない", async () => {
    const sb = createSupabase({ profile: SYNC_ON, existingEventId: "ev-1" });
    api.getPracticeById.mockRejectedValue(new Error("not found"));

    const { result } = renderQueryHook(() => useDeletePracticeMutation(sb.supabase, asApi(api)));
    await act(async () => {
      await result.current.mutateAsync("p-1");
    });

    expect(api.deletePractice).toHaveBeenCalledWith("p-1");
    expect(sb.client.auth.getUser).not.toHaveBeenCalled();
    expect(h.sync).not.toHaveBeenCalled();
  });

  it("同期処理の例外は握りつぶして削除を成功させる", async () => {
    const sb = createSupabase({ profile: SYNC_ON, existingEventId: "ev-1" });
    api.getPracticeById.mockResolvedValue(createMockPractice({ user_id: "user-1" }));
    h.sync.mockRejectedValue(new Error("calendar down"));

    const { result } = renderQueryHook(() => useDeletePracticeMutation(sb.supabase, asApi(api)));
    await act(async () => {
      await result.current.mutateAsync("p-1");
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(consoleError.mock.calls.map((c) => c[0])).toContain("Google Calendar同期チェックエラー:");
  });

  it("削除 API が失敗したら同期もキャッシュ無効化もしない", async () => {
    const sb = createSupabase({ profile: SYNC_ON, existingEventId: "ev-1" });
    api.getPracticeById.mockResolvedValue(createMockPractice({ user_id: "user-1" }));
    api.deletePractice.mockRejectedValue(new Error("delete failed"));

    const { result, queryClient } = renderQueryHook(() =>
      useDeletePracticeMutation(sb.supabase, asApi(api)),
    );
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    await act(async () => {
      await expect(result.current.mutateAsync("p-1")).rejects.toThrow("delete failed");
    });

    expect(h.sync).not.toHaveBeenCalled();
    expect(invalidate).not.toHaveBeenCalled();
  });
});

// =============================================================================
// マイルストーン判定を行うミューテーション共通の分岐
// =============================================================================
type JudgingCase = {
  name: string;
  useHook: (sb: SupabaseClient, a?: PracticeAPI) => { mutateAsync: (v: never) => Promise<unknown> };
  variables: unknown;
  apiMethod: keyof MockApi;
  expectedArgs: unknown[];
};

const judgingCases: JudgingCase[] = [
  {
    name: "useCreatePracticeLogMutation",
    useHook: (sb, a) => useCreatePracticeLogMutation(sb, a) as never,
    variables: { practice_id: "p-1", style: "Fr", distance: 50, user_id: "member-1" },
    apiMethod: "createPracticeLog",
    expectedArgs: [{ practice_id: "p-1", style: "Fr", distance: 50, user_id: "member-1" }],
  },
  {
    name: "useUpdatePracticeLogMutation",
    useHook: (sb, a) => useUpdatePracticeLogMutation(sb, a) as never,
    variables: { id: "log-1", updates: { distance: 100 } },
    apiMethod: "updatePracticeLog",
    expectedArgs: ["log-1", { distance: 100 }],
  },
  {
    name: "useCreatePracticeTimesMutation",
    useHook: (sb, a) => useCreatePracticeTimesMutation(sb, a) as never,
    variables: [{ practice_log_id: "log-1", user_id: "user-1", rep_number: 1, set_number: 1, time: 30 }],
    apiMethod: "createPracticeTimes",
    expectedArgs: [
      [{ practice_log_id: "log-1", user_id: "user-1", rep_number: 1, set_number: 1, time: 30 }],
    ],
  },
  {
    name: "useReplacePracticeTimesMutation",
    useHook: (sb, a) => useReplacePracticeTimesMutation(sb, a) as never,
    variables: { practiceLogId: "log-1", times: [{ rep_number: 1, set_number: 1, time: 31 }], userId: "member-1" },
    apiMethod: "replacePracticeTimes",
    expectedArgs: ["log-1", [{ rep_number: 1, set_number: 1, time: 31 }], "member-1"],
  },
];

describe.each(judgingCases)("$name", ({ useHook, variables, apiMethod, expectedArgs }) => {
  it("api 未指定でも既定 API に引数を渡し、一覧を無効化してログインユーザーで判定・ゴール無効化する", async () => {
    const sb = createSupabase();
    api[apiMethod].mockResolvedValue({ id: "x" });

    const { result, queryClient } = renderQueryHook(() => useHook(sb.supabase));
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    await act(async () => {
      await result.current.mutateAsync(variables as never);
    });

    expect(h.ctor).toHaveBeenCalledWith(sb.supabase);
    expect(api[apiMethod]).toHaveBeenCalledWith(...expectedArgs);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: practiceKeys.lists() });
    await waitFor(() => expect(h.judge).toHaveBeenCalledWith("user-1"));
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: goalKeys.all }));
  });

  it("未ログインなら判定しない", async () => {
    const sb = createSupabase({ user: null });
    api[apiMethod].mockResolvedValue({ id: "x" });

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
    api[apiMethod].mockResolvedValue({ id: "x" });
    h.judge.mockRejectedValue(new Error("judge failed"));

    const { result, queryClient } = renderQueryHook(() => useHook(sb.supabase, asApi(api)));
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    await act(async () => {
      await result.current.mutateAsync(variables as never);
    });

    await waitFor(() =>
      expect(consoleError.mock.calls.map((c) => c[0])).toContain(
        "マイルストーンステータス更新エラー:",
      ),
    );
    expect(invalidate).not.toHaveBeenCalledWith({ queryKey: goalKeys.all });
  });

  it("本番環境では判定失敗をログに出さない", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const sb = createSupabase();
    api[apiMethod].mockResolvedValue({ id: "x" });
    h.judge.mockRejectedValue(new Error("judge failed"));

    const { result } = renderQueryHook(() => useHook(sb.supabase, asApi(api)));
    await act(async () => {
      await result.current.mutateAsync(variables as never);
    });
    await waitFor(() => expect(h.judge).toHaveBeenCalled());
    await act(async () => {});

    expect(consoleError).not.toHaveBeenCalled();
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

// =============================================================================
// useDeletePracticeLogMutation
// =============================================================================
describe("useDeletePracticeLogMutation", () => {
  it("ログを削除して一覧を無効化する (判定は行わない)", async () => {
    const sb = createSupabase();
    api.deletePracticeLog.mockResolvedValue(undefined);

    const { result, queryClient } = renderQueryHook(() => useDeletePracticeLogMutation(sb.supabase));
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    await act(async () => {
      await result.current.mutateAsync("log-1");
    });

    expect(h.ctor).toHaveBeenCalledWith(sb.supabase);
    expect(api.deletePracticeLog).toHaveBeenCalledWith("log-1");
    expect(invalidate).toHaveBeenCalledWith({ queryKey: practiceKeys.lists() });
    expect(h.judge).not.toHaveBeenCalled();
  });

  it("削除失敗時はエラーを返し一覧を無効化しない", async () => {
    const sb = createSupabase();
    api.deletePracticeLog.mockRejectedValue(new Error("delete failed"));

    const { result, queryClient } = renderQueryHook(() =>
      useDeletePracticeLogMutation(sb.supabase, asApi(api)),
    );
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    await act(async () => {
      await expect(result.current.mutateAsync("log-1")).rejects.toThrow("delete failed");
    });

    expect(invalidate).not.toHaveBeenCalled();
  });
});

// =============================================================================
// 練習タグのミューテーション
// =============================================================================
type TagCase = {
  name: string;
  useHook: (sb: SupabaseClient, a?: PracticeAPI) => { mutateAsync: (v: never) => Promise<unknown> };
  variables: unknown;
  apiMethod: keyof MockApi;
  expectedArgs: unknown[];
};

const tagCases: TagCase[] = [
  {
    name: "useCreatePracticeTagMutation",
    useHook: (sb, a) => useCreatePracticeTagMutation(sb, a) as never,
    variables: { name: "スプリント", color: "#ff0000" },
    apiMethod: "createPracticeTag",
    expectedArgs: ["スプリント", "#ff0000"],
  },
  {
    name: "useUpdatePracticeTagMutation",
    useHook: (sb, a) => useUpdatePracticeTagMutation(sb, a) as never,
    variables: { id: "tag-1", name: "持久", color: "#00ff00" },
    apiMethod: "updatePracticeTag",
    expectedArgs: ["tag-1", "持久", "#00ff00"],
  },
  {
    name: "useDeletePracticeTagMutation",
    useHook: (sb, a) => useDeletePracticeTagMutation(sb, a) as never,
    variables: "tag-1",
    apiMethod: "deletePracticeTag",
    expectedArgs: ["tag-1"],
  },
];

describe.each(tagCases)("$name", ({ useHook, variables, apiMethod, expectedArgs }) => {
  it("既定 API に引数を渡し、タグ一覧だけを無効化する", async () => {
    const sb = createSupabase();
    api[apiMethod].mockResolvedValue(undefined);

    const { result, queryClient } = renderQueryHook(() => useHook(sb.supabase));
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    await act(async () => {
      await result.current.mutateAsync(variables as never);
    });

    expect(h.ctor).toHaveBeenCalledWith(sb.supabase);
    expect(api[apiMethod]).toHaveBeenCalledWith(...expectedArgs);
    expect(invalidate.mock.calls).toEqual([[{ queryKey: practiceKeys.tags() }]]);
  });

  it("失敗時はエラーを返しタグ一覧を無効化しない", async () => {
    const sb = createSupabase();
    api[apiMethod].mockRejectedValue(new Error("tag failed"));

    const { result, queryClient } = renderQueryHook(() => useHook(sb.supabase, asApi(api)));
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    await act(async () => {
      await expect(result.current.mutateAsync(variables as never)).rejects.toThrow("tag failed");
    });

    expect(h.ctor).not.toHaveBeenCalled();
    expect(invalidate).not.toHaveBeenCalled();
  });
});
