// =============================================================================
// チームReact Queryフック - Swim Hub共通パッケージ
// =============================================================================

"use client";

import { SupabaseClient } from "@supabase/supabase-js";
import {
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
  type QueryClient,
  type UseMutationResult,
} from "@tanstack/react-query";
import { useEffect, useMemo } from "react";
import { TeamAnnouncementsAPI, TeamCoreAPI, TeamMembersAPI } from "../../api/teams";
import { TeamPracticesAPI } from "../../api/teams/practices";
import { TeamRecordsAPI } from "../../api/teams/records";
import { TeamRankingsAPI } from "../../api/teams/rankings";
import { TeamRelayRankingsAPI } from "../../api/teams/relayRankings";
import { TeamAttendancesAPI } from "../../api/teams/attendances";
import type {
  AttendanceStatusType,
  TeamRankingFilters,
  TeamRankingRecord,
  TeamRelayRankingFilters,
  TeamRelayRankingRecord,
} from "../../types";
import type {
  Team,
  TeamAnnouncement,
  TeamAnnouncementInsert,
  TeamAnnouncementUpdate,
  TeamInsert,
  TeamMembership,
  TeamMembershipWithUser,
  TeamUpdate,
  TeamWithMembers,
} from "../../types";
import { invalidateTeamRankings, teamKeys } from "./keys";

export interface UseTeamsQueryOptions {
  teamId?: string;
  enableRealtime?: boolean;
  initialTeams?: TeamMembershipWithUser[];
  initialTeam?: TeamWithMembers | null;
  initialMembers?: TeamMembershipWithUser[];
  initialAnnouncements?: TeamAnnouncement[];
  coreApi?: TeamCoreAPI;
  membersApi?: TeamMembersAPI;
  announcementsApi?: TeamAnnouncementsAPI;
}

/**
 * チーム一覧取得クエリ
 */
export function useTeamsQuery(supabase: SupabaseClient, options: UseTeamsQueryOptions = {}) {
  const {
    teamId,
    enableRealtime = true,
    initialTeams,
    initialTeam,
    initialMembers,
    initialAnnouncements,
    coreApi: providedCoreApi,
    membersApi: providedMembersApi,
    announcementsApi: providedAnnouncementsApi,
  } = options;

  const coreApi = useMemo(
    () => providedCoreApi ?? new TeamCoreAPI(supabase),
    [providedCoreApi, supabase],
  );
  const membersApi = useMemo(
    () => providedMembersApi ?? new TeamMembersAPI(supabase),
    [providedMembersApi, supabase],
  );
  const announcementsApi = useMemo(
    () => providedAnnouncementsApi ?? new TeamAnnouncementsAPI(supabase),
    [providedAnnouncementsApi, supabase],
  );

  const queryClient = useQueryClient();

  // チーム一覧取得クエリ
  const teamsQuery = useQuery({
    queryKey: teamKeys.list(),
    queryFn: async () => {
      return await coreApi.getMyTeams();
    },
    // initialDataが空配列の場合はundefinedにして、必ずクエリを実行する
    initialData: initialTeams && initialTeams.length > 0 ? initialTeams : undefined,
    staleTime: 5 * 60 * 1000, // 5分
    // refetchOnMount / refetchOnWindowFocus は QueryClient の既定値に任せる
    // (web は true。mobile は「オンライン時のみ」にしており、ここで true を指定すると
    // 圏外でも再取得して、表示中のチーム一覧がエラーに置き換わってしまう)
  });

  // チーム詳細取得クエリ（teamIdが指定されている場合のみ）
  const teamDetailQuery = useQuery({
    queryKey: teamKeys.detail(teamId!),
    queryFn: async () => {
      if (!teamId) throw new Error("teamId is required");
      return await coreApi.getTeam(teamId);
    },
    enabled: !!teamId,
    initialData: initialTeam,
    staleTime: 5 * 60 * 1000, // 5分
  });

  // メンバー一覧取得クエリ（teamIdが指定されている場合のみ）
  const membersQuery = useQuery({
    queryKey: teamKeys.members(teamId!),
    queryFn: async () => {
      if (!teamId) throw new Error("teamId is required");
      return await membersApi.list(teamId);
    },
    enabled: !!teamId,
    initialData: initialMembers,
    staleTime: 5 * 60 * 1000, // 5分
  });

  // お知らせ一覧取得クエリ（teamIdが指定されている場合のみ）
  const announcementsQuery = useQuery({
    queryKey: teamKeys.announcements(teamId!),
    queryFn: async () => {
      if (!teamId) throw new Error("teamId is required");
      return await announcementsApi.list(teamId);
    },
    enabled: !!teamId,
    initialData: initialAnnouncements,
    staleTime: 5 * 60 * 1000, // 5分
  });

  // リアルタイム購読（お知らせ・メンバー）
  useEffect(() => {
    if (!enableRealtime || !teamId) return;

    const annCh = supabase
      .channel(`team-announcements-${teamId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "announcements",
          filter: `team_id=eq.${teamId}`,
        },
        () => {
          queryClient.invalidateQueries({ queryKey: teamKeys.announcements(teamId) });
        },
      )
      .subscribe();

    const memCh = supabase
      .channel(`team-members-${teamId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "team_memberships",
          filter: `team_id=eq.${teamId}`,
        },
        () => {
          queryClient.invalidateQueries({ queryKey: teamKeys.members(teamId) });
          queryClient.invalidateQueries({ queryKey: teamKeys.detail(teamId) });
        },
      )
      .subscribe();

    return () => {
      supabase.removeChannel(annCh);
      supabase.removeChannel(memCh);
    };
  }, [enableRealtime, teamId, queryClient, supabase]);

  return {
    teams: teamsQuery.data ?? [],
    // チーム一覧を一度でも取得できているか (所属が0件の空の一覧も含む)。再取得に失敗したとき、
    // 「所属なし」の画面を全画面エラーに置き換えないための判定に使う
    hasTeamsData: teamsQuery.data !== undefined,
    currentTeam: teamDetailQuery.data ?? null,
    members: membersQuery.data ?? [],
    announcements: announcementsQuery.data ?? [],
    isLoading:
      teamsQuery.isLoading ||
      (teamId
        ? teamDetailQuery.isLoading || membersQuery.isLoading || announcementsQuery.isLoading
        : false),
    isError:
      teamsQuery.isError ||
      (teamId
        ? teamDetailQuery.isError || membersQuery.isError || announcementsQuery.isError
        : false),
    error:
      teamsQuery.error ||
      (teamId
        ? teamDetailQuery.error || membersQuery.error || announcementsQuery.error
        : undefined),
    refetch: async () => {
      const promises: Promise<unknown>[] = [teamsQuery.refetch()];
      if (teamId) {
        promises.push(
          teamDetailQuery.refetch(),
          membersQuery.refetch(),
          announcementsQuery.refetch(),
        );
      }
      await Promise.allSettled(promises);
    },
  };
}

