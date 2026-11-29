// @vitest-environment jsdom
/**
 * hooks/queries/teams.ts のうち teams.test.ts / useTeams.test.tsx が見ていない分岐
 * - useTeamsQuery: teamId 指定時のリアルタイム購読 (お知らせ / メンバー) と invalidate 先、
 *   enableRealtime=false、teamId 配下のエラー集約、空の initialTeams でも取得すること
 * - teamId / practiceId / filters が無いときは取得せず、refetch で強制的に走らせても
 *   「〜 is required」で落ちる (握り潰して空を返さない)
 * - 承認待ち件数 (合計 / チームごと)
 * - お知らせ作成時の一覧キャッシュ更新、出欠更新の practice / competition の振り分け
 * - api を渡さないときに、渡した supabase クライアントで既定の API を組み立てること
 */
import { describe, expect, it, vi } from "vitest";
import { act, waitFor } from "@testing-library/react";
import { QueryClient, type UseQueryResult } from "@tanstack/react-query";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createMockQueryBuilder, createMockSupabaseClient } from "../../../__mocks__/supabase";
import type {
  TeamAnnouncementsAPI,
  TeamAttendancesAPI,
  TeamCoreAPI,
  TeamMembersAPI,
  TeamPracticesAPI,
  TeamRankingsAPI,
  TeamRecordsAPI,
  TeamRelayRankingsAPI,
} from "../../../api/teams";
import {
  useAttendanceByCompetitionQuery,
  useAttendanceByPracticeQuery,
  useCreateAnnouncementMutation,
  useDeleteTeamCompetitionMutation,
  useDeleteTeamPracticeMutation,
  useListPendingMembersQuery,
  usePendingMembersCountQuery,
  usePendingMembersCountsByTeamQuery,
  useTeamCompetitionsQuery,
  useTeamHasAnyRecordQuery,
  useTeamHasAnyRelayRecordQuery,
  useTeamMembersQuery,
  useTeamPracticesQuery,
  useTeamRankingsQuery,
  useTeamRelayRankingsQuery,
  useTeamsQuery,
  useUpdateAnnouncementMutation,
  useUpdateAttendanceStatusMutation,
} from "../../../hooks/queries/teams";
import { teamKeys } from "../../../hooks/queries/keys";
import { renderQueryHook } from "../../utils/test-utils";
import type { TeamAnnouncement } from "../../../types";

/** observer の無い setQueryData のシードを GC させないため gcTime を無効化した client */
const createClient = () =>
  new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity, staleTime: 0 },
      mutations: { retry: false },
    },
  });

const announcement = (id: string, teamId: string): TeamAnnouncement => ({
  id,
  team_id: teamId,
  title: id,
  content: "",
  created_by: "user-1",
  is_published: true,
  start_at: null,
  end_at: null,
  created_at: "2026-11-01T00:00:00Z",
  updated_at: "2026-11-01T00:00:00Z",
});

function teamsApis() {
  const core = {
    getMyTeams: vi.fn(async () => [{ id: "m1", team_id: "t1" }]),
    getTeam: vi.fn(async (id: string) => ({ id, name: "チーム" })),
  };
  const members = { list: vi.fn(async () => [{ user_id: "u1" }]) };
  const announcements = { list: vi.fn(async () => [announcement("a1", "t1")]) };
  return {
    core,
    members,
    announcements,
    options: {
      coreApi: core as unknown as TeamCoreAPI,
      membersApi: members as unknown as TeamMembersAPI,
      announcementsApi: announcements as unknown as TeamAnnouncementsAPI,
    },
  };
}

type ChannelMock = { on: ReturnType<typeof vi.fn>; subscribe: ReturnType<typeof vi.fn> };
const channelByName = (client: ReturnType<typeof createMockSupabaseClient>, name: string) => {
  const mock = (client.channel as unknown as ReturnType<typeof vi.fn>).mock;
  const idx = mock.calls.findIndex((c) => c[0] === name);
  if (idx < 0) throw new Error(`channel ${name} not created`);
  return mock.results[idx]!.value as ChannelMock;
};

