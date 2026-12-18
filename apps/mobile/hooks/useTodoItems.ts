"use client";

import { useCallback, useMemo } from "react";
import { useAuth } from "@/contexts/AuthProvider";
import { useTeamsQuery } from "@apps/shared/hooks/queries/teams";
import {
  useUnansweredAttendancesQuery,
  useUnsubmittedEntriesQuery,
} from "@apps/shared/hooks/queries/notifications";
import { useUnrecordedCompetitionsQuery } from "@apps/shared/hooks/queries/dashboard";
import { groupTeamMemberships } from "@/utils/teamMembershipGroups";

/** ToDo 画面の1行 (種類ごとに、押したときの行き先が違う) */
export type TodoRow =
  | {
      kind: "attendance";
      key: string;
      teamId: string;
      teamName: string;
      eventName: string;
      eventDate: string;
    }
  | {
      kind: "entry";
      key: string;
      teamId: string;
      teamName: string;
      competitionId: string;
      eventName: string;
      eventDate: string;
    }
  | {
      kind: "record";
      key: string;
      competitionId: string;
      eventName: string;
      eventDate: string;
    };

/**
 * ヘッダーのバッジと ToDo 画面が使う「やること」の一覧。
 * 出欠の未回答 (イベント単位で1行)・エントリー受付中で未提出・大会記録の未入力を、この順に並べる。
 * count は行数 (= バッジの数)。対象のチームは承認済みで有効なものだけ。
 */
export function useTodoItems() {
  const { supabase, user } = useAuth();
  // useTeamBadgeCounts と同じ引数にして、同じキャッシュを使う
  const teamsQuery = useTeamsQuery(supabase, { enableRealtime: false });
  const { approvedTeams } = useMemo(
    () => groupTeamMemberships(teamsQuery.teams),
    [teamsQuery.teams],
  );
  const teamsForNotifications = useMemo(
    () =>
      approvedTeams.map((m) => ({
        team_id: m.team_id,
        team: m.teams ? { name: m.teams.name } : undefined,
      })),
    [approvedTeams],
  );

  const attendance = useUnansweredAttendancesQuery(
    supabase,
    user?.id,
    teamsForNotifications,
  );
  const entries = useUnsubmittedEntriesQuery(
    supabase,
    user?.id,
    teamsForNotifications,
  );
  const unrecorded = useUnrecordedCompetitionsQuery(supabase, user?.id);

  const rows = useMemo<TodoRow[]>(() => {
    // 種類ごとに日付の昇順 (yyyy-MM-dd なので文字列比較でよい)。
    // 出欠は練習→大会の順で返るので、日付で並べ直さないと近い順にならない
    const byDate = (a: TodoRow, b: TodoRow) =>
      a.eventDate.localeCompare(b.eventDate);
    const attendanceRows: TodoRow[] = (attendance.data ?? []).map((a) => ({
      kind: "attendance" as const,
      key: `attendance-${a.eventType}-${a.eventId}`,
      teamId: a.teamId,
      teamName: a.teamName,
      eventName: a.eventName,
      eventDate: a.eventDate,
    }));
    const entryRows: TodoRow[] = (entries.data ?? []).map((e) => ({
      kind: "entry" as const,
      key: `entry-${e.competitionId}`,
      teamId: e.teamId,
      teamName: e.teamName,
      competitionId: e.competitionId,
      eventName: e.competitionName,
      eventDate: e.competitionDate,
    }));
    const recordRows: TodoRow[] = (unrecorded.data ?? []).map((c) => ({
      kind: "record" as const,
      key: `record-${c.competitionId}`,
      competitionId: c.competitionId,
      eventName: c.competitionName,
      eventDate: c.competitionDate,
    }));
    return [
      ...attendanceRows.sort(byDate),
      ...entryRows.sort(byDate),
      ...recordRows.sort(byDate),
    ];
  }, [attendance.data, entries.data, unrecorded.data]);

  const queries = [teamsQuery, attendance, entries, unrecorded];
  const isLoading = queries.some((q) => q.isLoading);
  const isError = queries.some((q) => q.isError);

  const { refetch: refetchTeams } = teamsQuery;
  const { refetch: refetchAttendance } = attendance;
  const { refetch: refetchEntries } = entries;
  const { refetch: refetchUnrecorded } = unrecorded;
  const teamsFailed = teamsQuery.isError;
  const attendanceFailed = attendance.isError;
  const entriesFailed = entries.isError;
  const unrecordedFailed = unrecorded.isError;

  /** 全部を取り直す (引っ張って更新) */
  const refetchAll = useCallback(
    () =>
      Promise.allSettled([
        refetchTeams(),
        refetchAttendance(),
        refetchEntries(),
        refetchUnrecorded(),
      ]),
    [refetchTeams, refetchAttendance, refetchEntries, refetchUnrecorded],
  );
  /** 失敗したものだけを取り直す (再試行ボタン) */
  const retryFailed = useCallback(
    () =>
      Promise.allSettled([
        teamsFailed ? refetchTeams() : undefined,
        attendanceFailed ? refetchAttendance() : undefined,
        entriesFailed ? refetchEntries() : undefined,
        unrecordedFailed ? refetchUnrecorded() : undefined,
      ]),
    [
      teamsFailed,
      attendanceFailed,
      entriesFailed,
      unrecordedFailed,
      refetchTeams,
      refetchAttendance,
      refetchEntries,
      refetchUnrecorded,
    ],
  );

  return {
    rows,
    count: rows.length,
    isLoading,
    isError,
    refetchAll,
    retryFailed,
  };
}