/**
 * チーム作成ミューテーション
 */
export function useCreateTeamMutation(
  supabase: SupabaseClient,
  api?: TeamCoreAPI,
): UseMutationResult<Team, Error, TeamInsert> {
  const queryClient = useQueryClient();
  const coreApi = useMemo(() => api ?? new TeamCoreAPI(supabase), [supabase, api]);

  return useMutation({
    mutationFn: async (team: TeamInsert) => {
      return await coreApi.createTeam(team);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: teamKeys.lists() });
    },
  });
}

/**
 * チーム更新ミューテーション
 */
export function useUpdateTeamMutation(
  supabase: SupabaseClient,
  api?: TeamCoreAPI,
): UseMutationResult<Team, Error, { id: string; updates: TeamUpdate }> {
  const queryClient = useQueryClient();
  const coreApi = useMemo(() => api ?? new TeamCoreAPI(supabase), [supabase, api]);

  return useMutation({
    mutationFn: async ({ id, updates }: { id: string; updates: TeamUpdate }) => {
      return await coreApi.updateTeam(id, updates);
    },
    onSuccess: (updated: Team, variables: { id: string; updates: TeamUpdate }) => {
      queryClient.setQueryData(teamKeys.detail(variables.id), updated);
      queryClient.invalidateQueries({ queryKey: teamKeys.lists() });
    },
  });
}

/**
 * チーム削除ミューテーション
 */
