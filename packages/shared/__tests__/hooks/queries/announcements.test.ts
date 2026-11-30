// @vitest-environment jsdom
/**
 * チームお知らせのクエリ/ミューテーション (useTeamAnnouncementsQuery / useTeamAnnouncementQuery /
 * useCreate/Update/DeleteTeamAnnouncementMutation)
 * - 一覧は viewOnly を queryKey に含めて取得し、teamId が無ければ取得しない
 * - リアルタイム購読は enableRealtime かつデータ取得後のみ。変更通知で同じ teamId の一覧だけ invalidate する
 * - 作成/更新/削除は viewOnly 違いを含む同じ teamId の一覧キャッシュを書き換え、他チームの一覧は触らない
 */
import { describe, expect, it, vi } from "vitest";
import { act, waitFor } from "@testing-library/react";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { TeamAnnouncementsAPI } from "../../../api/teams";
import {
  useCreateTeamAnnouncementMutation,
  useDeleteTeamAnnouncementMutation,
  useTeamAnnouncementQuery,
  useTeamAnnouncementsQuery,
  useUpdateTeamAnnouncementMutation,
} from "../../../hooks/queries/announcements";
import { announcementKeys } from "../../../hooks/queries/keys";
import { createMockSupabaseClient } from "../../../__mocks__/supabase";
import { QueryClient } from "@tanstack/react-query";
import { renderQueryHook } from "../../utils/test-utils";
import type { TeamAnnouncement } from "../../../types";

/**
 * 共有の createTestQueryClient() は gcTime: 0 で、observer の無い setQueryData() のシードが即 GC される。
 * キャッシュの中身を検証するため gcTime を無効化した client を使う
 */
const createClient = () =>
  new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity, staleTime: 0 },
      mutations: { retry: false },
    },
  });

function announcement(id: string, teamId: string, title = id): TeamAnnouncement {
  return {
    id,
    team_id: teamId,
    title,
    content: "",
    created_by: "user-1",
    is_published: true,
    start_at: null,
    end_at: null,
    created_at: "2026-11-01T00:00:00Z",
    updated_at: "2026-11-01T00:00:00Z",
  };
}

function fakeApi() {
  const list = vi.fn(async (teamId: string, _viewOnly?: boolean) => [
    announcement(`${teamId}-a`, teamId),
  ]);
  const get = vi.fn(async (teamId: string, id: string) => announcement(id, teamId));
  const create = vi.fn(async (input: { team_id: string; title: string }) =>
    announcement("new", input.team_id, input.title),
  );
  const update = vi.fn(async (id: string, input: { title?: string }) =>
    announcement(id, "team-1", input.title),
  );
  const remove = vi.fn(async (_id: string) => undefined);
  return {
    list,
    get,
    create,
    update,
    remove,
    api: { list, get, create, update, remove } as unknown as TeamAnnouncementsAPI,
  };
}

type Channel = {
  on: ReturnType<typeof vi.fn>;
  subscribe: ReturnType<typeof vi.fn>;
};

function realtimeClient() {
  const client = createMockSupabaseClient();
  const channelFn = client.channel as unknown as ReturnType<typeof vi.fn>;
  const lastChannel = (): Channel => channelFn.mock.results.at(-1)!.value as Channel;
  return { client, supabase: client as unknown as SupabaseClient, channelFn, lastChannel };
}

