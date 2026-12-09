import { computeMilestoneRatio } from "@swim-hub/shared/utils/milestoneRatio";
import { formatTime } from "@swim-hub/shared/utils/time";
import { z } from "zod";

import { formatEventLabel } from "../../format";
import {
  assertNoDbError,
  fetchOwnRecords,
  NO_DATA_TEXT,
  okResult,
  one,
  READ_ONLY_ANNOTATIONS,
  type ToolContext,
  type ToolResult,
} from "../common";

const inputSchema = {
  status: z
    .enum(["active", "achieved", "cancelled"], {
      error: "status は active (進行中)・achieved (達成)・cancelled (中止) のどれかで指定してください。",
    })
    .optional(),
};

export const definition = {
  name: "list_my_goals",
  title: "自分の目標を一覧する",
  description:
    "自分の目標の種目・目標タイム・期限 (目標の大会の日付)・現在のベスト (目標の大会と同じ水路の自己ベスト。引き継ぎは除く)・" +
    "達成率 (マイルストーンの達成割合 %) を返す。status で絞れる。",
  annotations: READ_ONLY_ANNOTATIONS,
  inputSchema,
};

type Input = z.infer<z.ZodObject<typeof inputSchema>>;

type GoalRow = {
  id: string;
  style_id: number;
  target_time: number;
  status: string;
  styles: { style: string; distance: number } | { style: string; distance: number }[] | null;
  competitions: { date: string; pool_type: number } | { date: string; pool_type: number }[] | null;
  milestones: Array<{ status: string }> | null;
};

export async function handler(ctx: ToolContext, input: Input): Promise<ToolResult> {
  let query = ctx.supabase
    .from("goals")
    .select(
      "id, style_id, target_time, status, styles(style, distance), competitions(date, pool_type), milestones(status)",
    )
    .eq("user_id", ctx.userId);
  if (input.status) query = query.eq("status", input.status);
  const { data, error } = await query;
  assertNoDbError(error);
  const goals = (data ?? []) as unknown as GoalRow[];

  // 現在のベスト = 目標の大会と同じ水路・同じ種目の、引き継ぎを除く time > 0 の最小 (アプリの GoalAPI と同じ定義)
  const records = goals.length > 0 ? await fetchOwnRecords(ctx) : [];
  const bestOf = (styleId: number, poolType: number): number | null => {
    const times = records
      .filter((r) => r.style_id === styleId && r.pool_type === poolType && !r.is_relaying && r.time > 0)
      .map((r) => r.time);
    return times.length > 0 ? Math.min(...times) : null;
  };

  const list = goals
    .map((g) => {
      const competition = one(g.competitions);
      const style = one(g.styles);
      const best = competition ? bestOf(g.style_id, competition.pool_type) : null;
      const ratio = computeMilestoneRatio(g.milestones ?? []);
      return {
        id: g.id,
        event: style ? formatEventLabel(style.style, style.distance) : "-",
        status: g.status,
        target_time: formatTime(g.target_time),
        deadline: competition?.date ?? null,
        current_best: best === null ? null : formatTime(best),
        achievement_rate: ratio === null ? null : Math.round(ratio * 10) / 10,
      };
    })
    .sort((a, b) => (a.deadline ?? "9999").localeCompare(b.deadline ?? "9999") || a.id.localeCompare(b.id));

  const text =
    list.length === 0
      ? NO_DATA_TEXT
      : list
          .map(
            (g) =>
              `${g.event} 目標 ${g.target_time} 期限 ${g.deadline ?? "未設定"} 現在のベスト ${g.current_best ?? "-"}` +
              ` 達成率 ${g.achievement_rate === null ? "-" : `${g.achievement_rate}%`} (${g.status}) [ID: ${g.id}]`,
          )
          .join("\n");
  return okResult(text, { goals: list });
}