export function useDeleteTeamMutation(
  supabase: SupabaseClient,
  api?: TeamCoreAPI,
): UseMutationResult<void, Error, string> {
  const queryClient = useQueryClient();
  const coreApi = useMemo(() => api ?? new TeamCoreAPI(supabase), [supabase, api]);

  return useMutation({
    mutationFn: async (id: string) => {
      await coreApi.deleteTeam(id);
    },
    onSuccess: (_: void, id: string) => {
      queryClient.invalidateQueries({ queryKey: teamKeys.lists() });
      // 削除したチームの詳細・メンバー・お知らせ・ランキング等は staleTime 5分の間
      // キャッシュに残る。invalidate ではなく **remove** する: 再フェッチしても
      // 存在しない行を引くだけで、その間は消えたはずのチームが画面に出てしまう。
      // teamKeys の team スコープはすべて teamKeys.detail(id) を前置詞に持つので
      // (keys.ts の members/announcements/practices/competitions/rankings)、
      // これ 1 本で配下がまとめて落ちる。
      queryClient.removeQueries({ queryKey: teamKeys.detail(id) });
    },
  });
}

/**
 * チーム参加ミューテーション
 */
export function useJoinTeamMutation(
  supabase: SupabaseClient,
  api?: TeamMembersAPI,
): UseMutationResult<TeamMembership, Error, string> {
  const queryClient = useQueryClient();
  const membersApi = useMemo(() => api ?? new TeamMembersAPI(supabase), [supabase, api]);

  return useMutation({
    mutationFn: async (inviteCode: string) => {
      return await membersApi.join(inviteCode);
    },
    onSuccess: (membership: TeamMembership) => {
      queryClient.invalidateQueries({ queryKey: teamKeys.lists() });
      // 脱退したチームへ再参加すると承認待ちに戻り、チームの中身は見えなくなる。
      // 脱退前にキャッシュした練習・大会・メンバー等が staleTime の間残らないよう remove する
      queryClient.removeQueries({ queryKey: teamKeys.detail(membership.team_id) });
    },
  });
}

/**
 * チーム退出ミューテーション
 */
export function useLeaveTeamMutation(
  supabase: SupabaseClient,
  api?: TeamMembersAPI,
): UseMutationResult<void, Error, string> {
  const queryClient = useQueryClient();
  const membersApi = useMemo(() => api ?? new TeamMembersAPI(supabase), [supabase, api]);

  return useMutation({
    mutationFn: async (teamId: string) => {
      await membersApi.leave(teamId);
    },
    onSuccess: (_: void, teamId: string) => {
      queryClient.invalidateQueries({ queryKey: teamKeys.lists() });
      // 脱退したチームの詳細・メンバー・お知らせ・練習・大会は見えなくなるので remove する
      queryClient.removeQueries({ queryKey: teamKeys.detail(teamId) });
    },
  });
}

/**
 * メンバー一覧キャッシュの1行だけを差し替える楽観的更新。
 *
 * mobile のチーム詳細メンバータブは members クエリの結果をそのまま描画しているため、
 * これが無いと「UPDATE の往復 → invalidate → メンバー全件の再取得」が終わるまで
 * 画面が変わらない (実機で数秒かかるという報告あり)。書き換えは呼び出し側の
 * onError で必ず元に戻すこと。
 */
type MembersCacheSnapshot = { previous: TeamMembershipWithUser[] | undefined };

function patchMemberInCache(
  queryClient: QueryClient,
  teamId: string,
  userId: string,
  patch: Partial<Pick<TeamMembershipWithUser, "role" | "is_swimmer">>,
): MembersCacheSnapshot {
  const queryKey = teamKeys.members(teamId);
  const previous = queryClient.getQueryData<TeamMembershipWithUser[]>(queryKey);
  if (previous) {
    queryClient.setQueryData<TeamMembershipWithUser[]>(
      queryKey,
      previous.map((m) => (m.user_id === userId ? { ...m, ...patch } : m)),
    );
  }
  return { previous };
}

function rollbackMembersCache(
  queryClient: QueryClient,
  teamId: string,
  context: MembersCacheSnapshot | undefined,
): void {
  if (context?.previous) {
    queryClient.setQueryData(teamKeys.members(teamId), context.previous);
  }
}

/**
 * メンバーロール更新ミューテーション
 */
export function useUpdateMemberRoleMutation(
  supabase: SupabaseClient,
  api?: TeamMembersAPI,
): UseMutationResult<
  TeamMembership,
  Error,
  { teamId: string; userId: string; role: "admin" | "user" },
  MembersCacheSnapshot