describe("useTeamsQuery (teamId 指定時)", () => {
  it("お知らせ・メンバーの変更を team_id で購読し、それぞれの通知で対応するキーを invalidate し、unmount で両方外す", async () => {
    const client = createMockSupabaseClient();
    const { options } = teamsApis();
    const queryClient = createClient();
    const { result, unmount } = renderQueryHook(
      () => useTeamsQuery(client as unknown as SupabaseClient, { teamId: "t1", ...options }),
      { queryClient },
    );
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    const ann = channelByName(client, "team-announcements-t1");
    const mem = channelByName(client, "team-members-t1");
    expect(ann.on.mock.calls[0]![1]).toMatchObject({
      table: "announcements",
      filter: "team_id=eq.t1",
    });
    expect(mem.on.mock.calls[0]![1]).toMatchObject({
      table: "team_memberships",
      filter: "team_id=eq.t1",
    });

    const spy = vi.spyOn(queryClient, "invalidateQueries");
    act(() => (ann.on.mock.calls[0]![2] as () => void)());
    expect(spy.mock.calls.map((c) => c[0])).toEqual([
      { queryKey: teamKeys.announcements("t1") },
    ]);

    spy.mockClear();
    act(() => (mem.on.mock.calls[0]![2] as () => void)());
    expect(spy.mock.calls.map((c) => c[0])).toEqual([
      { queryKey: teamKeys.members("t1") },
      { queryKey: teamKeys.detail("t1") },
    ]);

    unmount();
    expect(client.removeChannel).toHaveBeenCalledWith(ann);
    expect(client.removeChannel).toHaveBeenCalledWith(mem);
  });

  it("enableRealtime=false なら teamId があっても購読しない", async () => {
    const client = createMockSupabaseClient();
    const { options } = teamsApis();
    const { result } = renderQueryHook(() =>
      useTeamsQuery(client as unknown as SupabaseClient, {
        teamId: "t1",
        enableRealtime: false,
        ...options,
      }),
    );
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(client.channel).not.toHaveBeenCalled();
  });

  it("teamId 配下 (メンバー) の取得失敗を isError / error に出す", async () => {
    const client = createMockSupabaseClient();
    const { options, members } = teamsApis();
    members.list.mockRejectedValueOnce(new Error("members-fail"));
    const { result } = renderQueryHook(() =>
      useTeamsQuery(client as unknown as SupabaseClient, {
        teamId: "t1",
        enableRealtime: false,
        ...options,
      }),
    );
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe("members-fail");
    // 失敗していないものは取れている
    expect(result.current.currentTeam).toEqual({ id: "t1", name: "チーム" });
  });

  it("teamId が無ければ一覧だけ取り、詳細・メンバー・お知らせは取らない。空の initialTeams でも一覧は取得する", async () => {
    const client = createMockSupabaseClient();
    const { options, core, members, announcements } = teamsApis();
    const { result } = renderQueryHook(() =>
      useTeamsQuery(client as unknown as SupabaseClient, { initialTeams: [], ...options }),
    );
    await waitFor(() => expect(result.current.teams).toHaveLength(1));
    expect(core.getMyTeams).toHaveBeenCalledTimes(1);
    expect(core.getTeam).not.toHaveBeenCalled();
    expect(members.list).not.toHaveBeenCalled();
    expect(announcements.list).not.toHaveBeenCalled();
    expect(result.current.currentTeam).toBeNull();
    expect(result.current.error).toBeUndefined();

    await act(async () => {
      await result.current.refetch();
    });
    expect(core.getMyTeams).toHaveBeenCalledTimes(2);
    expect(core.getTeam).not.toHaveBeenCalled();
  });
});

