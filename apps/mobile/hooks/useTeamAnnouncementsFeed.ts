"use client";

import { useCallback, useMemo } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthProvider";
import { useTeamsQuery } from "@apps/shared/hooks/queries/teams";
import { useTeamsAnnouncementsQuery } from "@apps/shared/hooks/queries/announcements";
import { announcementKeys } from "@apps/shared/hooks/queries/keys";
import type { TeamAnnouncement } from "@swim-hub/shared/types";
import { groupTeamMemberships } from "@/utils/teamMembershipGroups";

export interface FeedAnnouncement {
  announcement: TeamAnnouncement;
  teamName: string;
}

/**
 * お知らせの新しさ。更新日時 (無ければ作成日時) と、予約公開の公開日時 (start_at) の新しい方。
 * 予約公開は公開された時点で「新しい」お知らせとして扱うため。読めなければ 0 = 一番古い扱い。
 */
export function announcementTime(announcement: TeamAnnouncement): number {
  const times = [
    announcement.updated_at ?? announcement.created_at,
    announcement.start_at,
  ].map((iso) => (iso ? Date.parse(iso) : Number.NaN));
  const valid = times.filter((time) => !Number.isNaN(time));
  return valid.length > 0 ? Math.max(...valid) : 0;
}

/**
 * 所属チーム (承認済みで有効なものだけ) の公開中のお知らせ。
 * ヘッダーの赤い点とお知らせ画面が同じ取り方をする。
 */
export function useTeamAnnouncementsFeed() {
  const { supabase } = useAuth();
  const queryClient = useQueryClient();
  const teamsQuery = useTeamsQuery(supabase, { enableRealtime: false });
  const { approvedTeams } = useMemo(
    () => groupTeamMemberships(teamsQuery.teams),
    [teamsQuery.teams],
  );
  const teamIds = useMemo(
    () => approvedTeams.map((m) => m.team_id),
    [approvedTeams],
  );
  const byTeam = useTeamsAnnouncementsQuery(supabase, teamIds);

  const items: FeedAnnouncement[] = byTeam.flatMap((entry, i) => {
    const teamName = approvedTeams[i]?.teams?.name ?? "";
    return entry.announcements.map((announcement) => ({
      announcement,
      teamName,
    }));
  });

  const { refetch: refetchTeams } = teamsQuery;
  const refetch = useCallback(
    () =>
      Promise.allSettled([
        refetchTeams(),
        queryClient.invalidateQueries({ queryKey: announcementKeys.lists() }),
      ]),
    [refetchTeams, queryClient],
  );

  return {
    items,
    teamsLoading: teamsQuery.isLoading,
    teamsError: teamsQuery.isError,
    refetch,
  };
}
