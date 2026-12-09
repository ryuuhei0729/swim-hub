import { formatTime } from "@swim-hub/shared/utils/time";
import { z } from "zod";

import { assertNoDbError, errorResult, idSchema, okResult, one, READ_ONLY_ANNOTATIONS, type ToolContext, type ToolResult } from "../common";
import { summarizeLog } from "./list_my_practices";

const inputSchema = { practice_id: idSchema("practice_id") };

export const definition = {
  name: "get_my_practice",
  title: "自分の練習の詳細を見る",
  description:
    "練習1件のメニュー (種目・距離・本数×セット・サークル) と、自分の各タイムを返す。チームの練習では自分のログとタイムだけを返す。",
  annotations: READ_ONLY_ANNOTATIONS,
  inputSchema,
};

type Input = z.infer<z.ZodObject<typeof inputSchema>>;

type TimeRow = { set_number: number; rep_number: number; time: number };
type LogRow = {
  style: string;
  swim_category: string;
  distance: number;
  rep_count: number;
  set_count: number;
  circle: number | null;
  note: string | null;
  created_at: string;
  practice_times: TimeRow[] | null;
};
type PracticeRow = {
  id: string;
  user_id: string;
  team_id: string | null;
  date: string;
  title: string | null;
  place: string | null;
  note: string | null;
  practice_logs: LogRow[] | null;
};

const NOT_FOUND = () =>
  errorResult("not_found", "その ID の練習は見つかりませんでした。list_my_practices で ID を確かめてください。", {
    field: "practice_id",
  });

export async function handler(ctx: ToolContext, input: Input): Promise<ToolResult> {
  // 練習・ログ・タイムとも user_id = 本人 で絞る (チームの練習には他のメンバーの行が入っている)
  const { data, error } = await ctx.supabase
    .from("practices")
    .select(
      "id, user_id, team_id, date, title, place, note, practice_logs(style, swim_category, distance, rep_count, set_count, circle, note, created_at, practice_times(set_number, rep_number, time))",
    )
    .eq("id", input.practice_id)
    .eq("practice_logs.user_id", ctx.userId)
    .eq("practice_logs.practice_times.user_id", ctx.userId)
    .maybeSingle();
  if (error?.code === "22P02") return NOT_FOUND();
  assertNoDbError(error);

  const practice = one(data as PracticeRow | null);
  const logs = practice?.practice_logs ?? [];
  // 返してよいのは、本人の個人の練習か、本人のログがあるチームの練習だけ
  const isOwnPersonal = practice !== null && practice.team_id === null && practice.user_id === ctx.userId;
  if (!practice || (!isOwnPersonal && logs.length === 0)) return NOT_FOUND();

  const result = {
    id: practice.id,
    date: practice.date,
    title: practice.title,
    place: practice.place,
    note: practice.note,
    logs: [...logs]
      .sort((a, b) => (a.created_at < b.created_at ? -1 : 1))
      .map((log) => ({
        style: log.style,
        swim_category: log.swim_category,
        distance: log.distance,
        rep_count: log.rep_count,
        set_count: log.set_count,
        circle: log.circle,
        note: log.note,
        times: [...(log.practice_times ?? [])]
          .sort((a, b) => a.set_number - b.set_number || a.rep_number - b.rep_number)
          .map((t) => ({ set_number: t.set_number, rep_number: t.rep_number, time: formatTime(t.time) })),
      })),
  };

  const text = [
    `${result.date} ${result.title ?? "(タイトルなし)"}${result.place ? ` @${result.place}` : ""}${result.note ? ` メモ: ${result.note}` : ""}`,
    ...result.logs.flatMap((log) => [
      `${summarizeLog(log)}${log.circle ? ` サークル${log.circle}秒` : ""}${log.note ? ` メモ: ${log.note}` : ""}`,
      ...log.times.map((t) => `  ${t.set_number}セット目 ${t.rep_number}本目 ${t.time}`),
    ]),
  ].join("\n");
  return okResult(text, result);
}