> {
  const queryClient = useQueryClient();
  const membersApi = useMemo(() => api ?? new TeamMembersAPI(supabase), [supabase, api]);

  return useMutation({
    mutationFn: async ({
      teamId,
      userId,
      role,
    }: {
      teamId: string;
      userId: string;
      role: "admin" | "user";
    }) => {
      return await membersApi.updateRole(teamId, userId, role);
    },
    // 画面はサーバー往復を待たずに新しいロールで描画する。
    // 進行中の members 再取得があると、古いレスポンスが後からキャッシュを
    // 上書きして一瞬元のロールに戻るため先にキャンセルする
    onMutate: async ({
      teamId,
      userId,
      role,
    }: {
      teamId: string;
      userId: string;
      role: "admin" | "user";
    }) => {
      await queryClient.cancelQueries({ queryKey: teamKeys.members(teamId) });
      return patchMemberInCache(queryClient, teamId, userId, { role });
    },
    onError: (
      _error: Error,
      variables: { teamId: string; userId: string; role: "admin" | "user" },
      context: MembersCacheSnapshot | undefined,
    ) => {
      rollbackMembersCache(queryClient, variables.teamId, context);
    },
    onSuccess: (_, variables: { teamId: string; userId: string; role: "admin" | "user" }) => {
      queryClient.invalidateQueries({ queryKey: teamKeys.members(variables.teamId) });
      // exact: true が必須。teamKeys.members / announcements / practices / competitions /
      // rankings はすべて teamKeys.detail(teamId) を前置詞に持つ (keys.ts) ため、
      // exact 無しだとロール変更のたびにチーム配下の全クエリを再取得してしまう
      queryClient.invalidateQueries({
        queryKey: teamKeys.detail(variables.teamId),
        exact: true,
      });
    },
  });
}

/**
 * メンバー非泳者フラグ更新ミューテーション
 */
export function useUpdateSwimmerStatusMutation(
  supabase: SupabaseClient,
  api?: TeamMembersAPI,
): UseMutationResult<
  TeamMembership,
  Error,
  { teamId: string; userId: string; isSwimmer: boolean },
  MembersCacheSnapshot
> {
  const queryClient = useQueryClient();
  const membersApi = useMemo(() => api ?? new TeamMembersAPI(supabase), [supabase, api]);

  return useMutation({
    mutationFn: async ({
      teamId,
      userId,
      isSwimmer,
    }: {
      teamId: string;
      userId: string;
      isSwimmer: boolean;
    }) => {
      return await membersApi.updateSwimmerStatus(teamId, userId, isSwimmer);
    },
    // ロール変更と同じ楽観的更新 (useUpdateMemberRoleMutation のコメント参照)
    onMutate: async ({
      teamId,
      userId,
      isSwimmer,
    }: {
      teamId: string;
      userId: string;
      isSwimmer: boolean;
    }) => {
      await queryClient.cancelQueries({ queryKey: teamKeys.members(teamId) });
      return patchMemberInCache(queryClient, teamId, userId, { is_swimmer: isSwimmer });
    },
    onError: (
      _error: Error,
      variables: { teamId: string; userId: string; isSwimmer: boolean },
      context: MembersCacheSnapshot | undefined,
    ) => {
      rollbackMembersCache(queryClient, variables.teamId, context);
    },
    onSuccess: (_, variables: { teamId: string; userId: string; isSwimmer: boolean }) => {
      queryClient.invalidateQueries({ queryKey: teamKeys.members(variables.teamId) });
      queryClient.invalidateQueries({
        queryKey: teamKeys.detail(variables.teamId),
        exact: true,
      });
    },
  });
}

/**
 * メンバー削除ミューテーション
 */
export function useRemoveMemberMutation(
  supabase: SupabaseClient,
  api?: TeamMembersAPI,
): UseMutationResult<void, Error, { teamId: string; userId: string }> {
  const queryClient = useQueryClient();
  const membersApi = useMemo(() => api ?? new TeamMembersAPI(supabase), [supabase, api]);

  return useMutation({
    mutationFn: async ({ teamId, userId }: { teamId: string; userId: string }) => {
      await membersApi.remove(teamId, userId);
    },
    onSuccess: (_, variables: { teamId: string; userId: string }) => {
      queryClient.invalidateQueries({ queryKey: teamKeys.members(variables.teamId) });
      queryClient.invalidateQueries({ queryKey: teamKeys.detail(variables.teamId) });
    },
  });
}

/**
 * チームメンバー一覧のみを取得する軽量クエリ（自分の役割判定など、チーム詳細/お知らせ等
 * 他のデータを必要としない用途向け。useTeamsQuery({ teamId }) は teams 一覧・チーム詳細・
 * お知らせも同時に取得してしまうため、それらが不要な画面ではこちらを使う。
 * queryKey は useTeamsQuery 内の membersQuery と同一 (teamKeys.members) のためキャッシュを共有する。
 */