describe("id / filters が無いクエリ", () => {
  const supabase = createMockSupabaseClient() as unknown as SupabaseClient;
  const anyApi = {
    list: vi.fn(),
    listPending: vi.fn(),
    listByPractice: vi.fn(),
    listByCompetition: vi.fn(),
    getRankings: vi.fn(),
    getRelayRankings: vi.fn(),
  };

  it.each([
    [
      "useTeamMembersQuery",
      () => useTeamMembersQuery(supabase, undefined, anyApi as unknown as TeamMembersAPI),
      "teamId is required",
    ],
    [
      "useListPendingMembersQuery",
      () => useListPendingMembersQuery(supabase, undefined, anyApi as unknown as TeamMembersAPI),
      "teamId is required",
    ],
    [
      "useTeamPracticesQuery",
      () => useTeamPracticesQuery(supabase, undefined, anyApi as unknown as TeamPracticesAPI),
      "teamId is required",
    ],
    [
      "useTeamCompetitionsQuery",
      () => useTeamCompetitionsQuery(supabase, undefined, anyApi as unknown as TeamRecordsAPI),
      "teamId is required",
    ],
    [
      "useAttendanceByPracticeQuery",
      () =>
        useAttendanceByPracticeQuery(supabase, undefined, anyApi as unknown as TeamAttendancesAPI),
      "practiceId is required",
    ],
    [
      "useAttendanceByCompetitionQuery",
      () =>
        useAttendanceByCompetitionQuery(
          supabase,
          undefined,
          anyApi as unknown as TeamAttendancesAPI,
        ),
      "competitionId is required",
    ],
    [
      "useTeamRankingsQuery",
      () =>
        useTeamRankingsQuery(supabase, "t1", undefined, {
          api: anyApi as unknown as TeamRankingsAPI,
        }),
      "filters is required",
    ],
    [
      "useTeamRelayRankingsQuery",
      () =>
        useTeamRelayRankingsQuery(supabase, "t1", undefined, {
          api: anyApi as unknown as TeamRelayRankingsAPI,
        }),
      "filters is required",
    ],
  ])("%s: 自動では取得せず、refetch で走らせると %s で落ちる", async (_name, hook, message) => {
    const { result } = renderQueryHook(hook as () => UseQueryResult<unknown, Error>);
    expect(result.current.fetchStatus).toBe("idle");
    for (const fn of Object.values(anyApi)) expect(fn).not.toHaveBeenCalled();

    // refetch は enabled を無視して queryFn を走らせる
    let refetched: Awaited<ReturnType<typeof result.current.refetch>> | undefined;
    await act(async () => {
      refetched = await result.current.refetch();
    });
    expect(refetched?.isError).toBe(true);
    expect(refetched?.error?.message).toBe(message);
    for (const fn of Object.values(anyApi)) expect(fn).not.toHaveBeenCalled();
  });
});

describe("承認待ち件数", () => {
  const supabase = {} as SupabaseClient;
  const pendingApi = () => {
    const listPending = vi.fn(async (teamId: string) =>
      teamId === "t1" ? [{ id: "p1" }, { id: "p2" }] : teamId === "t2" ? [{ id: "p3" }] : [],
    );
    return { listPending, api: { listPending } as unknown as TeamMembersAPI };
  };

  it("usePendingMembersCountQuery: チームの件数を合計し、取得前は 0", async () => {
    const { listPending, api } = pendingApi();
    const { result } = renderQueryHook(() =>
      usePendingMembersCountQuery(supabase, ["t1", "t2", "t3"], api),
    );
    expect(result.current).toBe(0);
    await waitFor(() => expect(result.current).toBe(3));
    expect(listPending.mock.calls.map((c) => c[0])).toEqual(["t1", "t2", "t3"]);
  });

  it("usePendingMembersCountsByTeamQuery: チームごとの件数を返し、取得前・失敗は 0", async () => {
    const { listPending, api } = pendingApi();
    listPending.mockImplementation(async (teamId: string) => {
      if (teamId === "t2") throw new Error("not admin");
      return teamId === "t1" ? [{ id: "p1" }, { id: "p2" }] : [];
    });
    const { result } = renderQueryHook(() =>
      usePendingMembersCountsByTeamQuery(supabase, ["t1", "t2", "t3"], api),
    );
    expect(result.current).toEqual({ t1: 0, t2: 0, t3: 0 });
    await waitFor(() => expect(result.current.t1).toBe(2));
    expect(result.current).toEqual({ t1: 2, t2: 0, t3: 0 });
  });

  it("チームが無ければ 0 / 空オブジェクト", () => {
    const { listPending, api } = pendingApi();
    const { result: total } = renderQueryHook(() => usePendingMembersCountQuery(supabase, [], api));
    const { result: byTeam } = renderQueryHook(() =>
      usePendingMembersCountsByTeamQuery(supabase, [], api),
    );
    expect(total.current).toBe(0);
    expect(byTeam.current).toEqual({});
    expect(listPending).not.toHaveBeenCalled();
  });
});