describe("useTeamAnnouncementsQuery", () => {
  it("viewOnly を queryKey と API 引数に渡して取得する (既定は viewOnly=false)", async () => {
    const { list, api } = fakeApi();
    const { supabase } = realtimeClient();
    const { result, queryClient } = renderQueryHook(() =>
      useTeamAnnouncementsQuery(supabase, { teamId: "team-1", api, enableRealtime: false }),
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(list).toHaveBeenCalledWith("team-1", false);
    expect(queryClient.getQueryData(announcementKeys.list("team-1", false))).toHaveLength(1);
    expect(queryClient.getQueryData(announcementKeys.list("team-1", true))).toBeUndefined();
  });

  it("teamId が空なら取得もリアルタイム購読もしない", async () => {
    const { list, api } = fakeApi();
    const { supabase, channelFn } = realtimeClient();
    const { result } = renderQueryHook(() =>
      useTeamAnnouncementsQuery(supabase, { teamId: "", api }),
    );
    expect(result.current.fetchStatus).toBe("idle");
    expect(list).not.toHaveBeenCalled();
    expect(channelFn).not.toHaveBeenCalled();
  });

  it("enableRealtime=false なら購読しない", async () => {
    const { api } = fakeApi();
    const { supabase, channelFn } = realtimeClient();
    const { result } = renderQueryHook(() =>
      useTeamAnnouncementsQuery(supabase, { teamId: "team-1", api, enableRealtime: false }),
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(channelFn).not.toHaveBeenCalled();
  });

  it("データ取得後に team_id で絞った購読を張り、変更通知で同じ teamId の一覧 (viewOnly 両方) だけ invalidate し、unmount で外す", async () => {
    const { list, api } = fakeApi();
    const { client, supabase, channelFn, lastChannel } = realtimeClient();
    const queryClient = createClient();
    // 別チームの一覧・同チームの viewOnly 違いの一覧を事前にキャッシュしておく
    queryClient.setQueryData(announcementKeys.list("team-2", false), []);
    queryClient.setQueryData(announcementKeys.list("team-1", true), []);

    const { result, unmount } = renderQueryHook(
      () => useTeamAnnouncementsQuery(supabase, { teamId: "team-1", api }),
      { queryClient },
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    await waitFor(() => expect(channelFn).toHaveBeenCalledWith("team-announcements-team-1"));

    const channel = lastChannel();
    const [event, filter, handler] = channel.on.mock.calls[0] as [
      string,
      Record<string, string>,
      () => void,
    ];
    expect(event).toBe("postgres_changes");
    expect(filter).toMatchObject({ table: "announcements", filter: "team_id=eq.team-1" });
    expect(channel.subscribe).toHaveBeenCalled();

    const callsBefore = list.mock.calls.length;
    act(() => handler());
    await waitFor(() =>
      expect(queryClient.getQueryState(announcementKeys.list("team-1", true))?.isInvalidated).toBe(
        true,
      ),
    );
    expect(queryClient.getQueryState(announcementKeys.list("team-2", false))?.isInvalidated).toBe(
      false,
    );
    // 表示中の一覧 (viewOnly=false) は取り直される
    await waitFor(() => expect(list.mock.calls.length).toBeGreaterThan(callsBefore));

    unmount();
    expect(client.removeChannel).toHaveBeenCalledWith(channel);
  });

  it("api を渡さなければ supabase から TeamAnnouncementsAPI を作って取得する", async () => {
    const { client, supabase } = realtimeClient();
    const { result } = renderQueryHook(() =>
      useTeamAnnouncementsQuery(supabase, { teamId: "team-1", enableRealtime: false }),
    );
    await waitFor(() => expect(result.current.isFetched).toBe(true));
    expect(client.from).toHaveBeenCalledWith("announcements");
  });
});

describe("useTeamAnnouncementQuery", () => {
  it("teamId と id がそろったときだけ api.get で取得し detail キーに入れる", async () => {
    const { get, api } = fakeApi();
    const { supabase } = realtimeClient();
    const { result, queryClient } = renderQueryHook(() =>
      useTeamAnnouncementQuery(supabase, "team-1", "a-1", { api }),
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(get).toHaveBeenCalledWith("team-1", "a-1");
    expect(queryClient.getQueryData(announcementKeys.detail("team-1", "a-1"))).toMatchObject({
      id: "a-1",
    });
  });

  it.each([
    ["teamId が空", "", "a-1"],
    ["id が空", "team-1", ""],
  ])("%s なら取得しない", (_label, teamId, id) => {
    const { get, api } = fakeApi();
    const { supabase } = realtimeClient();
    const { result } = renderQueryHook(() =>
      useTeamAnnouncementQuery(supabase, teamId, id, { api }),
    );
    expect(result.current.fetchStatus).toBe("idle");
    expect(get).not.toHaveBeenCalled();
  });

  it("initialData があればそれを返す", () => {
    const { api } = fakeApi();
    const { supabase } = realtimeClient();
    const initial = announcement("a-1", "team-1", "初期値");
    const { result } = renderQueryHook(() =>
      useTeamAnnouncementQuery(supabase, "team-1", "a-1", { api, initialData: initial }),
    );
    expect(result.current.data?.title).toBe("初期値");
  });
});

describe("useCreateTeamAnnouncementMutation", () => {
  it("同じ teamId の一覧 (viewOnly 両方) の先頭に追加し、他チームの一覧は変えない", async () => {
    const { create, api } = fakeApi();
    const { supabase } = realtimeClient();
    const queryClient = createClient();
    const existing = announcement("old", "team-1");
    queryClient.setQueryData(announcementKeys.list("team-1", false), [existing]);
    queryClient.setQueryData(announcementKeys.list("team-1", true), [existing]);
    queryClient.setQueryData(announcementKeys.list("team-2", false), [
      announcement("x", "team-2"),
    ]);

    const { result } = renderQueryHook(() => useCreateTeamAnnouncementMutation(supabase, api), {
      queryClient,
    });
    await act(async () => {
      await result.current.mutateAsync({ team_id: "team-1", title: "新着" } as never);
    });

    expect(create).toHaveBeenCalledWith({ team_id: "team-1", title: "新着" });
    for (const viewOnly of [false, true]) {
      const list = queryClient.getQueryData<TeamAnnouncement[]>(
        announcementKeys.list("team-1", viewOnly),
      );
      expect(list?.map((a) => a.id)).toEqual(["new", "old"]);
    }
    expect(
      queryClient
        .getQueryData<TeamAnnouncement[]>(announcementKeys.list("team-2", false))
        ?.map((a) => a.id),
    ).toEqual(["x"]);
  });

  it("一覧キャッシュが配列でなければ新しいお知らせだけの配列にする", async () => {
    const { api } = fakeApi();
    const { supabase } = realtimeClient();
    const queryClient = createClient();
    queryClient.setQueryData(announcementKeys.list("team-1", false), { broken: true });

    const { result } = renderQueryHook(() => useCreateTeamAnnouncementMutation(supabase, api), {
      queryClient,
    });
    await act(async () => {
      await result.current.mutateAsync({ team_id: "team-1", title: "新着" } as never);
    });
    expect(
      queryClient
        .getQueryData<TeamAnnouncement[]>(announcementKeys.list("team-1", false))
        ?.map((a) => a.id),
    ).toEqual(["new"]);
  });

  it("API が失敗したらキャッシュを変えずエラーにする", async () => {
    const { create, api } = fakeApi();
    create.mockRejectedValueOnce(new Error("作成失敗"));
    const { supabase } = realtimeClient();
    const queryClient = createClient();
    const existing = [announcement("old", "team-1")];
    queryClient.setQueryData(announcementKeys.list("team-1", false), existing);

    const { result } = renderQueryHook(() => useCreateTeamAnnouncementMutation(supabase, api), {
      queryClient,
    });
    await act(async () => {
      await expect(
        result.current.mutateAsync({ team_id: "team-1", title: "x" } as never),
      ).rejects.toThrow("作成失敗");
    });
    expect(queryClient.getQueryData(announcementKeys.list("team-1", false))).toEqual(existing);
  });
});

describe("useUpdateTeamAnnouncementMutation", () => {
  it("同じ teamId の一覧の該当お知らせだけ差し替え、detail キャッシュも更新する", async () => {
    const { update, api } = fakeApi();
    const { supabase } = realtimeClient();
    const queryClient = createClient();
    queryClient.setQueryData(announcementKeys.list("team-1", true), [
      announcement("a-1", "team-1", "旧"),
      announcement("a-2", "team-1", "そのまま"),
    ]);
    queryClient.setQueryData(announcementKeys.list("team-2", true), [
      announcement("a-1", "team-2", "別チーム"),
    ]);

    const { result } = renderQueryHook(() => useUpdateTeamAnnouncementMutation(supabase, api), {
      queryClient,
    });
    await act(async () => {
      await result.current.mutateAsync({ id: "a-1", input: { title: "新" } as never });
    });

    expect(update).toHaveBeenCalledWith("a-1", { title: "新" });
    expect(
      queryClient
        .getQueryData<TeamAnnouncement[]>(announcementKeys.list("team-1", true))
        ?.map((a) => a.title),
    ).toEqual(["新", "そのまま"]);
    expect(
      queryClient
        .getQueryData<TeamAnnouncement[]>(announcementKeys.list("team-2", true))
        ?.map((a) => a.title),
    ).toEqual(["別チーム"]);
    expect(
      queryClient.getQueryData<TeamAnnouncement>(announcementKeys.detail("team-1", "a-1"))?.title,
    ).toBe("新");
  });

  it("一覧キャッシュが配列でなければ書き換えない", async () => {
    const { api } = fakeApi();
    const { supabase } = realtimeClient();
    const queryClient = createClient();
    const broken = { broken: true };
    queryClient.setQueryData(announcementKeys.list("team-1", false), broken);

    const { result } = renderQueryHook(() => useUpdateTeamAnnouncementMutation(supabase, api), {
      queryClient,
    });
    await act(async () => {
      await result.current.mutateAsync({ id: "a-1", input: { title: "新" } as never });
    });
    expect(queryClient.getQueryData(announcementKeys.list("team-1", false))).toEqual(broken);
  });
});

describe("useDeleteTeamAnnouncementMutation", () => {
  it("同じ teamId の一覧から除き、detail キャッシュを消す。他チームは変えない", async () => {
    const { remove, api } = fakeApi();
    const { supabase } = realtimeClient();
    const queryClient = createClient();
    queryClient.setQueryData(announcementKeys.list("team-1", false), [
      announcement("a-1", "team-1"),
      announcement("a-2", "team-1"),
    ]);
    queryClient.setQueryData(announcementKeys.list("team-2", false), [
      announcement("a-1", "team-2"),
    ]);
    queryClient.setQueryData(announcementKeys.detail("team-1", "a-1"), announcement("a-1", "team-1"));

    const { result } = renderQueryHook(() => useDeleteTeamAnnouncementMutation(supabase, api), {
      queryClient,
    });
    let returned: unknown;
    await act(async () => {
      returned = await result.current.mutateAsync({ id: "a-1", teamId: "team-1" });
    });

    expect(remove).toHaveBeenCalledWith("a-1");
    expect(returned).toEqual({ id: "a-1", teamId: "team-1" });
    expect(
      queryClient
        .getQueryData<TeamAnnouncement[]>(announcementKeys.list("team-1", false))
        ?.map((a) => a.id),
    ).toEqual(["a-2"]);
    expect(
      queryClient
        .getQueryData<TeamAnnouncement[]>(announcementKeys.list("team-2", false))
        ?.map((a) => a.id),
    ).toEqual(["a-1"]);
    expect(queryClient.getQueryData(announcementKeys.detail("team-1", "a-1"))).toBeUndefined();
  });

  it("一覧キャッシュが配列でなければ書き換えない", async () => {
    const { api } = fakeApi();
    const { supabase } = realtimeClient();
    const queryClient = createClient();
    const broken = { broken: true };
    queryClient.setQueryData(announcementKeys.list("team-1", true), broken);

    const { result } = renderQueryHook(() => useDeleteTeamAnnouncementMutation(supabase, api), {
      queryClient,
    });
    await act(async () => {
      await result.current.mutateAsync({ id: "a-1", teamId: "team-1" });
    });
    expect(queryClient.getQueryData(announcementKeys.list("team-1", true))).toEqual(broken);
  });

  it("API が失敗したら一覧を変えない", async () => {
    const { remove, api } = fakeApi();
    remove.mockRejectedValueOnce(new Error("削除失敗"));
    const { supabase } = realtimeClient();
    const queryClient = createClient();
    const existing = [announcement("a-1", "team-1")];
    queryClient.setQueryData(announcementKeys.list("team-1", false), existing);

    const { result } = renderQueryHook(() => useDeleteTeamAnnouncementMutation(supabase, api), {
      queryClient,
    });
    await act(async () => {
      await expect(result.current.mutateAsync({ id: "a-1", teamId: "team-1" })).rejects.toThrow(
        "削除失敗",
      );
    });
    expect(queryClient.getQueryData(announcementKeys.list("team-1", false))).toEqual(existing);
  });
});