export function useTeamMembersQuery(supabase: SupabaseClient, teamId?: string, api?: TeamMembersAPI) {
  const membersApi = useMemo(() => api ?? new TeamMembersAPI(supabase), [supabase, api]);

  return useQuery({
    queryKey: teamKeys.members(teamId!),
    queryFn: async () => {
      if (!teamId) throw new Error("teamId is required");
      return await membersApi.list(teamId);
    },
    enabled: !!teamId,
    staleTime: 5 * 60 * 1000, // 5分
  });
}

export function useListPendingMembersQuery(supabase: SupabaseClient, teamId?: string, api?: TeamMembersAPI) {
  const membersApi = useMemo(() => api ?? new TeamMembersAPI(supabase), [supabase, api]);

  return useQuery({
    queryKey: teamKeys.pendingMembers(teamId!),
    queryFn: async () => {
      if (!teamId) throw new Error("teamId is required");
      return await membersApi.listPending(teamId);
    },
    enabled: !!teamId,
    staleTime: 5 * 60 * 1000, // 5分
  });
}

/**
 * 複数チームの承認待ちメンバー数の合計 (モバイルのチームタブのバッジ用)。
 * useListPendingMembersQuery と同じ queryKey を使うので、承認・却下で invalidate されると追随する。
 * 承認待ちの一覧は管理者しか読めないため、teamIds には自分が管理者のチームだけを渡すこと
 */
export function usePendingMembersCountQuery(
  supabase: SupabaseClient,
  teamIds: readonly string[],
  api?: TeamMembersAPI,
): number {
  const membersApi = useMemo(() => api ?? new TeamMembersAPI(supabase), [supabase, api]);

  return useQueries({
    queries: teamIds.map((teamId) => ({
      queryKey: teamKeys.pendingMembers(teamId),
      queryFn: () => membersApi.listPending(teamId),
      staleTime: 5 * 60 * 1000, // 5分
    })),
    combine: (results) => results.reduce((sum, result) => sum + (result.data?.length ?? 0), 0),
  });
}

/**
 * 複数チームの承認待ちメンバー数をチームごとに返す ({ [teamId]: 件数 })。
 * usePendingMembersCountQuery (合計) と同じ queryKey なのでキャッシュを共有する。
 */
export function usePendingMembersCountsByTeamQuery(
  supabase: SupabaseClient,
  teamIds: readonly string[],
  api?: TeamMembersAPI,
): Record<string, number> {
  const membersApi = useMemo(() => api ?? new TeamMembersAPI(supabase), [supabase, api]);

  return useQueries({
    queries: teamIds.map((teamId) => ({
      queryKey: teamKeys.pendingMembers(teamId),
      queryFn: () => membersApi.listPending(teamId),
      staleTime: 5 * 60 * 1000, // 5分
    })),
    combine: (results) =>
      Object.fromEntries(teamIds.map((teamId, i) => [teamId, results[i]?.data?.length ?? 0])),
  });
}

export function useApproveMemberMutation(
  supabase: SupabaseClient,
  api?: TeamMembersAPI,
): UseMutationResult<TeamMembership, Error, { membershipId: string; teamId: string }> {
  const queryClient = useQueryClient();
  const membersApi = useMemo(() => api ?? new TeamMembersAPI(supabase), [supabase, api]);

  return useMutation({
    mutationFn: async ({ membershipId }: { membershipId: string; teamId: string }) => {
      return await membersApi.approve(membershipId);
    },
    onSuccess: (_, variables: { membershipId: string; teamId: string }) => {
      queryClient.invalidateQueries({ queryKey: teamKeys.members(variables.teamId) });
      queryClient.invalidateQueries({ queryKey: teamKeys.pendingMembers(variables.teamId) });
      queryClient.invalidateQueries({ queryKey: teamKeys.detail(variables.teamId) });
    },
  });
}

export function useRejectMemberMutation(
  supabase: SupabaseClient,
  api?: TeamMembersAPI,
): UseMutationResult<TeamMembership, Error, { membershipId: string; teamId: string }> {
  const queryClient = useQueryClient();
  const membersApi = useMemo(() => api ?? new TeamMembersAPI(supabase), [supabase, api]);

  return useMutation({
    mutationFn: async ({ membershipId }: { membershipId: string; teamId: string }) => {
      return await membersApi.reject(membershipId);
    },
    onSuccess: (_, variables: { membershipId: string; teamId: string }) => {
      queryClient.invalidateQueries({ queryKey: teamKeys.members(variables.teamId) });
      queryClient.invalidateQueries({ queryKey: teamKeys.pendingMembers(variables.teamId) });
      queryClient.invalidateQueries({ queryKey: teamKeys.detail(variables.teamId) });
    },
  });
}