describe("useCreateAnnouncementMutation のキャッシュ更新", () => {
  it("作成したチームのお知らせ一覧の先頭に入れ、他チームの一覧は変えない", async () => {
    const create = vi.fn(async () => announcement("new", "t1"));
    const queryClient = createClient();
    queryClient.setQueryData(teamKeys.announcements("t1"), [announcement("old", "t1")]);
    queryClient.setQueryData(teamKeys.announcements("t2"), [announcement("x", "t2")]);
    const { result } = renderQueryHook(
      () =>
        useCreateAnnouncementMutation({} as SupabaseClient, {
          create,
        } as unknown as TeamAnnouncementsAPI),
      { queryClient },
    );
    await act(async () => {
      await result.current.mutateAsync({ team_id: "t1", title: "new" } as never);
    });
    const ids = (teamId: string) =>
      queryClient
        .getQueryData<TeamAnnouncement[]>(teamKeys.announcements(teamId))
        ?.map((a) => a.id);
    expect(ids("t1")).toEqual(["new", "old"]);
    expect(ids("t2")).toEqual(["x"]);
  });

  it("一覧キャッシュが配列でなければ作成したお知らせだけにする", async () => {
    const create = vi.fn(async () => announcement("new", "t1"));
    const queryClient = createClient();
    queryClient.setQueryData(teamKeys.announcements("t1"), { broken: true });
    const { result } = renderQueryHook(
      () =>
        useCreateAnnouncementMutation({} as SupabaseClient, {
          create,
        } as unknown as TeamAnnouncementsAPI),
      { queryClient },
    );
    await act(async () => {
      await result.current.mutateAsync({ team_id: "t1", title: "new" } as never);
    });
    expect(
      queryClient
        .getQueryData<TeamAnnouncement[]>(teamKeys.announcements("t1"))
        ?.map((a) => a.id),
    ).toEqual(["new"]);
  });
});

describe("useUpdateAnnouncementMutation", () => {
  it("更新後にチーム配下のお知らせ一覧を invalidate する (古い内容を出し続けない)", async () => {
    const update = vi.fn(async () => announcement("a1", "t1"));
    const queryClient = createClient();
    queryClient.setQueryData(teamKeys.announcements("t1"), [announcement("a1", "t1")]);
    const { result } = renderQueryHook(
      () =>
        useUpdateAnnouncementMutation({} as SupabaseClient, {
          update,
        } as unknown as TeamAnnouncementsAPI),
      { queryClient },
    );
    await act(async () => {
      await result.current.mutateAsync({ id: "a1", input: { title: "新" } as never });
    });
    expect(update).toHaveBeenCalledWith("a1", { title: "新" });
    expect(queryClient.getQueryState(teamKeys.announcements("t1"))?.isInvalidated).toBe(true);
  });
});

describe("useUpdateAttendanceStatusMutation", () => {
  const attendanceApi = () => {
    const updatePracticeAttendanceStatus = vi.fn(async () => undefined);
    const updateCompetitionAttendanceStatus = vi.fn(async () => undefined);
    return {
      updatePracticeAttendanceStatus,
      updateCompetitionAttendanceStatus,
      api: {
        updatePracticeAttendanceStatus,
        updateCompetitionAttendanceStatus,
      } as unknown as TeamAttendancesAPI,
    };
  };

  it.each([
    ["practice", "updatePracticeAttendanceStatus", teamKeys.attendanceByPractice("e1"), teamKeys.attendanceByCompetition("e1")],
    ["competition", "updateCompetitionAttendanceStatus", teamKeys.attendanceByCompetition("e1"), teamKeys.attendanceByPractice("e1")],
  ] as const)(
    "eventType=%s なら %s を呼び、その種類の出欠一覧だけ invalidate する",
    async (eventType, method, invalidated, untouched) => {
      const apis = attendanceApi();
      const queryClient = createClient();
      queryClient.setQueryData(invalidated, []);
      queryClient.setQueryData(untouched, []);
      const { result } = renderQueryHook(
        () => useUpdateAttendanceStatusMutation({} as SupabaseClient, apis.api),
        { queryClient },
      );
      await act(async () => {
        await result.current.mutateAsync({ eventId: "e1", eventType, status: null });
      });
      const other =
        method === "updatePracticeAttendanceStatus"
          ? apis.updateCompetitionAttendanceStatus
          : apis.updatePracticeAttendanceStatus;
      expect(apis[method]).toHaveBeenCalledWith("e1", null);
      expect(other).not.toHaveBeenCalled();
      expect(queryClient.getQueryState(invalidated)?.isInvalidated).toBe(true);
      expect(queryClient.getQueryState(untouched)?.isInvalidated).toBe(false);
    },
  );
});

