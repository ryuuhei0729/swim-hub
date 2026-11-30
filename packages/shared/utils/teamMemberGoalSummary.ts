// =============================================================================
// チーム管理者向け「メンバーの目標」の一覧に出す、メンバーごとの目標の様子
// (web の左のメンバー一覧 / mobile のメンバー一覧の画面で共通)
// =============================================================================

import { computeMilestoneRatio } from "./milestoneRatio";
import { isCompetitionOver } from "./date";
import { sortTeamMemberGoals } from "./teamMemberGoalSort";
import type { TeamMemberGoal } from "../types/teamMemberGoals";

/**
 * メンバー一覧に出す、そのメンバーの目標の様子。
 * 一番近い大会の目標 (詳細の先頭に出るもの) で決める。
 */
export type MemberGoalsSummary =
  | { kind: "loading" }
  | { kind: "error" }
  /** 今後の目標が無い (大会が終わった目標しか無い場合も含む) */
  | { kind: "none" }
  | { kind: "achieved" }
  | { kind: "cancelled" }
  /** progress = マイルストーン達成率 (0〜100)。マイルストーンが無ければ null */
  | { kind: "active"; progress: number | null; count: number };

/**
 * 詳細に出す目標 (大会が終わった目標は出さない。本人の目標画面と同じ。
 * 複数日開催は終了日で判定)。並びは `sortTeamMemberGoals`。
 */
export function selectVisibleMemberGoals(goals: readonly TeamMemberGoal[]): TeamMemberGoal[] {
  return sortTeamMemberGoals(goals).filter(
    (goal) => !isCompetitionOver(goal.competition_date, goal.competition_end_date),
  );
}

export function summarizeMemberGoals(query: {
  data?: readonly TeamMemberGoal[];
  isPending: boolean;
  isError: boolean;
}): MemberGoalsSummary {
  if (query.data) {
    const visible = selectVisibleMemberGoals(query.data);
    const next = visible[0];
    if (!next) return { kind: "none" };
    if (next.status === "achieved") return { kind: "achieved" };
    if (next.status === "cancelled") return { kind: "cancelled" };
    return {
      kind: "active",
      progress: computeMilestoneRatio(next.milestones),
      count: visible.length,
    };
  }
  if (query.isError) return { kind: "error" };
  return { kind: "loading" };
}