/**
 * お知らせ作成ミューテーション
 */
export function useCreateAnnouncementMutation(
  supabase: SupabaseClient,
  api?: TeamAnnouncementsAPI,
): UseMutationResult<TeamAnnouncement, Error, TeamAnnouncementInsert> {
  const queryClient = useQueryClient();
  const announcementsApi = useMemo(
    () => api ?? new TeamAnnouncementsAPI(supabase),
    [supabase, api],
  );

  return useMutation({
    mutationFn: async (input: TeamAnnouncementInsert) => {
      return await announcementsApi.create(input);
    },
    onSuccess: (newAnnouncement: TeamAnnouncement) => {
      queryClient.setQueriesData<TeamAnnouncement[]>(
        { queryKey: teamKeys.announcements(newAnnouncement.team_id) },
        (old: TeamAnnouncement[] | undefined) => {
          if (!old || !Array.isArray(old)) return [newAnnouncement];
          return [newAnnouncement, ...old];
        },
      );
    },
  });
}

/**
 * お知らせ更新ミューテーション
 */
export function useUpdateAnnouncementMutation(
  supabase: SupabaseClient,
  api?: TeamAnnouncementsAPI,
): UseMutationResult<TeamAnnouncement, Error, { id: string; input: TeamAnnouncementUpdate }> {
  const queryClient = useQueryClient();
  const announcementsApi = useMemo(
    () => api ?? new TeamAnnouncementsAPI(supabase),
    [supabase, api],
  );

  return useMutation({
    mutationFn: async ({ id, input }: { id: string; input: TeamAnnouncementUpdate }) => {
      return await announcementsApi.update(id, input);
    },
    onSuccess: (updated: TeamAnnouncement) => {
      // team_idを取得するために一度クエリを確認
      queryClient.setQueriesData<TeamAnnouncement[]>(
        { queryKey: teamKeys.announcements("") },
        (old: TeamAnnouncement[] | undefined) => {
          if (!old || !Array.isArray(old)) return old;
          return old.map((a: TeamAnnouncement) => (a.id === updated.id ? updated : a));
        },
      );
      // より正確に更新するため、無効化も実行
      queryClient.invalidateQueries({ queryKey: teamKeys.all });
    },
  });
}

/**
 * お知らせ削除ミューテーション
 */
export function useDeleteAnnouncementMutation(
  supabase: SupabaseClient,
  api?: TeamAnnouncementsAPI,
): UseMutationResult<void, Error, string> {
  const queryClient = useQueryClient();
  const announcementsApi = useMemo(
    () => api ?? new TeamAnnouncementsAPI(supabase),
    [supabase, api],
  );

  return useMutation({
    mutationFn: async (id: string) => {
      await announcementsApi.remove(id);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: teamKeys.all });
    },
  });
}

export function useTeamPracticesQuery(supabase: SupabaseClient, teamId?: string, api?: TeamPracticesAPI) {
  const practicesApi = useMemo(() => api ?? new TeamPracticesAPI(supabase), [supabase, api]);

  return useQuery({
    queryKey: teamKeys.practices(teamId!),
    queryFn: async () => {
      if (!teamId) throw new Error("teamId is required");
      return await practicesApi.list(teamId);
    },
    enabled: !!teamId,
    staleTime: 5 * 60 * 1000,
  });
}

export function useDeleteTeamPracticeMutation(
  supabase: SupabaseClient,
  api?: TeamPracticesAPI,
): UseMutationResult<void, Error, { id: string; teamId: string }> {
  const queryClient = useQueryClient();
  const practicesApi = useMemo(() => api ?? new TeamPracticesAPI(supabase), [supabase, api]);

  return useMutation({
    mutationFn: async ({ id }: { id: string; teamId: string }) => {
      await practicesApi.remove(id);
    },
    onSuccess: (_: void, variables: { id: string; teamId: string }) => {
      queryClient.invalidateQueries({ queryKey: teamKeys.practices(variables.teamId) });
    },
  });
}

