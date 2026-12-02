// =============================================================================
// メンバーの目標 (管理者ビュー) のテスト用 fixture
//
// TeamMemberGoalsList.test.tsx / TeamMemberGoalDetail.test.tsx /
// screens/__tests__/TeamMemberGoalsScreen.navigation.test.tsx で共通に使う。
// モック一式を各ファイルにコピーしない (.claude/rules/testing.md)。
//
// useAuth は factory 無しの `vi.mock("@/contexts/AuthProvider")` で自動モックにし、
// `setAuthWithGoalsFake(fake)` で supabase だけを差し替える。
// =============================================================================

import { vi } from "vitest";
import type { Mock } from "vitest";
import { useAuth } from "@/contexts/AuthProvider";
import { buildAuthContext } from "@/__tests__/helpers/authContext";
import type { TeamMemberGoal } from "@apps/shared/types/teamMemberGoals";

export const TEAM_ID = "team-1";

/** team_memberships + users の1行 (TeamMembershipWithUser 相当)。既定は承認済み・アクティブな泳者 */
export const mem = (id: string, name: string, over: Record<string, unknown> = {}) =>
  ({
    id: `m-${id}`,
    user_id: id,
    role: "user",
    status: "approved",
    is_active: true,
    is_swimmer: true,
    users: { id, name },
    ...over,
  }) as never;

/** get_team_member_goals の1行。既定は「2099-05-01 の県大会・未達成・マイルストーン無し」 */
export function goal(over: Partial<TeamMemberGoal> & { id: string }): TeamMemberGoal {
  return {
    style_id: 1,
    target_time: 60,
    status: "active",
    achieved_at: null,
    created_at: "2026-01-01T00:00:00Z",
    competition_id: "c1",
    competition_title: "県大会",
    competition_date: "2099-05-01",
    competition_end_date: null,
    competition_pool_type: 1,
    current_best_time: 65,
    milestones: [],
    ...over,
  };
}

export type MilestoneStatus = "achieved" | "in_progress" | "expired" | "not_started";

/** マイルストーン1件。achieved のときだけ achieved_at を入れる */
export const milestone = (id: string, status: MilestoneStatus) => ({
  id,
  title: `MS_${id}`,
  type: "time" as const,
  params: { style: "Fr", distance: 50, target_time: 30.5 } as never,
  deadline: null,
  status,
  achieved_at: status === "achieved" ? "2026-02-04T00:00:00Z" : null,
});

export interface GoalsFake {
  /** rpc(name, args)。既定の実装はテスト側で mockResolvedValue / mockImplementation する */
  rpc: Mock;
  /** from(table)。styles 等は空配列を返す thenable。書き込み系は呼ばれたら記録する */
  from: Mock;
  writes: { insert: Mock; update: Mock; delete: Mock; upsert: Mock };
}

/**
 * Supabase のフェイク。`rpc` は呼び出しを記録するだけ (戻り値はテストが決める)。
 * `from(...)` の builder には insert/update/delete/upsert を生やし、呼ばれたら観測できる。
 */
export function makeGoalsFake(): GoalsFake {
  const writes = { insert: vi.fn(), update: vi.fn(), delete: vi.fn(), upsert: vi.fn() };
  const from = vi.fn(() => {
    const builder: Record<string, unknown> = { ...writes };
    for (const method of ["select", "order", "eq", "in", "is"]) builder[method] = vi.fn(() => builder);
    builder.then = (onfulfilled: (value: unknown) => unknown) =>
      Promise.resolve({ data: [], error: null }).then(onfulfilled);
    return builder;
  });
  return { rpc: vi.fn(), from, writes };
}

/** 自動モックの useAuth にフェイクの supabase を差し込む */
export function setAuthWithGoalsFake(fake: GoalsFake) {
  vi.mocked(useAuth).mockReturnValue(
    buildAuthContext({ supabase: { rpc: fake.rpc, from: fake.from }, user: { id: "admin" } }),
  );
}

/** rpc をメンバー ID ごとの結果で答えさせる (未定義のメンバーは返らない Promise = 取得中のまま) */
export function answerByMember(
  fake: GoalsFake,
  byMember: Record<string, { data: TeamMemberGoal[] | null; error: unknown } | "pending">,
) {
  fake.rpc.mockImplementation((_name: string, args: { p_member_id: string }) => {
    const answer = byMember[args.p_member_id];
    if (answer === undefined || answer === "pending") return new Promise(() => {});
    return Promise.resolve(answer);
  });
}
