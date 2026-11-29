// @vitest-environment jsdom
/**
 * useUserQuery / useUserProfileQuery の分岐 (useUser.test.tsx は正常系のみ)
 * - ログインしていなければ null を返し users を読まない
 * - users に行が無い (PGRST116) ときは既定のプロフィールを作って返す。作成に失敗したら null
 * - PGRST116 以外のエラーは投げる
 * - useUserQuery のリアルタイム購読: プロフィール/メンバーシップの変更で該当キーを invalidate し、
 *   userId の有無で teams のキー (teams(userId) / currentTeams) を切り替える
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, waitFor } from "@testing-library/react";
import { QueryClient } from "@tanstack/react-query";
import { createMockQueryBuilder, createMockSupabaseClient } from "../../../__mocks__/supabase";
import type { MockSupabaseClient } from "../../../__mocks__/types";
import { useUserProfileQuery, useUserQuery } from "../../../hooks/queries/user";
import { teamKeys, userKeys } from "../../../hooks/queries/keys";
import { renderQueryHook } from "../../utils/test-utils";

const profile = (id: string) => ({
  id,
  name: "テストユーザー",
  gender: 0,
  birthday: null,
  profile_image_path: null,
  bio: null,
  google_calendar_enabled: false,
  google_calendar_sync_practices: false,
  google_calendar_sync_competitions: false,
  ios_calendar_enabled: false,
  ios_calendar_sync_practices: true,
  ios_calendar_sync_competitions: true,
  onboarding_completed: false,
  created_at: "2025-01-01T00:00:00Z",
  updated_at: "2025-01-01T00:00:00Z",
});

type Res = { data: unknown; error: unknown };
type Builder = ReturnType<typeof createMockQueryBuilder>;

/** users の応答を呼ばれた順に返す。team_memberships は常に空 */
function clientWith(usersResponses: Array<Res | (() => never)>, authUserId: string | null = "me") {
  const client = createMockSupabaseClient();
  client.auth.getUser = vi.fn().mockResolvedValue({
    data: { user: authUserId ? { id: authUserId } : null },
    error: null,
  });
  const usersBuilders: Builder[] = [];
  client.from = vi.fn((table: string) => {
    if (table !== "users") return createMockQueryBuilder([], null);
    const res = usersResponses.shift() ?? { data: null, error: null };
    if (typeof res === "function") {
      const b = createMockQueryBuilder(null, null);
      b.single.mockImplementation(async () => res());
      usersBuilders.push(b);
      return b;
    }
    const b = createMockQueryBuilder(res.data, res.error);
    usersBuilders.push(b);
    return b;
  }) as unknown as typeof client.from;
  return { client, usersBuilders };
}

const NOT_FOUND = { code: "PGRST116", message: "no rows" };

let errorSpy: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  errorSpy.mockRestore();
});

describe("useUserProfileQuery", () => {
  it("ログインしていなければ null を返し、users を読まない", async () => {
    const { client } = clientWith([], null);
    const { result } = renderQueryHook(() => useUserProfileQuery(client));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toBeNull();
    expect(client.from).not.toHaveBeenCalledWith("users");
  });

  it("userId を渡せば getUser を呼ばずにその id で読む", async () => {
    const { client, usersBuilders } = clientWith([{ data: profile("u-9"), error: null }]);
    const { result } = renderQueryHook(() => useUserProfileQuery(client, "u-9"));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.id).toBe("u-9");
    expect(client.auth.getUser).not.toHaveBeenCalled();
    expect(usersBuilders[0]!.eq).toHaveBeenCalledWith("id", "u-9");
  });

  it("行が無い (PGRST116) なら既定のプロフィールを作って返す", async () => {
    const created = { ...profile("me"), name: "ユーザー" };
    const { client, usersBuilders } = clientWith([
      { data: null, error: NOT_FOUND },
      { data: created, error: null },
    ]);
    const { result } = renderQueryHook(() => useUserProfileQuery(client));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual(created);
    expect(usersBuilders[1]!.insert).toHaveBeenCalledWith(
      expect.objectContaining({ id: "me", name: "ユーザー", gender: 0, bio: "" }),
    );
  });

  it("既定のプロフィールの作成がエラーを返したら null", async () => {
    const { client } = clientWith([
      { data: null, error: NOT_FOUND },
      { data: null, error: { message: "insert denied" } },
    ]);
    const { result } = renderQueryHook(() => useUserProfileQuery(client, "me"));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toBeNull();
    expect(errorSpy).toHaveBeenCalledWith("Failed to create profile:", { message: "insert denied" });
  });

  it("既定のプロフィールの作成が例外を投げても null", async () => {
    const { client } = clientWith([
      { data: null, error: NOT_FOUND },
      () => {
        throw new Error("network down");
      },
    ]);
    const { result } = renderQueryHook(() => useUserProfileQuery(client, "me"));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toBeNull();
    expect(errorSpy).toHaveBeenCalledWith("Error creating profile:", expect.any(Error));
  });

  it("PGRST116 以外のエラーは投げ、プロフィールを作らない", async () => {
    const { client } = clientWith([{ data: null, error: { code: "42501", message: "denied" } }]);
    const { result } = renderQueryHook(() => useUserProfileQuery(client, "me"));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toMatchObject({ code: "42501" });
    expect(client.from).toHaveBeenCalledTimes(1);
  });
});