export function useTeamCompetitionsQuery(supabase: SupabaseClient, teamId?: string, api?: TeamRecordsAPI) {
  const recordsApi = useMemo(() => api ?? new TeamRecordsAPI(supabase), [supabase, api]);

  return useQuery({
    queryKey: teamKeys.competitions(teamId!),
    queryFn: async () => {
      if (!teamId) throw new Error("teamId is required");
      return await recordsApi.list(teamId);
    },
    enabled: !!teamId,
    staleTime: 5 * 60 * 1000,
  });
}

export function useDeleteTeamCompetitionMutation(
  supabase: SupabaseClient,
  api?: TeamRecordsAPI,
): UseMutationResult<void, Error, { id: string; teamId: string }> {
  const queryClient = useQueryClient();
  const recordsApi = useMemo(() => api ?? new TeamRecordsAPI(supabase), [supabase, api]);

  return useMutation({
    mutationFn: async ({ id }: { id: string; teamId: string }) => {
      await recordsApi.remove(id);
    },
    onSuccess: (_: void, variables: { id: string; teamId: string }) => {
      queryClient.invalidateQueries({ queryKey: teamKeys.competitions(variables.teamId) });
      // 大会を消すと records_competition_id_fkey (ON DELETE SET NULL) で
      // records.competition_id が NULL 化される。teamCompetitions スコープからは
      // その大会の全行が消え、allCompetitions では大会名が「なし」に変わるため
      // ランキングの内容が変わる。
      // teamKeys.competitions(teamId) = ["teams","detail",id,"competitions"] は
      // ["teams","detail",id,"rankings",filters] に前方一致しないので個別に落とす。
      invalidateTeamRankings(queryClient);
    },
  });
}

export interface UseTeamRankingsQueryOptions {
  /** false の間はフェッチしない (タブが非表示のとき等)。既定は true */
  enabled?: boolean;
  /** テスト・DI 用。省略時は supabase から生成する */
  api?: TeamRankingsAPI;
}

/**
 * チーム記録ランキング取得クエリ。
 *
 * SECURITY DEFINER RPC を叩くので、認可 (承認済みかつアクティブなメンバーか) は
 * サーバー側で判定される。絞り込み条件ごとに別のサーバー結果になるため、
 * queryKey には filters をそのまま含める (クライアント側での再絞り込みはしない)。
 */
export function useTeamRankingsQuery(
  supabase: SupabaseClient,
  teamId: string,
  filters: TeamRankingFilters | undefined,
  options: UseTeamRankingsQueryOptions = {},
) {
  const { enabled = true, api } = options;
  const rankingsApi = useMemo(() => api ?? new TeamRankingsAPI(supabase), [supabase, api]);

  return useQuery<TeamRankingRecord[]>({
    queryKey: teamKeys.rankings(teamId, filters),
    queryFn: async () => {
      // enabled で弾いているので通常到達しない。到達したら握り潰さず落とす
      if (!filters) throw new Error("filters is required");
      return await rankingsApi.getRankings(teamId, filters);
    },
    enabled: !!filters && enabled,
    staleTime: 5 * 60 * 1000,
  });
}

/**
 * チームに大会記録が1件でも存在するかの判定クエリ。
 *
 * 空状態の文言を「絞り込み条件に一致する記録が0件」と「チームに大会記録が1件もない」に
 * 分けるためだけに使う。ランキングが0件だったときにのみ enabled を立てること。
 */
export function useTeamHasAnyRecordQuery(
  supabase: SupabaseClient,
  teamId: string,
  options: UseTeamRankingsQueryOptions = {},
) {
  const { enabled = true, api } = options;
  const rankingsApi = useMemo(() => api ?? new TeamRankingsAPI(supabase), [supabase, api]);

  return useQuery<boolean>({
    queryKey: teamKeys.hasAnyRecord(teamId),
    queryFn: async () => {
      return await rankingsApi.hasAnyRecord(teamId);
    },
    enabled,
    staleTime: 5 * 60 * 1000,
  });
}

export interface UseTeamRelayRankingsQueryOptions {
  /** false の間はフェッチしない (リレーのサブビューが非表示のとき等)。既定は true */
  enabled?: boolean;
  /** テスト・DI 用。省略時は supabase から生成する */
  api?: TeamRelayRankingsAPI;
}

/**
 * チームのリレー記録ランキング取得クエリ。
 *
 * SECURITY DEFINER RPC `get_team_relay_rankings` を叩くので、認可 (承認済みかつ
 * アクティブなメンバーか) はサーバー側で判定される。絞り込み条件ごとに別の
 * サーバー結果になるため queryKey には filters をそのまま含める
 * (クライアント側での再絞り込みはしない)。第1弾の `useTeamRankingsQuery` と同型。
 */