describe("リレーランキング", () => {
  const filters = { styleId: 1, period: { kind: "allTime" } } as never;
  const relayApi = () => {
    const getRelayRankings = vi.fn(async () => [{ id: "r1" }]);
    const hasAnyRelayRecord = vi.fn(async () => true);
    return {
      getRelayRankings,
      hasAnyRelayRecord,
      api: { getRelayRankings, hasAnyRelayRecord } as unknown as TeamRelayRankingsAPI,
    };
  };

  it("filters がそろえば teamId と filters で取得する。enabled=false なら取らない", async () => {
    const apis = relayApi();
    const supabase = {} as SupabaseClient;
    const { result } = renderQueryHook(() =>
      useTeamRelayRankingsQuery(supabase, "t1", filters, { api: apis.api }),
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(apis.getRelayRankings).toHaveBeenCalledWith("t1", filters);

    const off = relayApi();
    const { result: r2 } = renderQueryHook(() =>
      useTeamRelayRankingsQuery(supabase, "t1", filters, { api: off.api, enabled: false }),
    );
    expect(r2.current.fetchStatus).toBe("idle");
    expect(off.getRelayRankings).not.toHaveBeenCalled();
  });

  it("useTeamHasAnyRelayRecordQuery: enabled のときだけ判定する", async () => {
    const apis = relayApi();
    const supabase = {} as SupabaseClient;
    const { result } = renderQueryHook(() =>
      useTeamHasAnyRelayRecordQuery(supabase, "t1", { api: apis.api }),
    );
    await waitFor(() => expect(result.current.data).toBe(true));
    expect(apis.hasAnyRelayRecord).toHaveBeenCalledWith("t1");

    const off = relayApi();
    const { result: r2 } = renderQueryHook(() =>
      useTeamHasAnyRelayRecordQuery(supabase, "t1", { api: off.api, enabled: false }),
    );
    expect(r2.current.fetchStatus).toBe("idle");
    expect(off.hasAnyRelayRecord).not.toHaveBeenCalled();
  });
});

describe("api を渡さないときは、渡した supabase で既定の API を組み立てる", () => {
  const filters = { styleId: 1, period: { kind: "allTime" } } as never;

  it.each([
    ["useTeamPracticesQuery", (s: SupabaseClient) => useTeamPracticesQuery(s, "t1"), "from", "practices"],
    ["useTeamCompetitionsQuery", (s: SupabaseClient) => useTeamCompetitionsQuery(s, "t1"), "from", "competitions"],
    ["useTeamMembersQuery", (s: SupabaseClient) => useTeamMembersQuery(s, "t1"), "from", "team_memberships"],
    ["useTeamHasAnyRecordQuery", (s: SupabaseClient) => useTeamHasAnyRecordQuery(s, "t1"), "from", "team_memberships"],
    ["useTeamHasAnyRelayRecordQuery", (s: SupabaseClient) => useTeamHasAnyRelayRecordQuery(s, "t1"), "from", "relay_records"],
    ["useTeamRankingsQuery", (s: SupabaseClient) => useTeamRankingsQuery(s, "t1", filters), "rpc", "get_team_record_rankings"],
    ["useTeamRelayRankingsQuery", (s: SupabaseClient) => useTeamRelayRankingsQuery(s, "t1", filters), "rpc", "get_team_relay_rankings"],
    ["useAttendanceByPracticeQuery", (s: SupabaseClient) => useAttendanceByPracticeQuery(s, "p1"), "from", "practices"],
    ["useAttendanceByCompetitionQuery", (s: SupabaseClient) => useAttendanceByCompetitionQuery(s, "c1"), "from", "competitions"],
  ] as const)("%s は supabase.%s(%s) を叩く", async (_name, hook, method, target) => {
    const client = createMockSupabaseClient();
    const { result } = renderQueryHook(() => hook(client as unknown as SupabaseClient));
    await waitFor(() => expect(result.current.isFetched).toBe(true));
    expect(client[method]).toHaveBeenCalledWith(target, ...(method === "rpc" ? [expect.anything()] : []));
  });

  it.each([
    ["useDeleteTeamPracticeMutation", useDeleteTeamPracticeMutation, "practices", teamKeys.practices("t1")],
    ["useDeleteTeamCompetitionMutation", useDeleteTeamCompetitionMutation, "competitions", teamKeys.competitions("t1")],
  ] as const)("%s は %s を id で削除し、チームの一覧を invalidate する", async (_n, hook, table, listKey) => {
    const client = createMockSupabaseClient();
    const builder = createMockQueryBuilder(null, null);
    client.from = vi.fn(() => builder) as unknown as typeof client.from;
    const queryClient = createClient();
    queryClient.setQueryData(listKey, []);
    const { result } = renderQueryHook(() => hook(client as unknown as SupabaseClient), {
      queryClient,
    });
    await act(async () => {
      await result.current.mutateAsync({ id: "x1", teamId: "t1" });
    });
    expect(client.from).toHaveBeenCalledWith(table);
    expect(builder.delete).toHaveBeenCalled();
    expect(builder.eq).toHaveBeenCalledWith("id", "x1");
    expect(queryClient.getQueryState(listKey)?.isInvalidated).toBe(true);
  });
});