describe("useUserQuery", () => {
  const createClient = () =>
    new QueryClient({
      defaultOptions: {
        queries: { retry: false, gcTime: Infinity, staleTime: 0 },
        mutations: { retry: false },
      },
    });

  const channelsOf = (client: MockSupabaseClient) =>
    (client.channel as unknown as ReturnType<typeof vi.fn>).mock;

  it("ログインしていなければ profile は null で、購読もしない", async () => {
    const { client } = clientWith([], null);
    const { result } = renderQueryHook(() => useUserQuery(client));
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.profile).toBeNull();
    expect(client.channel).not.toHaveBeenCalled();
  });

  it("行が無い (PGRST116) なら既定のプロフィールを作って返す。PGRST116 以外は isError", async () => {
    const created = profile("me");
    const ok = clientWith([
      { data: null, error: NOT_FOUND },
      { data: created, error: null },
    ]);
    const { result } = renderQueryHook(() =>
      useUserQuery(ok.client, { userId: "me", enableRealtime: false }),
    );
    await waitFor(() => expect(result.current.profile).toEqual(created));

    const ng = clientWith([{ data: null, error: { code: "500", message: "x" } }]);
    const { result: r2 } = renderQueryHook(() =>
      useUserQuery(ng.client, { userId: "me", enableRealtime: false }),
    );
    await waitFor(() => expect(r2.current.isError).toBe(true));
    expect(r2.current.error).toMatchObject({ code: "500" });
  });

  it("enableRealtime=false なら購読しない", async () => {
    const { client } = clientWith([{ data: profile("me"), error: null }]);
    const { result } = renderQueryHook(() =>
      useUserQuery(client, { userId: "me", enableRealtime: false }),
    );
    await waitFor(() => expect(result.current.profile?.id).toBe("me"));
    expect(client.channel).not.toHaveBeenCalled();
  });

  it.each([
    ["userId あり", "me", userKeys.teams("me")],
    ["userId なし (現在のユーザー)", undefined, userKeys.currentTeams()],
  ])(
    "%s: プロフィール/メンバーシップの変更通知で該当キーを invalidate し、unmount で購読を外す",
    async (_l, userId, teamsKey) => {
      const { client } = clientWith([
        { data: profile("me"), error: null },
        { data: profile("me"), error: null },
        { data: profile("me"), error: null },
      ]);
      const queryClient = createClient();
      queryClient.setQueryData(teamsKey, []);
      queryClient.setQueryData(teamKeys.list(), []);
      queryClient.setQueryData(userKeys.profile("me"), profile("me"));
      queryClient.setQueryData(userKeys.currentProfile(), profile("me"));
      // 対象外のキーは invalidate されない
      const otherTeamsKey = userId ? userKeys.currentTeams() : userKeys.teams("me");
      queryClient.setQueryData(otherTeamsKey, []);

      const { result, unmount } = renderQueryHook(() => useUserQuery(client, { userId }), {
        queryClient,
      });
      await waitFor(() => expect(result.current.profile?.id).toBe("me"));
      await waitFor(() => expect(channelsOf(client).calls.length).toBeGreaterThanOrEqual(2));

      const names = channelsOf(client).calls.map((c) => c[0]);
      expect(names).toEqual(expect.arrayContaining(["user-profile-me", "user-teams-me"]));
      const channelFor = (name: string) => {
        const idx = channelsOf(client).calls.findIndex((c) => c[0] === name);
        return channelsOf(client).results[idx]!.value as { on: ReturnType<typeof vi.fn> };
      };
      const profileOn = channelFor("user-profile-me").on.mock.calls[0]!;
      const teamsOn = channelFor("user-teams-me").on.mock.calls[0]!;
      expect(profileOn[1]).toMatchObject({ table: "users", event: "UPDATE", filter: "id=eq.me" });
      expect(teamsOn[1]).toMatchObject({ table: "team_memberships", filter: "user_id=eq.me" });

      const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
      act(() => (teamsOn[2] as () => void)());
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: teamKeys.list() });
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: teamsKey });
      expect(invalidateSpy).not.toHaveBeenCalledWith({ queryKey: otherTeamsKey });

      invalidateSpy.mockClear();
      act(() => (profileOn[2] as () => void)());
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: userKeys.profile("me") });
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: userKeys.currentProfile() });

      unmount();
      expect(client.removeChannel).toHaveBeenCalledTimes(channelsOf(client).calls.length);
    },
  );

  it("refetch でプロフィールを取り直す", async () => {
    const { client } = clientWith([
      { data: profile("me"), error: null },
      { data: { ...profile("me"), name: "更新後" }, error: null },
    ]);
    const { result } = renderQueryHook(
      () => useUserQuery(client, { userId: "me", enableRealtime: false }),
      { queryClient: createClient() },
    );
    await waitFor(() => expect(result.current.profile?.name).toBe("テストユーザー"));
    await act(async () => {
      await result.current.refetch();
    });
    await waitFor(() => expect(result.current.profile?.name).toBe("更新後"));
  });
});
