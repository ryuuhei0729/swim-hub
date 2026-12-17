// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from "vitest";
import { waitFor, act } from "@testing-library/react";
import {
  createMockSupabaseClient,
  createMockTeam,
  createMockTeamMembershipWithUser,
} from "../../../__mocks__/supabase";
import { TeamCoreAPI, TeamMembersAPI, TeamAnnouncementsAPI } from "../../../api/teams";
import {
  useTeamsQuery,
  useCreateTeamMutation,
  useUpdateTeamMutation,
  useDeleteTeamMutation,
  useJoinTeamMutation,
  useLeaveTeamMutation,
  useUpdateMemberRoleMutation,
  useRemoveMemberMutation,
  useCreateAnnouncementMutation,
  useUpdateAnnouncementMutation,
  useDeleteAnnouncementMutation,
} from "../../../hooks/queries/teams";
import { teamKeys } from "../../../hooks/queries/keys";
import { renderQueryHook } from "../../utils/test-utils";
import { QueryClient } from "@tanstack/react-query";
import type { TeamAnnouncement } from "../../../types";

// Team APIをモック化
vi.mock("../../../api/teams", () => ({
  TeamCoreAPI: vi.fn().mockImplementation(() => ({
    getMyTeams: vi.fn(),
    getTeam: vi.fn(),
    createTeam: vi.fn(),
    updateTeam: vi.fn(),
    deleteTeam: vi.fn(),
  })),
  TeamMembersAPI: vi.fn().mockImplementation(() => ({
    list: vi.fn(),
    join: vi.fn(),
    leave: vi.fn(),
    updateRole: vi.fn(),
    remove: vi.fn(),
  })),
  TeamAnnouncementsAPI: vi.fn().mockImplementation(() => ({
    list: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
  })),
}));