export function useTeamRelayRankingsQuery(
  supabase: SupabaseClient,
  teamId: string,
  filters: TeamRelayRankingFilters | undefined,
  options: UseTeamRelayRankingsQueryOptions = {},
) {
  const { enabled = true, api } = options;
  const relayRankingsApi = useMemo(
    () => api ?? new TeamRelayRankingsAPI(supabase),
    [supabase, api],
  );

  return useQuery<TeamRelayRankingRecord[]>({
    queryKey: teamKeys.relayRankings(teamId, filters),
    queryFn: async () => {
      // enabled で弾いているので通常到達しない。到達したら握り潰さず落とす
      if (!filters) throw new Error("filters is required");
      return await relayRankingsApi.getRelayRankings(teamId, filters);
    },
    enabled: !!filters && enabled,
    staleTime: 5 * 60 * 1000,
  });
}

/**
 * チームにリレー記録が1件でも存在するかの判定クエリ。
 *
 * 空状態の文言を「絞り込み条件に一致するリレー記録が0件」と「チームにリレー記録が
 * 1件もない」に分けるためだけに使う。ランキングが0件だったときにのみ enabled を立てること。
 */
export function useTeamHasAnyRelayRecordQuery(
  supabase: SupabaseClient,
  teamId: string,
  options: UseTeamRelayRankingsQueryOptions = {},
) {
  const { enabled = true, api } = options;
  const relayRankingsApi = useMemo(
    () => api ?? new TeamRelayRankingsAPI(supabase),
    [supabase, api],
  );

  return useQuery<boolean>({
    queryKey: teamKeys.hasAnyRelayRecord(teamId),
    queryFn: async () => {
      return await relayRankingsApi.hasAnyRelayRecord(teamId);
    },
    enabled,
    staleTime: 5 * 60 * 1000,
  });
}

export function useAttendanceByPracticeQuery(
  supabase: SupabaseClient,
  practiceId?: string,
  api?: TeamAttendancesAPI,
) {
  const attendancesApi = useMemo(() => api ?? new TeamAttendancesAPI(supabase), [supabase, api]);

  return useQuery({
    queryKey: teamKeys.attendanceByPractice(practiceId!),
    queryFn: async () => {
      if (!practiceId) throw new Error("practiceId is required");
      return await attendancesApi.listByPractice(practiceId);
    },
    enabled: !!practiceId,
    staleTime: 5 * 60 * 1000,
  });
}

export function useAttendanceByCompetitionQuery(
  supabase: SupabaseClient,
  competitionId?: string,
  api?: TeamAttendancesAPI,
) {
  const attendancesApi = useMemo(() => api ?? new TeamAttendancesAPI(supabase), [supabase, api]);

  return useQuery({
    queryKey: teamKeys.attendanceByCompetition(competitionId!),
    queryFn: async () => {
      if (!competitionId) throw new Error("competitionId is required");
      return await attendancesApi.listByCompetition(competitionId);
    },
    enabled: !!competitionId,
    staleTime: 5 * 60 * 1000,
  });
}

export function useUpdateAttendanceStatusMutation(
  supabase: SupabaseClient,
  api?: TeamAttendancesAPI,
): UseMutationResult<
  void,
  Error,
  { eventId: string; eventType: "practice" | "competition"; status: AttendanceStatusType | null }
> {
  const queryClient = useQueryClient();
  const attendancesApi = useMemo(() => api ?? new TeamAttendancesAPI(supabase), [supabase, api]);

  return useMutation({
    mutationFn: async ({
      eventId,
      eventType,
      status,
    }: {
      eventId: string;
      eventType: "practice" | "competition";
      status: AttendanceStatusType | null;
    }) => {
      if (eventType === "practice") {
        await attendancesApi.updatePracticeAttendanceStatus(eventId, status);
      } else {
        await attendancesApi.updateCompetitionAttendanceStatus(eventId, status);
      }
    },
    onSuccess: (
      _: void,
      variables: {
        eventId: string;
        eventType: "practice" | "competition";
        status: AttendanceStatusType | null;
      },
    ) => {
      if (variables.eventType === "practice") {
        queryClient.invalidateQueries({
          queryKey: teamKeys.attendanceByPractice(variables.eventId),
        });
      } else {
        queryClient.invalidateQueries({
          queryKey: teamKeys.attendanceByCompetition(variables.eventId),
        });
      }
    },
  });
}