describe("Team Query Hooks", () => {
  let mockSupabase: ReturnType<typeof createMockSupabaseClient>;
  let mockCoreApi: {
    getMyTeams: ReturnType<typeof vi.fn>;
    getTeam: ReturnType<typeof vi.fn>;
    createTeam: ReturnType<typeof vi.fn>;
    updateTeam: ReturnType<typeof vi.fn>;
    deleteTeam: ReturnType<typeof vi.fn>;
  };
  let mockMembersApi: {
    list: ReturnType<typeof vi.fn>;
    join: ReturnType<typeof vi.fn>;
    leave: ReturnType<typeof vi.fn>;
    updateRole: ReturnType<typeof vi.fn>;
    remove: ReturnType<typeof vi.fn>;
  };
  let mockAnnouncementsApi: {
    list: ReturnType<typeof vi.fn>;
    create: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
    remove: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    mockSupabase = createMockSupabaseClient();
    mockCoreApi = {
      getMyTeams: vi.fn(),
      getTeam: vi.fn(),
      createTeam: vi.fn(),
      updateTeam: vi.fn(),
      deleteTeam: vi.fn(),
    };
    mockMembersApi = {
      list: vi.fn(),
      join: vi.fn(),
      leave: vi.fn(),
      updateRole: vi.fn(),
      remove: vi.fn(),
    };
    mockAnnouncementsApi = {
      list: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      remove: vi.fn(),
    };
  });

  describe("useTeamsQuery", () => {
    it("チーム一覧を取得できる", async () => {
      const mockTeams = [createMockTeamMembershipWithUser()];
      mockCoreApi.getMyTeams.mockResolvedValue(mockTeams);

      const { result } = renderQueryHook(() =>
        useTeamsQuery(mockSupabase, {
          enableRealtime: false,
          coreApi: mockCoreApi as unknown as TeamCoreAPI,
          membersApi: mockMembersApi as unknown as TeamMembersAPI,
          announcementsApi: mockAnnouncementsApi as unknown as TeamAnnouncementsAPI,
        }),
      );

      await waitFor(() => {
        expect(result.current.isLoading).toBe(false);
      });

      expect(result.current.teams).toEqual(mockTeams);
    });

    it("teamId指定時にチーム詳細とメンバー・お知らせを取得できる", async () => {
      const mockTeams = [createMockTeamMembershipWithUser()];
      const mockTeam = { ...createMockTeam(), team_memberships: [] };
      const mockMembers = [createMockTeamMembershipWithUser()];
      const mockAnnouncements: TeamAnnouncement[] = [
        {
          id: "ann-1",
          team_id: "team-1",
          title: "お知らせ1",
          content: "内容1",
          is_published: true,
          start_at: null,
          end_at: null,
          created_at: "2025-01-01T00:00:00Z",
          updated_at: "2025-01-01T00:00:00Z",
          created_by: "user-1",
        },
      ];

      mockCoreApi.getMyTeams.mockResolvedValue(mockTeams);
      mockCoreApi.getTeam.mockResolvedValue(mockTeam);
      mockMembersApi.list.mockResolvedValue(mockMembers);
      mockAnnouncementsApi.list.mockResolvedValue(mockAnnouncements);

      const { result } = renderQueryHook(() =>
        useTeamsQuery(mockSupabase, {
          teamId: "team-1",
          enableRealtime: false,
          coreApi: mockCoreApi as unknown as TeamCoreAPI,
          membersApi: mockMembersApi as unknown as TeamMembersAPI,
          announcementsApi: mockAnnouncementsApi as unknown as TeamAnnouncementsAPI,
        }),
      );

      await waitFor(() => {
        expect(result.current.isLoading).toBe(false);
      });

      expect(result.current.teams).toEqual(mockTeams);
      expect(result.current.currentTeam).toEqual(mockTeam);
      expect(result.current.members).toEqual(mockMembers);
      expect(result.current.announcements).toEqual(mockAnnouncements);
    });

    it("初期データを使用できる", async () => {
      const initialTeams = [createMockTeamMembershipWithUser({ team_id: "initial-team" })];

      const { result } = renderQueryHook(() =>
        useTeamsQuery(mockSupabase, {
          initialTeams,
          enableRealtime: false,
          coreApi: mockCoreApi as unknown as TeamCoreAPI,
          membersApi: mockMembersApi as unknown as TeamMembersAPI,
          announcementsApi: mockAnnouncementsApi as unknown as TeamAnnouncementsAPI,
        }),
      );

      expect(result.current.teams).toEqual(initialTeams);
    });

    it("refetch関数でデータを再取得できる", async () => {
      const mockTeams = [createMockTeamMembershipWithUser()];
      mockCoreApi.getMyTeams.mockResolvedValue(mockTeams);

      const { result } = renderQueryHook(() =>
        useTeamsQuery(mockSupabase, {
          enableRealtime: false,
          coreApi: mockCoreApi as unknown as TeamCoreAPI,
          membersApi: mockMembersApi as unknown as TeamMembersAPI,
          announcementsApi: mockAnnouncementsApi as unknown as TeamAnnouncementsAPI,
        }),
      );

      await waitFor(() => {
        expect(result.current.isLoading).toBe(false);
      });

      // refetchを呼び出す
      await act(async () => {
        await result.current.refetch();
      });

      expect(mockCoreApi.getMyTeams).toHaveBeenCalledTimes(2);
    });
  });

  // -------------------------------------------------------------------------
  // X-02 (Android のオフライン): チーム未所属 (空の一覧を取得済み) の人が、再取得に失敗したときに
  // 全画面エラーにしないための判定。teams は取得前も [] なので、空の一覧を取得済みかどうかは
  // hasTeamsData (一度でも取得できたか) で見分ける
  // -------------------------------------------------------------------------
  describe("useTeamsQuery の hasTeamsData (X-02)", () => {
    const render = () =>
      renderQueryHook(() =>
        useTeamsQuery(mockSupabase, {
          enableRealtime: false,
          coreApi: mockCoreApi as unknown as TeamCoreAPI,
          membersApi: mockMembersApi as unknown as TeamMembersAPI,
          announcementsApi: mockAnnouncementsApi as unknown as TeamAnnouncementsAPI,
        }),
      );

    it("所属なし (空の一覧) を取得できたら hasTeamsData は true (teams は [])", async () => {
      mockCoreApi.getMyTeams.mockResolvedValue([]);
      const { result } = render();
      await waitFor(() => expect(result.current.isLoading).toBe(false));
      expect(result.current.teams).toEqual([]);
      expect(result.current.hasTeamsData).toBe(true);
    });

    it("一度も取得できていない (最初の取得が失敗) なら false", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      mockCoreApi.getMyTeams.mockRejectedValue(new TypeError("Network request failed"));
      const { result } = render();
      await waitFor(() => expect(result.current.isError).toBe(true));
      expect(result.current.teams).toEqual([]);
      expect(result.current.hasTeamsData).toBe(false);
    });

    it("空の一覧を取得したあと再取得に失敗しても、true のまま (所属なしの画面を出し続けられる)", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      mockCoreApi.getMyTeams.mockResolvedValueOnce([]);
      const { result } = render();
      await waitFor(() => expect(result.current.hasTeamsData).toBe(true));

      mockCoreApi.getMyTeams.mockRejectedValue(
        new TypeError("fetch failed: java.net.UnknownHostException: Unable to resolve host"),
      );
      await act(async () => {
        await result.current.refetch();
      });
      await waitFor(() => expect(result.current.isError).toBe(true));
      expect(result.current.teams).toEqual([]);
      expect(result.current.hasTeamsData).toBe(true);
    });

    it("読み込み中 (まだ結果が無い) は false", () => {
      mockCoreApi.getMyTeams.mockReturnValue(new Promise(() => {}));
      const { result } = render();
      expect(result.current.hasTeamsData).toBe(false);
    });
  });

  describe("useCreateTeamMutation", () => {
    it("チームを作成できる", async () => {
      const newTeam = { name: "新規チーム", description: "説明" };
      const createdTeam = createMockTeam({ id: "new-team", ...newTeam });
      mockCoreApi.createTeam.mockResolvedValue(createdTeam);

      const { result } = renderQueryHook(() =>
        useCreateTeamMutation(mockSupabase, mockCoreApi as unknown as TeamCoreAPI),
      );

      let returnedData;
      await act(async () => {
        returnedData = await result.current.mutateAsync(newTeam);
      });

      expect(mockCoreApi.createTeam).toHaveBeenCalledWith(newTeam);
      expect(returnedData).toEqual(createdTeam);
    });

    it("作成失敗時にエラーになる", async () => {
      mockCoreApi.createTeam.mockRejectedValue(new Error("Creation failed"));

      const { result } = renderQueryHook(() =>
        useCreateTeamMutation(mockSupabase, mockCoreApi as unknown as TeamCoreAPI),
      );

      await act(async () => {
        await expect(
          result.current.mutateAsync({ name: "テスト", description: null }),
        ).rejects.toThrow("Creation failed");
      });
    });
  });

  describe("useUpdateTeamMutation", () => {
    it("チームを更新できる", async () => {
      const updatedTeam = createMockTeam({ id: "team-1", name: "更新後チーム" });
      mockCoreApi.updateTeam.mockResolvedValue(updatedTeam);

      const { result } = renderQueryHook(() =>
        useUpdateTeamMutation(mockSupabase, mockCoreApi as unknown as TeamCoreAPI),
      );

      let returnedData;
      await act(async () => {
        returnedData = await result.current.mutateAsync({
          id: "team-1",
          updates: { name: "更新後チーム" },
        });
      });

      expect(mockCoreApi.updateTeam).toHaveBeenCalledWith("team-1", { name: "更新後チーム" });
      expect(returnedData).toEqual(updatedTeam);
    });
  });

  describe("useDeleteTeamMutation", () => {
    it("チームを削除できる", async () => {
      mockCoreApi.deleteTeam.mockResolvedValue(undefined);

      const { result } = renderQueryHook(() =>
        useDeleteTeamMutation(mockSupabase, mockCoreApi as unknown as TeamCoreAPI),
      );

      await act(async () => {
        await result.current.mutateAsync("team-1");
      });

      expect(mockCoreApi.deleteTeam).toHaveBeenCalledWith("team-1");
    });
  });

  describe("useJoinTeamMutation", () => {
    it("招待コードでチームに参加できる", async () => {
      const membership = {
        id: "membership-1",
        team_id: "team-1",
        user_id: "user-1",
        role: "user" as const,
      };
      mockMembersApi.join.mockResolvedValue(membership);

      const { result } = renderQueryHook(() =>
        useJoinTeamMutation(mockSupabase, mockMembersApi as unknown as TeamMembersAPI),
      );

      let returnedData;
      await act(async () => {
        returnedData = await result.current.mutateAsync("ABC123");
      });

      expect(mockMembersApi.join).toHaveBeenCalledWith("ABC123");
      expect(returnedData).toEqual(membership);
    });

    it("無効な招待コードでエラーになる", async () => {
      mockMembersApi.join.mockRejectedValue(new Error("Invalid invite code"));

      const { result } = renderQueryHook(() =>
        useJoinTeamMutation(mockSupabase, mockMembersApi as unknown as TeamMembersAPI),
      );

      await act(async () => {
        await expect(result.current.mutateAsync("INVALID")).rejects.toThrow("Invalid invite code");
      });
    });
  });

  describe("useLeaveTeamMutation", () => {
    it("チームから退出できる", async () => {
      mockMembersApi.leave.mockResolvedValue(undefined);

      const { result } = renderQueryHook(() =>
        useLeaveTeamMutation(mockSupabase, mockMembersApi as unknown as TeamMembersAPI),
      );

      await act(async () => {
        await result.current.mutateAsync("team-1");
      });

      expect(mockMembersApi.leave).toHaveBeenCalledWith("team-1");
    });
  });

  describe("useUpdateMemberRoleMutation", () => {
    it("メンバーのロールを更新できる", async () => {
      const updatedMembership = {
        id: "membership-1",
        team_id: "team-1",
        user_id: "user-1",
        role: "admin" as const,
      };
      mockMembersApi.updateRole.mockResolvedValue(updatedMembership);

      const { result } = renderQueryHook(() =>
        useUpdateMemberRoleMutation(mockSupabase, mockMembersApi as unknown as TeamMembersAPI),
      );

      await act(async () => {
        await result.current.mutateAsync({
          teamId: "team-1",
          userId: "user-1",
          role: "admin",
        });
      });

      expect(mockMembersApi.updateRole).toHaveBeenCalledWith("team-1", "user-1", "admin");
    });
  });

  describe("useRemoveMemberMutation", () => {
    it("メンバーを削除できる", async () => {
      mockMembersApi.remove.mockResolvedValue(undefined);

      const { result } = renderQueryHook(() =>
        useRemoveMemberMutation(mockSupabase, mockMembersApi as unknown as TeamMembersAPI),
      );

      await act(async () => {
        await result.current.mutateAsync({
          teamId: "team-1",
          userId: "user-1",
        });
      });

      expect(mockMembersApi.remove).toHaveBeenCalledWith("team-1", "user-1");
    });
  });

  describe("useCreateAnnouncementMutation", () => {
    it("お知らせを作成できる", async () => {
      const newAnnouncement = {
        team_id: "team-1",
        title: "新規お知らせ",
        content: "内容",
        is_published: true,
        start_at: null,
        end_at: null,
        created_by: "user-1",
      };
      const createdAnnouncement: TeamAnnouncement = {
        id: "ann-1",
        ...newAnnouncement,
        created_at: "2025-01-01T00:00:00Z",
        updated_at: "2025-01-01T00:00:00Z",
      };
      mockAnnouncementsApi.create.mockResolvedValue(createdAnnouncement);

      const { result } = renderQueryHook(() =>
        useCreateAnnouncementMutation(
          mockSupabase,
          mockAnnouncementsApi as unknown as TeamAnnouncementsAPI,
        ),
      );

      let returnedData;
      await act(async () => {
        returnedData = await result.current.mutateAsync(newAnnouncement);
      });

      expect(mockAnnouncementsApi.create).toHaveBeenCalledWith(newAnnouncement);
      expect(returnedData).toEqual(createdAnnouncement);
    });
  });

  describe("useUpdateAnnouncementMutation", () => {
    it("お知らせを更新できる", async () => {
      const updatedAnnouncement: TeamAnnouncement = {
        id: "ann-1",
        team_id: "team-1",
        title: "更新後お知らせ",
        content: "更新内容",
        is_published: true,
        start_at: null,
        end_at: null,
        created_at: "2025-01-01T00:00:00Z",
        updated_at: "2025-01-02T00:00:00Z",
        created_by: "user-1",
      };
      mockAnnouncementsApi.update.mockResolvedValue(updatedAnnouncement);

      const { result } = renderQueryHook(() =>
        useUpdateAnnouncementMutation(
          mockSupabase,
          mockAnnouncementsApi as unknown as TeamAnnouncementsAPI,
        ),
      );

      await act(async () => {
        await result.current.mutateAsync({
          id: "ann-1",
          input: { title: "更新後お知らせ", is_published: true },
        });
      });

      expect(mockAnnouncementsApi.update).toHaveBeenCalledWith("ann-1", {
        title: "更新後お知らせ",
        is_published: true,
      });
    });
  });

  describe("useDeleteAnnouncementMutation", () => {
    it("お知らせを削除できる", async () => {
      mockAnnouncementsApi.remove.mockResolvedValue(undefined);

      const { result } = renderQueryHook(() =>
        useDeleteAnnouncementMutation(
          mockSupabase,
          mockAnnouncementsApi as unknown as TeamAnnouncementsAPI,
        ),
      );

      await act(async () => {
        await result.current.mutateAsync("ann-1");
      });

      expect(mockAnnouncementsApi.remove).toHaveBeenCalledWith("ann-1");
    });
  });

  // 再参加の承認制 (Sprint Contract 2026-12-14 Deliverable 3)。
  // 脱退・参加申請の後に、そのチームの詳細・メンバー・お知らせ・練習などのキャッシュが残ると、
  // mobile では承認待ちに戻った人に脱退前のチームの中身が staleTime の間見えてしまう。
  // invalidate (データは残る) ではなく remove (キャッシュから消える) であることを、
  // getQueryCache().find() が undefined になることで確かめる。
  describe("脱退・参加申請の後、そのチームのキャッシュを消す", () => {
    const seedTeamCaches = (queryClient: QueryClient) => {
      queryClient.setQueryData(teamKeys.detail("team-1"), { id: "team-1" });
      queryClient.setQueryData(teamKeys.members("team-1"), [{ user_id: "other" }]);
      queryClient.setQueryData(teamKeys.announcements("team-1"), [{ id: "ann-1" }]);
      queryClient.setQueryData(teamKeys.practices("team-1"), [{ id: "p-1" }]);
      queryClient.setQueryData(teamKeys.competitions("team-1"), [{ id: "c-1" }]);
      queryClient.setQueryData(teamKeys.detail("team-2"), { id: "team-2" });
      queryClient.setQueryData(teamKeys.members("team-2"), [{ user_id: "other" }]);
    };
    // createTestQueryClient は gcTime: 0 のため、observer の無いキャッシュが即座に GC され
    // 「消えた」が実装に関係なく成り立ってしまう。ここでは GC させないクライアントを使う
    const createRetainingQueryClient = () =>
      new QueryClient({
        defaultOptions: {
          queries: { retry: false, gcTime: Infinity, staleTime: Infinity },
          mutations: { retry: false },
        },
      });
    const findCache = (queryClient: QueryClient, key: readonly unknown[]) =>
      queryClient.getQueryCache().find({ queryKey: key, exact: true });

    it("useLeaveTeamMutation: 成功するとそのチームの detail 配下 (メンバー・お知らせ・練習・大会) を消し、他のチームは残す", async () => {
      mockMembersApi.leave.mockResolvedValue(undefined);
      const queryClient = createRetainingQueryClient();
      seedTeamCaches(queryClient);

      const { result } = renderQueryHook(
        () => useLeaveTeamMutation(mockSupabase, mockMembersApi as unknown as TeamMembersAPI),
        { queryClient },
      );
      await act(async () => {
        await result.current.mutateAsync("team-1");
      });

      expect(findCache(queryClient, teamKeys.detail("team-1"))).toBeUndefined();
      expect(findCache(queryClient, teamKeys.members("team-1"))).toBeUndefined();
      expect(findCache(queryClient, teamKeys.announcements("team-1"))).toBeUndefined();
      expect(findCache(queryClient, teamKeys.practices("team-1"))).toBeUndefined();
      expect(findCache(queryClient, teamKeys.competitions("team-1"))).toBeUndefined();
      expect(queryClient.getQueryData(teamKeys.detail("team-2"))).toEqual({ id: "team-2" });
      expect(queryClient.getQueryData(teamKeys.members("team-2"))).toEqual([{ user_id: "other" }]);
    });

    it("useLeaveTeamMutation: 失敗したときはキャッシュを消さない", async () => {
      mockMembersApi.leave.mockRejectedValue(new Error("leave failed"));
      const queryClient = createRetainingQueryClient();
      seedTeamCaches(queryClient);

      const { result } = renderQueryHook(
        () => useLeaveTeamMutation(mockSupabase, mockMembersApi as unknown as TeamMembersAPI),
        { queryClient },
      );
      await act(async () => {
        await expect(result.current.mutateAsync("team-1")).rejects.toThrow("leave failed");
      });

      expect(queryClient.getQueryData(teamKeys.detail("team-1"))).toEqual({ id: "team-1" });
      expect(queryClient.getQueryData(teamKeys.members("team-1"))).toEqual([{ user_id: "other" }]);
    });

    it("useJoinTeamMutation: 成功すると、戻り値の membership の team_id のチームの detail 配下を消し、他のチームは残す", async () => {
      mockMembersApi.join.mockResolvedValue({
        id: "membership-1",
        team_id: "team-1",
        user_id: "user-1",
        role: "user",
        status: "pending",
        is_active: false,
        left_at: null,
      });
      const queryClient = createRetainingQueryClient();
      seedTeamCaches(queryClient);

      const { result } = renderQueryHook(
        () => useJoinTeamMutation(mockSupabase, mockMembersApi as unknown as TeamMembersAPI),
        { queryClient },
      );
      await act(async () => {
        await result.current.mutateAsync("INVITE-1");
      });

      expect(findCache(queryClient, teamKeys.detail("team-1"))).toBeUndefined();
      expect(findCache(queryClient, teamKeys.members("team-1"))).toBeUndefined();
      expect(findCache(queryClient, teamKeys.announcements("team-1"))).toBeUndefined();
      expect(findCache(queryClient, teamKeys.practices("team-1"))).toBeUndefined();
      expect(findCache(queryClient, teamKeys.competitions("team-1"))).toBeUndefined();
      expect(queryClient.getQueryData(teamKeys.detail("team-2"))).toEqual({ id: "team-2" });
    });

    it("useJoinTeamMutation: 失敗 (招待コードが違う等) したときはキャッシュを消さない", async () => {
      mockMembersApi.join.mockRejectedValue(new Error("招待コードが正しくありません"));
      const queryClient = createRetainingQueryClient();
      seedTeamCaches(queryClient);

      const { result } = renderQueryHook(
        () => useJoinTeamMutation(mockSupabase, mockMembersApi as unknown as TeamMembersAPI),
        { queryClient },
      );
      await act(async () => {
        await expect(result.current.mutateAsync("WRONG")).rejects.toThrow("招待コードが正しくありません");
      });

      expect(queryClient.getQueryData(teamKeys.detail("team-1"))).toEqual({ id: "team-1" });
      expect(queryClient.getQueryData(teamKeys.detail("team-2"))).toEqual({ id: "team-2" });
    });

    it("脱退・参加申請の後もチーム一覧 (lists) は再取得の対象 (invalidate) のまま", async () => {
      mockMembersApi.leave.mockResolvedValue(undefined);
      const queryClient = createRetainingQueryClient();
      queryClient.setQueryData(teamKeys.lists(), [{ team_id: "team-1" }]);
      const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");

      const { result } = renderQueryHook(
        () => useLeaveTeamMutation(mockSupabase, mockMembersApi as unknown as TeamMembersAPI),
        { queryClient },
      );
      await act(async () => {
        await result.current.mutateAsync("team-1");
      });

      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: teamKeys.lists() });
    });
  });
});
